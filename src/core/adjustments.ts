import type { Adjustments, LocalAdjustment, LocalKind } from './types'

export function defaultAdjustments(): Adjustments {
  return {
    temperature: 0,
    tint: 0,
    exposure: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    vibrance: 0,
    saturation: 0,
    sharpen: 0,
    hslHue: Array(8).fill(0),
    hslSat: Array(8).fill(0),
    hslLum: Array(8).fill(0),
    splitShadowHue: 220,
    splitShadowSat: 0,
    splitHighlightHue: 40,
    splitHighlightSat: 0,
    splitBalance: 0,
    skinSmooth: 0,
    eyes: 0,
    teeth: 0,
    undereye: 0,
    blemish: 0,
    vignette: 0,
    bgBlur: 0,
    bgMode: 'none',
    bgColor: '#e8e2d8',
    bgColor2: '#5f574e',
    bgImageBlur: 15,
    bgEdge: 0,
    bgDefringe: 50,
    locals: [],
    spots: [],
    curve: [0, 0, 255, 255],
    curveR: [0, 0, 255, 255],
    curveG: [0, 0, 255, 255],
    curveB: [0, 0, 255, 255],
    levelsInBlack: 0,
    levelsInWhite: 255,
    levelsGamma: 1,
    levelsOutBlack: 0,
    levelsOutWhite: 255,
    gradeMidHue: 30,
    gradeMidSat: 0,
    gradeGlobalHue: 30,
    gradeGlobalSat: 0,
    gradeBlend: 50,
    clarity: 0,
    texture: 0,
    dehaze: 0,
    noiseLuma: 0,
    noiseColor: 0,
    lensDistortion: 0,
    lensVignette: 0,
    lensCA: 0,
    calShadowTint: 0,
    calRedHue: 0,
    calRedSat: 0,
    calGreenHue: 0,
    calGreenSat: 0,
    calBlueHue: 0,
    calBlueSat: 0,
    cropX: 0,
    cropY: 0,
    cropW: 1,
    cropH: 1,
    angle: 0,
    rot90: 0,
    flipH: false,
    flipV: false,
    cropAspect: 'original',
    redEye: 0,
    glassesGlare: 0,
    deblur: 0,
    restoreOld: 0,
    areas: [],
    maskEdits: [],
    liquify: [],
    faceSkip: [],
    faceSwaps: [],
  }
}

/** Campos de geometria (corte, rotação e espelhamento). */
export const GEOMETRY_KEYS = ['cropX', 'cropY', 'cropW', 'cropH', 'angle', 'rot90', 'flipH', 'flipV', 'cropAspect'] as const

export function hasGeometry(a: Partial<Adjustments>): boolean {
  return (a.cropX ?? 0) !== 0 || (a.cropY ?? 0) !== 0 || (a.cropW ?? 1) !== 1 || (a.cropH ?? 1) !== 1 || (a.angle ?? 0) !== 0 || (a.rot90 ?? 0) % 4 !== 0 || !!a.flipH || !!a.flipV
}

/** Ajustes padrão mantendo o corte da foto (para o "antes" ter o mesmo enquadramento). */
export function baseWithGeometry(a: Adjustments): Adjustments {
  const d = defaultAdjustments() as unknown as Record<string, unknown>
  for (const k of GEOMETRY_KEYS) d[k] = a[k] ?? d[k]
  d.lensDistortion = a.lensDistortion ?? 0
  return d as unknown as Adjustments
}

export function cloneAdjustments(a: Adjustments): Adjustments {
  return {
    ...a,
    hslHue: [...a.hslHue],
    hslSat: [...a.hslSat],
    hslLum: [...a.hslLum],
    locals: (a.locals ?? []).map((l) => ({ ...l, strokes: l.strokes.map((s) => ({ ...s, pts: [...s.pts] })) })),
    spots: (a.spots ?? []).map((s) => ({ ...s })),
    curve: [...(a.curve ?? [0, 0, 255, 255])],
    curveR: [...(a.curveR ?? [0, 0, 255, 255])],
    curveG: [...(a.curveG ?? [0, 0, 255, 255])],
    curveB: [...(a.curveB ?? [0, 0, 255, 255])],
    areas: (a.areas ?? []).map((x) => ({ ...x, strokes: x.strokes.map((st) => ({ ...st, pts: [...st.pts] })) })),
    faceSkip: [...(a.faceSkip ?? [])],
    faceSwaps: (a.faceSwaps ?? []).map((x) => ({ ...x })),
    liquify: (a.liquify ?? []).map((x) => ({ ...x, pts: [...x.pts] })),
    maskEdits: (a.maskEdits ?? []).map((x) => ({ ...x, strokes: x.strokes.map((st) => ({ ...st, pts: [...st.pts] })) })),
  }
}

export const MAX_LOCALS = 4

