import type { Analysis, Issue } from './types'

/** Imagem RGBA mínima, compatível com ImageData. */
export interface Pixels {
  data: Uint8ClampedArray | Uint8Array
  width: number
  height: number
}

export function toGray(img: Pixels): Float32Array {
  const { data, width, height } = img
  const out = new Float32Array(width * height)
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    out[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]
  }
  return out
}

/** Variância do laplaciano: quanto maior, mais detalhe fino (mais nítida). */
export function laplacianVariance(gray: Float32Array, width: number, height: number): number {
  let sum = 0
  let sumSq = 0
  let n = 0
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x
      const v = gray[i - 1] + gray[i + 1] + gray[i - width] + gray[i + width] - 4 * gray[i]
      sum += v
      sumSq += v * v
      n++
    }
  }
  if (n === 0) return 0
  const mean = sum / n
  return sumSq / n - mean * mean
}

/**
 * Nitidez considerando a região mais nítida da foto (blocos 4x4), porque
 * retratos com fundo desfocado não devem ser punidos pelo bokeh.
 */
export function regionalSharpness(gray: Float32Array, width: number, height: number): number {
  const bw = Math.floor(width / 4)
  const bh = Math.floor(height / 4)
  if (bw < 3 || bh < 3) return laplacianVariance(gray, width, height)
  const values: number[] = []
  for (let by = 0; by < 4; by++) {
    for (let bx = 0; bx < 4; bx++) {
      const block = new Float32Array(bw * bh)
      for (let y = 0; y < bh; y++) {
        const row = (by * bh + y) * width + bx * bw
        block.set(gray.subarray(row, row + bw), y * bw)
      }
      values.push(laplacianVariance(block, bw, bh))
    }
  }
  values.sort((a, b) => b - a)
  // média dos dois blocos mais nítidos
  return (values[0] + values[1]) / 2
}

/** Converte a variância do laplaciano numa escala 0..100 (log). */
export function sharpnessScore(variance: number): number {
  if (variance <= 1) return 0
  const s = (Math.log10(variance) - 1) / 2.5 // 10 → 0, ~3160 → 100
  return Math.round(Math.max(0, Math.min(1, s)) * 100)
}

export function exposureStats(gray: Float32Array) {
  let sum = 0
  let hi = 0
  let lo = 0
  for (const v of gray) {
    sum += v
    if (v >= 250) hi++
    if (v <= 5) lo++
  }
  const n = gray.length || 1
  return { mean: sum / n / 2.55, clippedHigh: hi / n, clippedLow: lo / n }
}

/** Hash de diferença (dHash) de 64 bits; fotos quase iguais têm hashes próximos. */
export function dHash(gray: Float32Array, width: number, height: number): string {
  const cols = 9
  const rows = 8
  const small = new Float32Array(cols * rows)
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const x0 = Math.floor((x * width) / cols)
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * width) / cols))
      const y0 = Math.floor((y * height) / rows)
      const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * height) / rows))
      let s = 0
      let c = 0
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
        s += gray[yy * width + xx]
        c++
      }
      small[y * cols + x] = s / c
    }
  }
  let hex = ''
  for (let y = 0; y < rows; y++) {
    let byte = 0
    for (let x = 0; x < 8; x++) {
      byte = (byte << 1) | (small[y * cols + x] > small[y * cols + x + 1] ? 1 : 0)
    }
    hex += byte.toString(16).padStart(2, '0')
  }
  return hex
}

export function hamming(a: string, b: string): number {
  let d = 0
  for (let i = 0; i < Math.min(a.length, b.length); i += 2) {
    let x = parseInt(a.slice(i, i + 2), 16) ^ parseInt(b.slice(i, i + 2), 16)
    while (x) {
      d += x & 1
      x >>= 1
    }
  }
  return d
}

