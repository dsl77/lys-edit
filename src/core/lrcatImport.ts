import { applyPartial } from './adjustments'
import { importFiles, loadProjects, saveProjects, type ImportProgress } from './catalog'
import { pathsExist, readLrcat, scanPaths } from './desktop'
import { pushHistory } from './history'
import { developToAdjustments } from './lrPreset'
import type { AssetMeta, Project } from './types'

const key = (p: string) => p.replace(/\\/g, '/').toLowerCase()

export interface LrcatResult {
  assets: AssetMeta[]
  added: number
  missing: number
  projects: number
  total: number
  /** Projeto onde as fotos do catálogo ficaram (para abrir a Biblioteca só nele). */
  projectId: string
  projectName: string
}

/** Para onde vão as fotos do catálogo: um projeto novo com o nome dele ou um projeto que já existe. */
export type LrTarget = { kind: 'novo'; name: string } | { kind: 'existente'; id: string }

/** Nome do catálogo a partir do caminho do arquivo .lrcat (sem pasta e sem extensão). */
export function lrcatName(path: string): string {
  return (path.split(/[\\/]/).pop() ?? path).replace(/\.lrcat$/i, '') || 'Catálogo do Lightroom'
}

/**
 * Traz um catálogo do Lightroom Classic: as fotos continuam onde estão (sem cópia), e as novas
 * chegam com estrelas, escolhida/rejeitada e os ajustes de revelação. Coleções viram projetos.
 * Fotos que já estavam no NORVA Pro não são mexidas (para não apagar o que você já editou aqui).
 */
export async function importLrcat(path: string, current: AssetMeta[], onProgress: (p: ImportProgress) => void, target: LrTarget = { kind: 'novo', name: lrcatName(path) }): Promise<LrcatResult> {
  const cat = await readLrcat(path)
  const exists = cat.images.length ? await pathsExist(cat.images.map((i) => i.path)) : []
  const found = cat.images.filter((_, i) => exists[i])
  const entries = found.length ? await scanPaths(found.map((i) => i.path)) : []
  const before = new Set(current.map((a) => a.id))
  const next = entries.length ? await importFiles(entries.map((entry) => ({ entry })), current, onProgress, undefined) : current
  const lr = new Map(found.map((i) => [key(i.path), i]))
  let added = 0
  const assets = next.map((a) => {
    if (before.has(a.id) || !a.path) return a
    const im = lr.get(key(a.path))
    if (!im) return a
    added++
    let out: AssetMeta = { ...a, rating: im.rating, flag: im.pick > 0 ? 'pick' : im.pick < 0 ? 'reject' : 'none' }
    if (im.develop) {
      const adj = developToAdjustments(im.develop)
      if (Object.keys(adj).length) out = pushHistory(out, 'Revelação do Lightroom', applyPartial(out.adjustments, adj))
    }
    return out
  })
  // Todas as fotos do catálogo ficam juntas num projeto só, separadas das de outros catálogos.
  const byCollection = new Map<string, string[]>()
  const idByPath = new Map(assets.filter((a) => a.path).map((a) => [key(a.path!), a.id]))
  const all: string[] = []
  for (const im of found) {
    const id = idByPath.get(key(im.path))
    if (!id) continue
    all.push(id)
    for (const c of im.collections) byCollection.set(c, [...(byCollection.get(c) ?? []), id])
  }
  const { projects: list } = await loadProjects()
  const plist: Project[] = [...list]
  let main: Project | undefined = target.kind === 'existente' ? plist.find((x) => x.id === target.id) : undefined
  if (!main) {
    const base = target.kind === 'novo' ? target.name.trim() || lrcatName(path) : lrcatName(path)
    main = { id: crypto.randomUUID(), name: base, createdAt: Date.now(), assetIds: [] }
    plist.push(main)
  }
  main.assetIds = [...new Set([...main.assetIds, ...all])]
  // Coleções comuns do Lightroom viram projetos com o nome do catálogo na frente, para não misturar catálogos.
  let projects = 0
  for (const [name, ids] of byCollection) {
    const full = `${main.name} · ${name}`
    const p = plist.find((x) => x.name === full)
    if (p) p.assetIds = [...new Set([...p.assetIds, ...ids])]
    else {
      plist.push({ id: crypto.randomUUID(), name: full, createdAt: Date.now(), assetIds: ids })
      projects++
    }
  }
  await saveProjects(plist)
  const m = main
  return { assets, added, missing: cat.images.length - found.length, projects, total: cat.images.length, projectId: m.id, projectName: m.name }
}
