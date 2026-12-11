import { describe, expect, it } from 'vitest'
import { defaultAdjustments } from '../adjustments'
import { applyStyle, circularMean, harmonize, isUserEdited, learnStyle, median, describeStyle, AUTO_LABEL } from '../style'
import type { Adjustments, AssetMeta } from '../types'

const adj = (o: Partial<Adjustments>): Adjustments => ({ ...defaultAdjustments(), ...o })

describe('estilo aprendido', () => {
  it('mediana e média circular', () => {
    expect(median([3, 1, 2])).toBe(2)
    expect(median([1, 2, 3, 100])).toBe(2.5)
    expect(circularMean([350, 10])).toBe(0)
  })

  it('aprende a diferença entre a edição e o automático, ignorando uma foto fora da curva', () => {
    const samples: { auto: Partial<Adjustments>; user: Adjustments; hasFaces: boolean }[] = [0, 1, 2, 3, 4].map((i) => ({
      auto: { exposure: i * 0.2, temperature: -i, vibrance: 10 },
      user: adj({ exposure: i * 0.2 + 0.3, temperature: -i + 12, contrast: 15, vibrance: 20, hslSat: [0, -20, 0, 0, 0, 0, 0, 0], skinSmooth: i === 4 ? 0 : 40 }),
      hasFaces: i < 4,
    }))
    samples.push({ auto: { exposure: 0 }, user: adj({ exposure: 3, contrast: 90 }), hasFaces: false })
    const s = learnStyle('Teste', samples)
    expect(s.delta.exposure).toBe(0.3)
    expect(s.delta.temperature).toBe(12)
    expect(s.delta.contrast).toBe(15)
    expect(s.delta.vibrance).toBe(10)
    expect(s.hsl.sat[1]).toBe(-20)
    expect(s.portrait.skinSmooth).toBe(40)
    expect(s.samples).toBe(6)
    expect(describeStyle(s).join()).toContain('mais quente')
  })

  it('aplica correção da foto + estilo, com intensidade e retoque só em rostos', () => {
    const s = learnStyle('X', [{ auto: { exposure: 0 }, user: adj({ exposure: 0.5, contrast: 20, skinSmooth: 30 }), hasFaces: true }])
    const auto = { exposure: 1, temperature: 5 }
    const full = applyStyle(defaultAdjustments(), auto, s, { strength: 100, hasFaces: true, retouch: true })
    expect(full.exposure).toBe(1.5)
    expect(full.temperature).toBe(5)
    expect(full.contrast).toBe(20)
    expect(full.skinSmooth).toBe(30)
    const half = applyStyle(defaultAdjustments(), auto, s, { strength: 50, hasFaces: false, retouch: true })
    expect(half.exposure).toBe(1.25)
    expect(half.contrast).toBe(10)
    expect(half.skinSmooth).toBe(0)
    const none = applyStyle(adj({ contrast: 40 }), { exposure: 9 }, undefined, { strength: 100, hasFaces: false, retouch: true })
    expect(none.exposure).toBe(5)
    expect(none.contrast).toBe(0)
  })

  it('mesma sequência recebe a mesma luz', () => {
    const m = harmonize([
      { id: 'a', groupId: 'g', auto: { exposure: 0.2, temperature: 4, vibrance: 10 } },
      { id: 'b', groupId: 'g', auto: { exposure: 0.4, temperature: 6, vibrance: 10 } },
      { id: 'c', groupId: 'g', auto: { exposure: 0.3, temperature: 5, vibrance: 10 } },
      { id: 'd', auto: { exposure: 1 } },
    ])
    expect(m.get('a')!.exposure).toBe(0.3)
    expect(m.get('b')!.temperature).toBe(5)
    expect(m.get('d')!.exposure).toBe(1)
  })

  it('só conta como editada a foto que você mesmo ajustou', () => {
    const base = defaultAdjustments()
    const a = { history: [{ label: 'Importada', adjustments: base, at: 0 }], historyIndex: 0, adjustments: base } as unknown as AssetMeta
    expect(isUserEdited(a)).toBe(false)
    const e = { ...a, history: [...a.history, { label: 'Exposição', adjustments: adj({ exposure: 1 }), at: 1 }], historyIndex: 1, adjustments: adj({ exposure: 1 }) }
    expect(isUserEdited(e)).toBe(true)
    const auto = { ...a, history: [...a.history, { label: `${AUTO_LABEL}: X`, adjustments: adj({ exposure: 1 }), at: 1 }], historyIndex: 1, adjustments: adj({ exposure: 1 }) }
    expect(isUserEdited(auto)).toBe(false)
  })
})
