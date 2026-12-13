import { applyPartial } from './adjustments'
import { pushHistory } from './history'
import type { Adjustments, AssetMeta, Preset, Project, Workflow } from './types'

/**
 * Temas de workflow do NORVA Pro: cada um é um ponto de partida de retoque para um tipo de
 * trabalho. A ordem e os nomes são nossos (pensados para quem fotografa eventos no Brasil).
 */
export interface WorkflowTheme {
  id: string
  label: string
  description: string
  adj: Partial<Adjustments>
}

export const WORKFLOW_THEMES: WorkflowTheme[] = [
  {
    id: 'casamento',
    label: 'Casamento e eventos',
    description: 'Pele natural, olhos e dentes realçados, cor viva sem exagero. Bom para muitas fotos seguidas.',
    adj: { skinSmooth: 30, blemish: 40, undereye: 30, eyes: 20, teeth: 20, vibrance: 8, highlights: -10 },
  },
  {
    id: 'ensaio',
    label: 'Ensaio de retrato',
    description: 'Retoque mais cuidadoso de pele e olheiras, com contraste suave.',
    adj: { skinSmooth: 40, blemish: 55, undereye: 40, eyes: 30, teeth: 25, clarity: -4, vibrance: 6 },
  },
  {
    id: 'familia',
    label: 'Família',
    description: 'Retoque leve para várias idades na mesma foto; cores quentes e acolhedoras.',
    adj: { skinSmooth: 22, blemish: 30, undereye: 25, eyes: 15, teeth: 15, temperature: 4, vibrance: 10 },
  },
  {
    id: 'infantil',
    label: 'Infantil e newborn',
    description: 'Pele de bebê uniforme (marquinhas e vermelhidão), luz suave e tons quentes.',
    adj: { skinSmooth: 45, blemish: 60, undereye: 10, eyes: 10, temperature: 6, contrast: -8, clarity: -10, texture: -12 },
  },
  {
    id: 'moda',
    label: 'Moda e editorial',
    description: 'Pele lisa com textura controlada, contraste e cor marcados.',
    adj: { skinSmooth: 50, blemish: 70, undereye: 45, eyes: 35, teeth: 30, contrast: 12, texture: -8, clarity: 6 },
  },
  {
    id: 'corporativo',
    label: 'Retrato corporativo',
    description: 'Foto de perfil profissional: limpa, nítida e com pele natural.',
    adj: { skinSmooth: 25, blemish: 50, undereye: 35, eyes: 25, teeth: 25, clarity: 6, vibrance: -4 },
  },
  {
    id: 'formatura',
    label: 'Formatura e escola',
    description: 'Muitos rostos jovens: espinhas e brilho controlados, resultado padronizado.',
    adj: { skinSmooth: 30, blemish: 65, undereye: 20, eyes: 15, teeth: 15, highlights: -12 },
  },
  {
    id: 'livre',
    label: 'Livre',
    description: 'Sem retoque de tema: só o preset escolhido (se houver).',
    adj: {},
  },
]

export const themeById = (id: string) => WORKFLOW_THEMES.find((t) => t.id === id) ?? WORKFLOW_THEMES[WORKFLOW_THEMES.length - 1]

/** Ajustes que o workflow põe na foto: preset (se houver) + tema na intensidade escolhida. */
export function workflowPatch(w: Workflow, presets: Preset[]): Partial<Adjustments> {
  const out: Record<string, unknown> = {}
  const preset = presets.find((p) => p.id === w.presetId)
  if (preset) Object.assign(out, preset.adjustments)
  const k = Math.max(0, Math.min(100, w.strength)) / 100
  for (const [key, v] of Object.entries(themeById(w.theme).adj)) {
    if (typeof v === 'number') out[key] = Math.round(v * k * 100) / 100
  }
  return out as Partial<Adjustments>
}

export function applyWorkflow(a: AssetMeta, w: Workflow, presets: Preset[]): AssetMeta {
  return pushHistory(a, `Workflow: ${w.name}`, applyPartial(a.adjustments, workflowPatch(w, presets)))
}

/** Pasta de um caminho (Windows ou Mac/Linux). */
export function dirOf(path: string): string {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return i > 0 ? path.slice(0, i) : path
}

/** Pastas de onde vêm as fotos do catálogo, com quantas fotos cada uma tem. */
export function relatedFolders(assets: AssetMeta[]): { dir: string; count: number }[] {
  const m = new Map<string, number>()
  for (const a of assets) if (a.path) m.set(dirOf(a.path), (m.get(dirOf(a.path)) ?? 0) + 1)
  return [...m.entries()].map(([dir, count]) => ({ dir, count })).sort((a, b) => a.dir.localeCompare(b.dir))
}

/** Nome curto da pasta (as duas últimas partes do caminho). */
export function shortDir(dir: string): string {
  const parts = dir.split(/[\\/]/).filter(Boolean)
  return parts.slice(-2).join(' / ') || dir
}

/** Tira dos projetos as fotos que saíram do catálogo. */
export function pruneProjects(projects: Project[], ids: Set<string>): Project[] {
  return projects.map((p) => ({ ...p, assetIds: p.assetIds.filter((id) => ids.has(id)) }))
}
