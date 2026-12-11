import { cloneAdjustments, defaultAdjustments } from './adjustments'
import type { Adjustments, AssetMeta } from './types'

/**
 * Estilo pessoal aprendido: o NORVA PRO compara cada foto que você editou com o que o ajuste
 * automático faria nela e guarda a diferença típica (mediana). Na edição em lote, cada foto
 * nova recebe a correção automática dela (luz e cor da cena) mais o seu jeito de editar.
 */
export interface StyleProfile {
  id: string
  name: string
  createdAt: number
  /** Fotos usadas para aprender; quantas tinham rosto. */
  samples: number
  portraitSamples: number
  /** Diferença mediana entre a sua edição e o automático, por controle numérico. */
  delta: Partial<Record<ScalarKey, number>>
  /** Diferença mediana por faixa do HSL. */
  hsl: { hue: number[]; sat: number[]; lum: number[] }
  /** Matizes da separação de tons (só valem quando a saturação aprendida é maior que zero). */
  splitShadowHue: number
  splitHighlightHue: number
  /** Retoque (só entra em fotos com rosto). */
  portrait: Partial<Record<PortraitKey, number>>
  /** 0..100: quanto as suas edições variam entre si na exposição e na cor. */
  spread: number
}

export const SCALAR_KEYS = [
  'exposure', 'temperature', 'tint', 'contrast', 'highlights', 'shadows', 'whites', 'blacks',
  'vibrance', 'saturation', 'sharpen', 'splitShadowSat', 'splitHighlightSat', 'splitBalance', 'vignette',
] as const
export type ScalarKey = (typeof SCALAR_KEYS)[number]

export const PORTRAIT_KEYS = ['skinSmooth', 'eyes', 'teeth', 'undereye', 'blemish'] as const
export type PortraitKey = (typeof PORTRAIT_KEYS)[number]

/** Limites de cada controle, para o resultado nunca sair da faixa do editor. */
const RANGE: Record<ScalarKey | PortraitKey, [number, number]> = {
  exposure: [-5, 5], temperature: [-100, 100], tint: [-100, 100], contrast: [-100, 100], highlights: [-100, 100],
  shadows: [-100, 100], whites: [-100, 100], blacks: [-100, 100], vibrance: [-100, 100], saturation: [-100, 100],
  sharpen: [0, 100], splitShadowSat: [0, 100], splitHighlightSat: [0, 100], splitBalance: [-100, 100], vignette: [-100, 100],
  skinSmooth: [0, 100], eyes: [0, 100], teeth: [0, 100], undereye: [0, 100], blemish: [0, 100],
}

export const AUTO_LABEL = 'Edição automática'

const clamp = (v: number, [a, b]: [number, number]) => Math.max(a, Math.min(b, v))

