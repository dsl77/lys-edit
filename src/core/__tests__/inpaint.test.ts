import { describe, expect, it } from 'vitest'
import { inpaint } from '../inpaint'

describe('preenchimento de área', () => {
  it('continua um padrão listrado dentro do buraco', () => {
    const w = 120
    const h = 90
    const rgba = new Float32Array(w * h * 4)
    const truth = new Float32Array(w * h)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const v = Math.floor(x / 6) % 2 ? 0.85 : 0.15
        truth[y * w + x] = v
        rgba.set([v, v * 0.8, v * 0.6, 1], (y * w + x) * 4)
      }
    const mask = new Uint8Array(w * h)
    for (let y = 35; y < 55; y++) for (let x = 50; x < 70; x++) {
      mask[y * w + x] = 1
      rgba.set([1, 0, 0, 1], (y * w + x) * 4)
    }
    const t0 = performance.now()
    inpaint({ rgba, width: w, height: h, mask })
    const ms = performance.now() - t0
    let err = 0
    let n = 0
    for (let i = 0; i < w * h; i++) if (mask[i]) {
      err += Math.abs(rgba[i * 4] - truth[i])
      n++
    }
    // Sem vermelho sobrando e próximo do padrão real.
    expect(err / n).toBeLessThan(0.2)
    expect(ms).toBeLessThan(3000)
  })
})
