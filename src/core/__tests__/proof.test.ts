import { describe, expect, it } from 'vitest'
import { PROOFS, proofById, satLimit } from '../proof'

describe('prova de impressão', () => {
  it('papel nunca é mais branco que a tela nem a tinta mais preta que zero', () => {
    for (const p of PROOFS) {
      expect(Math.max(...p.white)).toBeLessThanOrEqual(1)
      expect(p.black).toBeGreaterThan(0)
    }
  })
  it('alcança menos saturação nas luzes e sombras do que nos médios', () => {
    expect(satLimit(0.8, 0.5)).toBeGreaterThan(satLimit(0.8, 0.95))
    expect(satLimit(0.8, 0.5)).toBeGreaterThan(satLimit(0.8, 0.05))
  })
  it('id desconhecido cai no papel brilhante', () => {
    expect(proofById('x').id).toBe('brilhante')
  })
})