export function median(values: number[]): number {
  if (!values.length) return 0
  const s = [...values].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Média circular de matizes (0..360), para 350° e 10° darem 0° e não 180°. */
export function circularMean(hues: number[]): number {
  if (!hues.length) return 0
  let x = 0, y = 0
  for (const h of hues) {
    x += Math.cos((h * Math.PI) / 180)
    y += Math.sin((h * Math.PI) / 180)
  }
  const deg = (Math.atan2(y, x) * 180) / Math.PI
  return Math.round((deg + 360) % 360)
}

/** A foto tem edição feita por você (não só importada, e não só a edição automática em lote). */
export function isUserEdited(a: AssetMeta): boolean {
  if (a.historyIndex <= 0) return false
  const last = a.history[a.historyIndex]
  if (last?.label.startsWith(AUTO_LABEL)) return false
  return differsFromDefault(a.adjustments)
}

export function differsFromDefault(adj: Adjustments): boolean {
  const d = defaultAdjustments()
  for (const k of [...SCALAR_KEYS, ...PORTRAIT_KEYS]) if (Math.abs((adj[k] ?? 0) - (d[k] ?? 0)) > 1e-6) return true
  return adj.hslHue.some(Boolean) || adj.hslSat.some(Boolean) || adj.hslLum.some(Boolean)
}

export interface LearnSample {
  /** A edição que você fez. */
  user: Adjustments
  /** O que o automático faria na mesma foto, sem nenhum ajuste. */
  auto: Partial<Adjustments>
  hasFaces: boolean
}

export function learnStyle(name: string, samples: LearnSample[]): StyleProfile {
  const d = defaultAdjustments()
  const delta: StyleProfile['delta'] = {}
  for (const k of SCALAR_KEYS) {
    const v = median(samples.map((s) => (s.user[k] ?? d[k]) - (s.auto[k] ?? d[k])))
    if (Math.abs(v) > 1e-6) delta[k] = round(k, v)
  }
  const band = (key: 'hslHue' | 'hslSat' | 'hslLum') => Array.from({ length: 8 }, (_, i) => Math.round(median(samples.map((s) => s.user[key][i] ?? 0))))
  const faces = samples.filter((s) => s.hasFaces)
  const portrait: StyleProfile['portrait'] = {}
  for (const k of PORTRAIT_KEYS) {
    const v = median(faces.map((s) => s.user[k] ?? 0))
    if (v > 0) portrait[k] = Math.round(v)
  }
  // Variação: desvio absoluto mediano da exposição (em décimos de EV) e da temperatura.
  const expD = samples.map((s) => (s.user.exposure ?? 0) - (s.auto.exposure ?? 0))
  const tmpD = samples.map((s) => (s.user.temperature ?? 0) - (s.auto.temperature ?? 0))
  const mad = (xs: number[]) => median(xs.map((x) => Math.abs(x - median(xs))))
  const spread = Math.round(Math.min(100, mad(expD) * 60 + mad(tmpD) * 2))
  return {
    id: crypto.randomUUID(),
    name,
    createdAt: Date.now(),
    samples: samples.length,
    portraitSamples: faces.length,
    delta,
    hsl: { hue: band('hslHue'), sat: band('hslSat'), lum: band('hslLum') },
    splitShadowHue: circularMean(samples.filter((s) => s.user.splitShadowSat > 0).map((s) => s.user.splitShadowHue)) || d.splitShadowHue,
    splitHighlightHue: circularMean(samples.filter((s) => s.user.splitHighlightSat > 0).map((s) => s.user.splitHighlightHue)) || d.splitHighlightHue,
    portrait,
    spread,
  }
}

const round = (k: ScalarKey, v: number) => (k === 'exposure' ? Math.round(v * 20) / 20 : Math.round(v))

export interface ApplyOptions {
  /** 0..100: quanto do estilo entra (a correção automática da cena entra sempre). */
  strength: number
  hasFaces: boolean
  /** Retoque do estilo nas fotos com rosto. */
  retouch: boolean
}

/**
 * Edição de uma foto: parte da edição atual (mantém recorte de ajustes locais), aplica a correção
 * automática da cena e soma o estilo. Sem estilo, fica só a correção automática.
 */
export function applyStyle(base: Adjustments, auto: Partial<Adjustments>, style: StyleProfile | undefined, opt: ApplyOptions): Adjustments {
  const d = defaultAdjustments()
  const out = cloneAdjustments(base)
  const k = Math.max(0, Math.min(100, opt.strength)) / 100
  for (const key of SCALAR_KEYS) {
    const a = auto[key] ?? d[key]
    const s = style?.delta[key] ?? 0
    out[key] = round(key, clamp(a + s * k, RANGE[key]))
  }
  if (style) {
    out.hslHue = style.hsl.hue.map((v) => Math.round(v * k))
    out.hslSat = style.hsl.sat.map((v) => Math.round(v * k))
    out.hslLum = style.hsl.lum.map((v) => Math.round(v * k))
    out.splitShadowHue = style.splitShadowHue
    out.splitHighlightHue = style.splitHighlightHue
  } else {
    out.hslHue = Array(8).fill(0)
    out.hslSat = Array(8).fill(0)
    out.hslLum = Array(8).fill(0)
  }
  for (const key of PORTRAIT_KEYS) {
    const v = opt.hasFaces && opt.retouch ? (style?.portrait[key] ?? 0) * k : 0
    out[key] = Math.round(clamp(v, RANGE[key]))
  }
  return out
}

/**
 * Consistência entre fotos da mesma sequência (rajada ou cena): a mesma luz deve ganhar a mesma
 * exposição e o mesmo balanço de branco, para a galeria não "piscar". Usa a mediana do grupo.
 */
export function harmonize(items: { id: string; groupId?: string; auto: Partial<Adjustments> }[]): Map<string, Partial<Adjustments>> {
  const out = new Map<string, Partial<Adjustments>>()
  const groups = new Map<string, typeof items>()
  for (const it of items) {
    if (!it.groupId) {
      out.set(it.id, it.auto)
      continue
    }
    const g = groups.get(it.groupId) ?? []
    g.push(it)
    groups.set(it.groupId, g)
  }
  for (const g of groups.values()) {
    const shared: Partial<Adjustments> = {}
    for (const key of ['exposure', 'temperature', 'tint', 'highlights', 'shadows'] as const) {
      shared[key] = round(key, median(g.map((x) => x.auto[key] ?? 0)))
    }
    for (const it of g) out.set(it.id, { ...it.auto, ...shared })
  }
  return out
}

/** Perfis guardados no próprio aparelho (são poucos bytes cada). */
const KEY = 'lys:estilos'

export function loadStyles(): StyleProfile[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

export function saveStyles(list: StyleProfile[]) {
  localStorage.setItem(KEY, JSON.stringify(list))
}

/** Resumo legível do estilo, para o fotógrafo reconhecer o próprio jeito de editar. */
export function describeStyle(s: StyleProfile): string[] {
  const out: string[] = []
  const d = s.delta
  const say = (v: number | undefined, pos: string, neg: string, min = 4) => {
    if (v === undefined || Math.abs(v) < min) return
    out.push(v > 0 ? pos : neg)
  }
  if (d.exposure !== undefined && Math.abs(d.exposure) >= 0.15) out.push(d.exposure > 0 ? `mais clara (+${d.exposure.toFixed(2)} EV)` : `mais escura (${d.exposure.toFixed(2)} EV)`)
  say(d.temperature, 'mais quente', 'mais fria')
  say(d.tint, 'puxada para o magenta', 'puxada para o verde')
  say(d.contrast, 'mais contraste', 'contraste suave', 5)
  say(d.shadows, 'sombras abertas', 'sombras fechadas', 8)
  say(d.highlights, 'altas luzes mais claras', 'altas luzes recuperadas', 8)
  say(d.blacks, 'pretos lavados', 'pretos profundos', 8)
  say(d.saturation, 'cores mais saturadas', 'cores dessaturadas', 6)
  say(d.vibrance, 'mais vibração', 'menos vibração', 8)
  say(d.vignette, 'vinheta clara', 'vinheta escura', 8)
  if ((d.splitShadowSat ?? 0) >= 5 || (d.splitHighlightSat ?? 0) >= 5) out.push('separação de tons')
  if (s.hsl.sat.some((v) => Math.abs(v) >= 8) || s.hsl.lum.some((v) => Math.abs(v) >= 8) || s.hsl.hue.some((v) => Math.abs(v) >= 8)) out.push('cores ajustadas por faixa')
  if (Object.keys(s.portrait).length) out.push('retoque em retratos')
  return out.length ? out : ['próxima da correção automática']
}
