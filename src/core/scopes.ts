/**
 * Escopos de vídeo calculados sobre a imagem renderizada (amostrada): histograma, forma de onda
 * de luminância, parade RGB e vetorscópio. Tudo em memória, em vetores pequenos e reaproveitados.
 */
export type ScopeKind = 'histograma' | 'onda' | 'parade' | 'vetor'

export interface HistogramData {
  kind: 'histograma'
  r: Uint32Array
  g: Uint32Array
  b: Uint32Array
  l: Uint32Array
}

/** Densidades em grade: `bins[row * w + col]`, linha 0 = topo. Parade tem 3 canais seguidos. */
export interface GridData {
  kind: 'onda' | 'parade' | 'vetor'
  w: number
  h: number
  bins: Uint32Array
  /** Parade: número de canais (3); demais: 1. */
  channels: number
}

export type ScopeData = HistogramData | GridData

export const WAVE_W = 256
export const WAVE_H = 128
export const VEC = 128

const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b

/**
 * `px` vem do WebGL (linhas de baixo para cima); o eixo x é o mesmo da foto, e é só ele que a forma
 * de onda usa. `step` pula pixels para manter o custo baixo em imagens grandes.
 */
export function computeScope(kind: ScopeKind, px: Uint8Array | Uint8ClampedArray, width: number, height: number, step = 4): ScopeData {
  if (kind === 'histograma') {
    const r = new Uint32Array(256), g = new Uint32Array(256), b = new Uint32Array(256), l = new Uint32Array(256)
    for (let i = 0; i < px.length; i += 4 * step) {
      r[px[i]]++
      g[px[i + 1]]++
      b[px[i + 2]]++
      l[Math.round(luma(px[i], px[i + 1], px[i + 2]))]++
    }
    return { kind, r, g, b, l }
  }
  // Para a grade, amostra em blocos de linhas e colunas (pula linhas inteiras para ser rápido).
  const s = Math.max(1, Math.round(Math.sqrt(step)))
  if (kind === 'vetor') {
    const bins = new Uint32Array(VEC * VEC)
    for (let y = 0; y < height; y += s) {
      for (let x = 0; x < width; x += s) {
        const i = (y * width + x) * 4
        const R = px[i] / 255, G = px[i + 1] / 255, B = px[i + 2] / 255
        const Y = luma(R, G, B)
        const cb = (B - Y) / 1.8556 // -0.5..0.5
        const cr = (R - Y) / 1.5748
        const cx = Math.min(VEC - 1, Math.max(0, Math.round((cb + 0.5) * (VEC - 1))))
        const cy = Math.min(VEC - 1, Math.max(0, Math.round((0.5 - cr) * (VEC - 1))))
        bins[cy * VEC + cx]++
      }
    }
    return { kind, w: VEC, h: VEC, bins, channels: 1 }
  }
  // Na forma de onda as colunas não podem ter buracos: o passo horizontal fica pequeno.
  const xs = Math.max(1, Math.min(s, Math.floor(width / (WAVE_W * 2))))
  const channels = kind === 'parade' ? 3 : 1
  const bins = new Uint32Array(WAVE_W * WAVE_H * channels)
  const plane = WAVE_W * WAVE_H
  for (let y = 0; y < height; y += s) {
    for (let x = 0; x < width; x += xs) {
      const i = (y * width + x) * 4
      const col = Math.min(WAVE_W - 1, Math.floor((x / width) * WAVE_W))
      if (channels === 1) {
        const v = luma(px[i], px[i + 1], px[i + 2])
        const row = WAVE_H - 1 - Math.min(WAVE_H - 1, Math.floor((v / 255) * WAVE_H))
        bins[row * WAVE_W + col]++
      } else {
        for (let c = 0; c < 3; c++) {
          const row = WAVE_H - 1 - Math.min(WAVE_H - 1, Math.floor((px[i + c] / 255) * WAVE_H))
          bins[c * plane + row * WAVE_W + col]++
        }
      }
    }
  }
  return { kind, w: WAVE_W, h: WAVE_H, bins, channels }
}

/** Direção da "linha de pele" no vetorscópio (tons de pele de qualquer etnia caem perto dela). */
export const SKIN_LINE = { cb: Math.cos((123 * Math.PI) / 180), cr: Math.sin((123 * Math.PI) / 180) }

/** Fração de pixels estourados (algum canal em 255) e empastados (todos em 0), para o aviso de recorte. */
export function clipStats(h: HistogramData) {
  let total = 0
  for (let i = 0; i < 256; i++) total += h.l[i]
  if (!total) return { high: 0, low: 0 }
  const high = Math.max(h.r[255], h.g[255], h.b[255]) / total
  const low = Math.min(h.r[0], h.g[0], h.b[0]) / total
  return { high, low }
}
