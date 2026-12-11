import { describe, expect, it } from 'vitest'
import { newSpot, pickSource } from '../spots'

describe('manchas', () => {
  it('escolhe a origem no lado de textura parecida, longe da borda forte', () => {
    // Metade esquerda escura com listras, metade direita lisa e clara; mancha no lado claro.
    const w = 200, h = 100
    const data = new Uint8Array(w * h * 4)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const v = x < 100 ? (x % 6 < 3 ? 20 : 90) : 200
      const i = (y * w + x) * 4
      data[i] = data[i + 1] = data[i + 2] = v
      data[i + 3] = 255
    }
    const r = 0.03
    const { dx, dy } = pickSource({ data, width: w, height: h }, 0.75, 0.5, r)
    const sx = 0.75 + dx
    expect(sx).toBeGreaterThan(0.5 + r)
    expect(Math.abs(dx) + Math.abs(dy)).toBeGreaterThan(0)
  })

  it('ponto novo tem origem ao lado', () => {
    const s = newSpot(0.5, 0.5, 0.02)
    expect(s.dx).toBeGreaterThan(0)
    expect(s.mode).toBe('heal')
  })
})
