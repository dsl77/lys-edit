import { describe, expect, it } from 'vitest'
import { buildWarp } from '../liquify'

describe('editor de corpo (liquidificar)', () => {
  it('sem pinceladas não cria campo', () => {
    expect(buildWarp([], 800, 600)).toBeUndefined()
  })
  it('empurrar para a direita faz o ponto ler de trás (deslocamento negativo em x)', () => {
    const f = buildWarp([{ mode: 'empurrar', pts: [0.4, 0.5, 0.5, 0.5], size: 0.3, strength: 100 }], 800, 600)!
    const at = (x: number, y: number) => f.data[(Math.round(y * (f.height - 1)) * f.width + Math.round(x * (f.width - 1))) * 2]
    expect(at(0.5, 0.5)).toBeLessThan(-0.03)
    expect(at(0.95, 0.05)).toBe(0)
  })
  it('afinar lê de fora (o conteúdo encolhe para o centro) e restaurar desfaz', () => {
    const pinch = { mode: 'afinar' as const, pts: [0.5, 0.5, 0.5, 0.5], size: 0.4, strength: 100 }
    const f = buildWarp([pinch], 600, 600)!
    const i = (Math.round(0.5 * (f.height - 1)) * f.width + Math.round(0.6 * (f.width - 1))) * 2
    expect(f.data[i]).toBeGreaterThan(0)
    const g = buildWarp([pinch, { mode: 'restaurar', pts: [0.5, 0.5, 0.5, 0.5], size: 0.6, strength: 100 }], 600, 600)!
    expect(Math.abs(g.data[i])).toBeLessThan(Math.abs(f.data[i]))
  })
})
