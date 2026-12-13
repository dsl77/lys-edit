import type { Adjustments } from './types'

export const IDENTITY_CURVE = [0, 0, 255, 255]

export type CurveKey = 'curve' | 'curveR' | 'curveG' | 'curveB'

/** Pontos [x, y, ...] em pares ordenados por x, sem x repetido. */
export function curvePairs(flat: number[] | undefined): [number, number][] {
  const out: [number, number][] = []
  const f = flat && flat.length >= 4 ? flat : IDENTITY_CURVE
  for (let i = 0; i + 1 < f.length; i += 2) out.push([clamp(f[i], 0, 255), clamp(f[i + 1], 0, 255)])
  out.sort((a, b) => a[0] - b[0])
  return out.filter((p, i) => i === 0 || p[0] > out[i - 1][0])
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v))
}

/**
 * Curva suave que passa pelos pontos sem ondular (interpolação cúbica monótona,
 * Fritsch-Carlson). Antes do primeiro e depois do último ponto fica reta.
 */
export function curveFn(flat: number[] | undefined): (x: number) => number {
  const p = curvePairs(flat)
  if (p.length < 2) return (x) => x
  const n = p.length
  const d: number[] = []
  for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0]))
  const m: number[] = [d[0]]
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2)
  m.push(d[n - 2])
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0
      m[i + 1] = 0
      continue
    }
    const a = m[i] / d[i]
    const b = m[i + 1] / d[i]
    const s = a * a + b * b
    if (s > 9) {
      const t = 3 / Math.sqrt(s)
      m[i] = t * a * d[i]
      m[i + 1] = t * b * d[i]
    }
  }
  return (x: number) => {
    if (x <= p[0][0]) return p[0][1]
    if (x >= p[n - 1][0]) return p[n - 1][1]
    let i = 0
    while (i < n - 2 && x > p[i + 1][0]) i++
    const h = p[i + 1][0] - p[i][0]
    const t = (x - p[i][0]) / h
    const t2 = t * t
    const t3 = t2 * t
    const y = (2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * p[i + 1][1] + (t3 - t2) * h * m[i + 1]
    return clamp(y, 0, 255)
  }
}

export function isIdentityCurve(flat: number[] | undefined): boolean {
  const p = curvePairs(flat)
  return p.every(([x, y]) => Math.abs(x - y) < 0.01) && p[0][0] === 0 && p[p.length - 1][0] === 255
}

export function hasTone(a: Partial<Adjustments>): boolean {
  return (
    !isIdentityCurve(a.curve) ||
    !isIdentityCurve(a.curveR) ||
    !isIdentityCurve(a.curveG) ||
    !isIdentityCurve(a.curveB) ||
    (a.levelsInBlack ?? 0) !== 0 ||
    (a.levelsInWhite ?? 255) !== 255 ||
    (a.levelsGamma ?? 1) !== 1 ||
    (a.levelsOutBlack ?? 0) !== 0 ||
    (a.levelsOutWhite ?? 255) !== 255
  )
}

/** Níveis: entrada preto/branco, meio-tom e saída, de 0..1 para 0..1. */
export function levelsFn(a: Partial<Adjustments>): (v: number) => number {
  const ib = a.levelsInBlack ?? 0
  const iw = Math.max(ib + 1, a.levelsInWhite ?? 255)
  const g = clamp(a.levelsGamma ?? 1, 0.1, 9.99)
  const ob = a.levelsOutBlack ?? 0
  const ow = a.levelsOutWhite ?? 255
  return (v) => {
    const t = clamp((v * 255 - ib) / (iw - ib), 0, 1)
    return (ob + Math.pow(t, 1 / g) * (ow - ob)) / 255
  }
}

/** Tabela de tons (níveis → curva geral → curva do canal), `n` posições RGBA de 0..1. */
export function buildToneLut(a: Partial<Adjustments>, n = 1024): Float32Array {
  const lv = levelsFn(a)
  const master = curveFn(a.curve)
  const ch = [curveFn(a.curveR), curveFn(a.curveG), curveFn(a.curveB)]
  const out = new Float32Array(n * 4)
  for (let i = 0; i < n; i++) {
    const v = master(lv(i / (n - 1)) * 255)
    for (let c = 0; c < 3; c++) out[i * 4 + c] = ch[c](v) / 255
    out[i * 4 + 3] = 1
  }
  return out
}

/** Float para meio-float (16 bits), para a textura da tabela. */
export function toHalf(v: number): number {
  const f = new Float32Array([v])
  const x = new Uint32Array(f.buffer)[0]
  const sign = (x >> 16) & 0x8000
  let exp = ((x >> 23) & 0xff) - 127 + 15
  const mant = x & 0x7fffff
  if (exp <= 0) return sign
  if (exp >= 31) return sign | 0x7c00
  exp = exp & 0x1f
  return sign | (exp << 10) | (mant >> 13)
}

/** Predefinições de curva geral (pontos em 0..255). */
export const CURVE_PRESETS: { id: string; label: string; pts: number[] }[] = [
  { id: 'linear', label: 'Linear', pts: [0, 0, 255, 255] },
  { id: 'medio', label: 'Contraste médio', pts: [0, 0, 64, 56, 128, 128, 192, 200, 255, 255] },
  { id: 'forte', label: 'Contraste forte', pts: [0, 0, 64, 48, 128, 128, 192, 208, 255, 255] },
  { id: 'fosco', label: 'Preto fosco', pts: [0, 28, 64, 70, 128, 130, 192, 196, 255, 250] },
]
