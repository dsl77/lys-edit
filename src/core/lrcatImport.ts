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
}

/**
 * Traz um catálogo do Lightroom Classic: as fotos continuam onde estão (sem cópia), e as novas
 * chegam com estrelas, escolhida/rejeitada e os ajustes de revelação. Coleções viram projetos.
 * Fotos que já estavam no NORVA Pro não são mexidas (para não apagar o que você já editou aqui).
 */
export async function importLrcat(path: string, current: AssetMeta[], onProgress: (p: ImportProgress) => void): Promise<LrcatResult> {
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
  // Coleções comuns do Lightroom viram projetos (somando a um projeto de mesmo nome, se já existir).
  const byCollection = new Map<string, string[]>()
  const idByPath = new Map(assets.filter((a) => a.path).map((a) => [key(a.path!), a.id]))
  for (const im of found) {
    const id = idByPath.get(key(im.path))
    if (!id) continue
    for (const c of im.collections) byCollection.set(c, [...(byCollection.get(c) ?? []), id])
  }
  let projects = 0
  if (byCollection.size) {
    const { projects: list } = await loadProjects()
    const next: Project[] = [...list]
    for (const [name, ids] of byCollection) {
      const p = next.find((x) => x.name === name)
      if (p) p.assetIds = [...new Set([...p.assetIds, ...ids])]
      else {
        next.push({ id: crypto.randomUUID(), name, createdAt: Date.now(), assetIds: ids })
        projects++
      }
    }
    await saveProjects(next)
  }
  return { assets, added, missing: cat.images.length - found.length, projects, total: cat.images.length }
}
