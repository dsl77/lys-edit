import { describe, expect, it } from 'vitest'
import { fitScale, place, stepZoom, zoomAt } from '../../ui/viewport'

const stage = { w: 1040, h: 840 }
const img = { w: 2000, h: 1000 }

describe('enquadramento do editor', () => {
  it('ajusta à área e centraliza', () => {
    const b = place(stage, img, null, { x: 50, y: 50 })
    expect(b.scale).toBeCloseTo(0.5)
    expect(b.left).toBeCloseTo(20)
    expect(b.top).toBeCloseTo(20 + (800 - 500) / 2)
  })
  it('zoom pelo scroll mantém parado o ponto sob o cursor', () => {
    const before = place(stage, img, null, { x: 0, y: 0 })
    const mx = 300
    const my = 400
    const u = (mx - before.left) / before.scale
    const z = zoomAt(stage, img, null, { x: 0, y: 0 }, 1, mx, my)
    const after = place(stage, img, z.zoom, z.pan)
    expect((mx - after.left) / after.scale).toBeCloseTo(u)
    expect(after.scale).toBe(1)
  })
  it('abaixo do ajuste volta a ajustar e os degraus andam', () => {
    expect(zoomAt(stage, img, 1, { x: 9, y: 9 }, 0.3, 0, 0).zoom).toBeNull()
    expect(stepZoom(1, 1)).toBe(1.5)
    expect(stepZoom(1, -1)).toBe(0.67)
    expect(fitScale(stage, img, 'left')).toBeLessThan(fitScale(stage, img))
  })
})