/** Novo ajuste local com posição inicial sensata para cada tipo. */
export function newLocal(kind: LocalKind): LocalAdjustment {
  const base = { id: crypto.randomUUID(), kind, feather: 50, invert: false, strokes: [], exposure: 0, contrast: 0, temperature: 0, tint: 0, saturation: 0, sharpen: 0 }
  if (kind === 'linear') return { ...base, x1: 0.5, y1: 0.05, x2: 0.5, y2: 0.45, rx: 0, ry: 0 }
  if (kind === 'radial') return { ...base, x1: 0.5, y1: 0.45, x2: 0, y2: 0, rx: 0.25, ry: 0.3 }
  return { ...base, x1: 0, y1: 0, x2: 0, y2: 0, rx: 0, ry: 0, feather: 30 }
}

export const LOCAL_LABELS: Record<LocalKind, string> = { linear: 'Gradiente', radial: 'Radial', brush: 'Pincel' }

/** Grupos de ajustes que podem ser copiados separadamente ao sincronizar. */
export const ADJUSTMENT_GROUPS = {
  balanco: ['temperature', 'tint'],
  tom: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'],
  presenca: ['vibrance', 'saturation', 'sharpen'],
  hsl: ['hslHue', 'hslSat', 'hslLum'],
  curvas: ['curve', 'curveR', 'curveG', 'curveB', 'levelsInBlack', 'levelsInWhite', 'levelsGamma', 'levelsOutBlack', 'levelsOutWhite'],
  separacao: ['splitShadowHue', 'splitShadowSat', 'splitHighlightHue', 'splitHighlightSat', 'splitBalance', 'gradeMidHue', 'gradeMidSat', 'gradeGlobalHue', 'gradeGlobalSat', 'gradeBlend'],
  detalhe: ['clarity', 'texture', 'dehaze', 'noiseLuma', 'noiseColor'],
  lente: ['lensDistortion', 'lensVignette', 'lensCA'],
  calibracao: ['calShadowTint', 'calRedHue', 'calRedSat', 'calGreenHue', 'calGreenSat', 'calBlueHue', 'calBlueSat'],
  retrato: ['skinSmooth', 'eyes', 'teeth', 'undereye', 'blemish'],
  efeitos: ['vignette', 'bgBlur'],
  fundo: ['bgMode', 'bgColor', 'bgColor2', 'bgImage', 'bgImageBlur', 'bgEdge', 'bgDefringe'],
  locais: ['locals'],
  manchas: ['spots'],
  retoqueIa: ['redEye', 'glassesGlare', 'deblur', 'restoreOld'],
  areas: ['areas'],
  mascaras: ['maskEdits'],
  corpo: ['liquify'],
  familia: ['faceSkip', 'faceSwaps'],
  perfil: ['cameraProfile'],
  corte: ['cropX', 'cropY', 'cropW', 'cropH', 'angle', 'rot90', 'flipH', 'flipV', 'cropAspect'],
} as const satisfies Record<string, readonly (keyof Adjustments)[]>

export type AdjustmentGroup = keyof typeof ADJUSTMENT_GROUPS

export const GROUP_LABELS: Record<AdjustmentGroup, string> = {
  balanco: 'Balanço de branco',
  tom: 'Tom',
  presenca: 'Presença',
  hsl: 'HSL',
  curvas: 'Curvas e níveis',
  separacao: 'Gradação de cor',
  detalhe: 'Detalhe',
  lente: 'Correção de lente',
  calibracao: 'Calibração',
  corte: 'Corte e rotação',
  retrato: 'Retrato',
  efeitos: 'Efeitos',
  locais: 'Ajustes locais',
  manchas: 'Manchas',
  retoqueIa: 'Retoque IA',
  areas: 'Retoque por área',
  mascaras: 'Máscaras ajustadas',
  corpo: 'Editor de corpo',
  familia: 'Fotografia de família',
  perfil: 'Perfil de câmera',
  fundo: 'Troca de fundo',
}

/** Extrai apenas os campos dos grupos escolhidos. */
export function pickGroups(a: Adjustments, groups: AdjustmentGroup[]): Partial<Adjustments> {
  const out: Record<string, unknown> = {}
  const src = cloneAdjustments(a) as unknown as Record<string, unknown>
  for (const g of groups) for (const k of ADJUSTMENT_GROUPS[g]) out[k] = src[k]
  return out as Partial<Adjustments>
}

/** Aplica um conjunto parcial de ajustes sobre outro, sem mutar o original. */
export function applyPartial(base: Adjustments, patch: Partial<Adjustments>): Adjustments {
  const next = cloneAdjustments(base)
  for (const [k, v] of Object.entries(patch)) {
    ;(next as unknown as Record<string, unknown>)[k] = Array.isArray(v) ? [...v] : v
  }
  return next
}

export function isDefault(a: Adjustments): boolean {
  return JSON.stringify(a) === JSON.stringify(defaultAdjustments())
}

/** Converte uma matiz (graus) em cor RGB 0..1 com saturação e luminosidade fixas. */
export function hueToRgb(hue: number): [number, number, number] {
  const h = (((hue % 360) + 360) % 360) / 60
  const x = 1 - Math.abs((h % 2) - 1)
  const table: [number, number, number][] = [
    [1, x, 0],
    [x, 1, 0],
    [0, 1, x],
    [0, x, 1],
    [x, 0, 1],
    [1, 0, x],
  ]
  return table[Math.min(5, Math.floor(h))]
}