export function analyze(img: Pixels): Analysis {
  const gray = toGray(img)
  const sharpness = sharpnessScore(regionalSharpness(gray, img.width, img.height))
  const exp = exposureStats(gray)
  const issues: Issue[] = []
  if (sharpness < 35) issues.push('Desfocada')
  if (exp.clippedHigh > 0.08 || exp.mean > 82) issues.push('Superexposta')
  if (exp.clippedLow > 0.25 || exp.mean < 16) issues.push('Subexposta')
  const exposureFit = 1 - Math.min(1, Math.abs(exp.mean - 50) / 50)
  const clipPenalty = Math.min(1, exp.clippedHigh * 4 + exp.clippedLow * 1.5)
  const score = Math.round(sharpness * 0.65 + exposureFit * 100 * 0.25 + (1 - clipPenalty) * 100 * 0.1)
  return {
    sharpness,
    exposure: Math.round(exp.mean),
    clippedHigh: exp.clippedHigh,
    clippedLow: exp.clippedLow,
    hash: dHash(gray, img.width, img.height),
    score,
    issues,
  }
}

export interface GroupInput {
  id: string
  capturedAt: number
  hash?: string
  score?: number
}

/**
 * Agrupa fotos de rajada ou da mesma cena: em ordem de captura, uma foto entra no
 * grupo da anterior se foi feita até `maxGapMs` depois E é visualmente parecida,
 * ou se é quase idêntica (duplicata), independentemente do tempo.
 */
export function groupBursts(
  items: GroupInput[],
  opts: { maxGapMs?: number; similar?: number; duplicate?: number } = {},
): { groups: Map<string, string[]>; best: Set<string> } {
  const maxGap = opts.maxGapMs ?? 4000
  const similar = opts.similar ?? 18
  const duplicate = opts.duplicate ?? 6
  const sorted = [...items].sort((a, b) => a.capturedAt - b.capturedAt)
  const groups = new Map<string, string[]>()
  let current: GroupInput[] = []
  const flush = () => {
    if (current.length) groups.set(current[0].id, current.map((c) => c.id))
    current = []
  }
  for (const item of sorted) {
    const prev = current[current.length - 1]
    if (prev) {
      const d = prev.hash && item.hash ? hamming(prev.hash, item.hash) : 64
      const close = item.capturedAt - prev.capturedAt <= maxGap
      if (!((close && d <= similar) || d <= duplicate)) flush()
    }
    current.push(item)
  }
  flush()
  const byId = new Map(items.map((i) => [i.id, i]))
  const best = new Set<string>()
  for (const ids of groups.values()) {
    if (ids.length < 2) continue
    let top = ids[0]
    for (const id of ids) if ((byId.get(id)?.score ?? 0) > (byId.get(top)?.score ?? 0)) top = id
    best.add(top)
  }
  return { groups, best }
}

/** Ponto de corte da piscada: acima disso nos dois olhos, consideramos olhos fechados. */
export const BLINK_CLOSED = 0.5

export interface FaceSummary {
  blink: [number, number]
  sharpness: number
  box: [number, number, number, number]
}

/**
 * Refina a análise com os rostos detectados: em retratos o que importa é o rosto.
 * - rosto nítido anula "Desfocada" (o fundo pode estar desfocado de propósito);
 * - rosto principal sem foco vira "Rosto desfocado";
 * - qualquer rosto relevante de olhos fechados vira "Olhos fechados" e perde pontos.
 */
export function applyFaces(base: Analysis, faces: FaceSummary[] | undefined, minWidth = 0.05): Analysis {
  const relevant = (faces ?? []).filter((f) => f.box[2] >= minWidth)
  if (!relevant.length) return base
  const main = relevant.reduce((a, b) => (b.box[2] * b.box[3] > a.box[2] * a.box[3] ? b : a))
  const closed = relevant.some((f) => Math.min(f.blink[0], f.blink[1]) >= BLINK_CLOSED)
  let issues: Issue[] = base.issues.filter((i) => i !== 'Olhos fechados' && i !== 'Rosto desfocado')
  if (main.sharpness >= 45) issues = issues.filter((i) => i !== 'Desfocada')
  else if (main.sharpness < 30) issues.push('Rosto desfocado')
  if (closed) issues.push('Olhos fechados')
  // Nitidez do rosto pesa tanto quanto a da foto inteira; olhos fechados tiram 30 pontos.
  const sharp = Math.max(base.sharpness, main.sharpness)
  let score = base.score + (sharp - base.sharpness) * 0.65 * 0.5
  if (main.sharpness < 30) score -= 15
  if (closed) score -= 30
  return { ...base, issues, score: Math.round(Math.max(0, Math.min(100, score))) }
}
