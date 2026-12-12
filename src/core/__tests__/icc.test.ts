/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { buildProofLut, deltaE, labToSrgb, parseIcc, srgbToLab } from '../icc'

// Perfil CMYK sintético (lut16, Lab) gerado para teste. Os valores de referência vêm do
// LittleCMS (prova em colorimétrico relativo), para conferir a leitura com o motor de referência.
const buf = readFileSync(new URL('./fixtures/teste-cmyk.icc', import.meta.url))
const data = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
const ref: [number[], number[]][] = [
  [[255, 0, 0], [209, 38, 31]],
  [[0, 0, 255], [53, 35, 211]],
  [[128, 128, 128], [128, 128, 128]],
  [[200, 150, 120], [199, 151, 121]],
  [[250, 220, 40], [230, 219, 57]],
]

describe('perfis ICC', () => {
  const p = parseIcc(data)
  it('lê o cabeçalho e o nome', () => {
    expect(p.name).toBe('Teste CMYK')
    expect(p.colorSpace).toBe('CMYK')
    expect(p.channels).toBe(4)
    expect(p.pcs).toBe('Lab')
  })
  it('a prova bate com o LittleCMS (até 1,5 ΔE)', () => {
    const to = p.toLab(1)
    const from = p.fromLab(1)
    for (const [inp, out] of ref) {
      const mine = to(from(srgbToLab(inp.map((x) => x / 255))))
      expect(deltaE(mine, srgbToLab(out.map((x) => x / 255)))).toBeLessThan(1.5)
    }
  })
  it('a tabela 3D marca o vermelho puro como fora do papel e o cinza não', () => {
    const n = 9
    const lut = buildProofLut(p, { intent: 1, paper: false }, n)
    const at = (r: number, g: number, b: number) => ((b * n + g) * n + r) * 4
    expect(lut[at(8, 0, 0) + 3]).toBe(255)
    expect(lut[at(4, 4, 4) + 3]).toBe(0)
  })
  it('converte sRGB ↔ Lab sem perder cor', () => {
    const c = [0.2, 0.5, 0.8]
    labToSrgb(srgbToLab(c)).forEach((v, i) => expect(v).toBeCloseTo(c[i], 3))
  })
  it('recusa arquivos que não são perfis', () => {
    expect(() => parseIcc(new ArrayBuffer(200))).toThrow()
  })
})
