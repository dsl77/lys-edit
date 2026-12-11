import type { Pixels } from './analysis'
import type { Adjustments } from './types'

const lin = (v: number) => {
  const c = v / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}
const LIN = Float32Array.from({ length: 256 }, (_, i) => lin(i))
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))

/**
 * Ajuste automático: um ponto de partida conservador, calculado sobre uma amostra da foto.
 * - Exposição: leva a média logarítmica da luminância para perto do cinza médio.
 * - Balanço de branco: "mundo cinza" só nos tons médios, aplicado em um terço para não
 *   apagar a luz quente de fim de tarde ou de interiores.
 * - Altas luzes/sombras: recupera quando há muitos pixels estourados ou empastados.
 */
export function autoAdjust(img: Pixels, faceLuma?: number): Partial<Adjustments> {
  const { data } = img
  let logSum = 0
  let n = 0
  let r = 0, g = 0, b = 0, m = 0
  let hi = 0, lo = 0
  for (let i = 0; i < data.length; i += 4) {
    const R = LIN[data[i]], G = LIN[data[i + 1]], B = LIN[data[i + 2]]
    const Y = 0.2126 * R + 0.7152 * G + 0.0722 * B
    logSum += Math.log(Y + 1e-4)
    n++
    if (data[i] >= 250 || data[i + 1] >= 250 || data[i + 2] >= 250) hi++
    if (Y < 0.002) lo++
    if (Y > 0.03 && Y < 0.6) {
      r += R; g += G; b += B; m++
    }
  }
  if (!n) return {}
  const geo = Math.exp(logSum / n)
  // Com rosto, mira a pele um pouco acima do cinza médio; sem rosto, a cena inteira.
  const target = faceLuma !== undefined ? 0.3 : 0.18
  const measured = faceLuma !== undefined ? Math.max(1e-4, faceLuma) : geo
  const exposure = clamp(Math.log2(target / measured) * 0.8, -2, 2)
  let temperature = 0
  let tint = 0
  if (m > n * 0.05) {
    r /= m; g /= m; b /= m
    // O renderizador multiplica R por (1 + 0.25t) e B por (1 - 0.25t); G por (1 - 0.2·tint).
    const t = (b - r) / (0.25 * (r + b))
    const rb = (r * (1 + 0.25 * t) + b * (1 - 0.25 * t)) / 2
    const ti = (1 - rb / g) / 0.2
    // Só um terço da correção: o "mundo cinza" erra em cenas dominadas por uma cor (pele, pôr do sol).
    // Com rosto, a pele e o cenário puxam o "mundo cinza" para o quente: corrige bem menos.
    const k = faceLuma !== undefined ? 0.12 : 0.35
    temperature = clamp(t * 100 * k, -25, 25)
    tint = clamp(ti * 100 * k, -15, 15)
  }
  const hiFrac = hi / n
  const loFrac = lo / n
  return {
    exposure: Math.round(exposure * 20) / 20,
    temperature: Math.round(temperature),
    tint: Math.round(tint),
    highlights: hiFrac > 0.01 ? -Math.round(clamp(hiFrac * 600, 15, 60)) : 0,
    shadows: loFrac > 0.03 ? Math.round(clamp(loFrac * 300, 10, 45)) : 0,
    vibrance: 10,
  }
}

/** Luminância linear média do centro do rosto (bochechas e testa), para expor pela pele. */
export function faceLuma(img: Pixels, box: [number, number, number, number], flipY = false): number | undefined {
  const [bx, by0, bw, bh] = box
  const by = flipY ? 1 - by0 - bh : by0
  const x0 = Math.floor((bx + bw * 0.25) * img.width)
  const x1 = Math.ceil((bx + bw * 0.75) * img.width)
  const y0 = Math.floor((by + bh * 0.25) * img.height)
  const y1 = Math.ceil((by + bh * 0.75) * img.height)
  let sum = 0
  let n = 0
  for (let y = Math.max(0, y0); y < Math.min(img.height, y1); y++) {
    for (let x = Math.max(0, x0); x < Math.min(img.width, x1); x++) {
      const i = (y * img.width + x) * 4
      sum += 0.2126 * LIN[img.data[i]] + 0.7152 * LIN[img.data[i + 1]] + 0.0722 * LIN[img.data[i + 2]]
      n++
    }
  }
  return n > 16 ? sum / n : undefined
}
