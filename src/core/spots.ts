import type { Spot } from './types'

export const MAX_SPOTS = 32

export function newSpot(x: number, y: number, r: number, mode: Spot['mode'] = 'heal'): Spot {
  return { id: crypto.randomUUID(), x, y, r, dx: r * 2.4, dy: 0, mode, feather: 50 }
}

interface Img {
  data: Uint8Array | Uint8ClampedArray
  width: number
  height: number
  /** As linhas vêm de baixo para cima (leitura do WebGL). */
  flipY?: boolean
}

const lum = (img: Img, x: number, y: number) => {
  const px = Math.min(img.width - 1, Math.max(0, Math.round(x)))
  let py = Math.min(img.height - 1, Math.max(0, Math.round(y)))
  if (img.flipY) py = img.height - 1 - py
  const i = (py * img.width + px) * 4
  return 0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2]
}

/** Média e desvio de luminância num anel (ou disco) em pixels. */
function stats(img: Img, cx: number, cy: number, r0: number, r1: number) {
  let s = 0, s2 = 0, n = 0
  for (let k = 0; k < 3; k++) {
    const rr = r0 + ((r1 - r0) * (k + 0.5)) / 3
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2
      const v = lum(img, cx + Math.cos(a) * rr, cy + Math.sin(a) * rr)
      s += v
      s2 += v * v
      n++
    }
  }
  const m = s / n
  return { mean: m, dev: Math.sqrt(Math.max(0, s2 / n - m * m)) }
}

/**
 * Escolhe de onde copiar: procura em volta do ponto (12 direções, 2 distâncias) a área cuja
 * luz e textura mais se parecem com a borda do ponto, sem sair da foto.
 */
export function pickSource(img: Img, x: number, y: number, r: number): { dx: number; dy: number } {
  const W = img.width, H = img.height
  const cx = x * W, cy = y * H, rp = Math.max(1, r * W)
  const edge = stats(img, cx, cy, rp * 1.05, rp * 1.5)
  let best = { dx: r * 2.4, dy: 0, score: Infinity }
  for (const dist of [2.4, 3.6]) {
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2
      const sx = cx + Math.cos(a) * rp * dist
      const sy = cy + Math.sin(a) * rp * dist
      if (sx - rp < 0 || sy - rp < 0 || sx + rp > W || sy + rp > H) continue
      const inner = stats(img, sx, sy, 0, rp)
      const ring = stats(img, sx, sy, rp * 1.05, rp * 1.5)
      // Parecido com a borda do ponto, sem bordas fortes dentro, e de preferência perto.
      const score = Math.abs(ring.mean - edge.mean) + Math.abs(inner.mean - edge.mean) * 0.5 + Math.abs(inner.dev - edge.dev) * 1.5 + dist * 2
      if (score < best.score) best = { dx: (sx - cx) / W, dy: (sy - cy) / H, score }
    }
  }
  return { dx: best.dx, dy: best.dy }
}
