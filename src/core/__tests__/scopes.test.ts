import { describe, expect, it } from 'vitest'
import { clipStats, computeScope, VEC, WAVE_H, WAVE_W, type GridData, type HistogramData } from '../scopes'

function px(w: number, h: number, fn: (x: number, y: number) => [number, number, number]) {
  const d = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b] = fn(x, y)
    const i = (y * w + x) * 4
    d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255
  }
  return d
}

describe('escopos', () => {
  it('forma de onda: degradê horizontal vira diagonal', () => {
    const img = px(256, 64, (x) => [x, x, x])
    const w = computeScope('onda', img, 256, 64, 1) as GridData
    expect(w.bins.length).toBe(WAVE_W * WAVE_H)
    const rowOf = (col: number) => { for (let r = 0; r < WAVE_H; r++) if (w.bins[r * WAVE_W + col]) return r; return -1 }
    expect(rowOf(0)).toBe(WAVE_H - 1)
    expect(rowOf(255)).toBe(0)
  })

  it('parade separa os canais', () => {
    const img = px(32, 32, () => [255, 0, 128])
    const p = computeScope('parade', img, 32, 32, 1) as GridData
    const plane = WAVE_W * WAVE_H
    const sumRow = (c: number, row: number) => { let s = 0; for (let x = 0; x < WAVE_W; x++) s += p.bins[c * plane + row * WAVE_W + x]; return s }
    expect(sumRow(0, 0)).toBeGreaterThan(0)
    expect(sumRow(1, WAVE_H - 1)).toBeGreaterThan(0)
  })

  it('vetorscópio: cinza no centro, vermelho para cima e à esquerda do centro', () => {
    const gray = computeScope('vetor', px(16, 16, () => [128, 128, 128]), 16, 16, 1) as GridData
    const c = Math.round((VEC - 1) / 2)
    let at = -1
    gray.bins.forEach((v, i) => { if (v) at = i })
    expect(Math.abs((at % VEC) - c)).toBeLessThanOrEqual(1)
    const red = computeScope('vetor', px(16, 16, () => [255, 0, 0]), 16, 16, 1) as GridData
    red.bins.forEach((v, i) => { if (v) at = i })
    expect(Math.floor(at / VEC)).toBeLessThan(c)
  })

  it('recortes', () => {
    const img = px(10, 10, (x) => (x === 0 ? [255, 255, 255] : x === 1 ? [0, 0, 0] : [120, 120, 120]))
    const s = clipStats(computeScope('histograma', img, 10, 10, 1) as HistogramData)
    expect(s.high).toBeCloseTo(0.1)
    expect(s.low).toBeCloseTo(0.1)
  })
})
