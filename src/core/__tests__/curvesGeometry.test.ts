// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { buildToneLut, curveFn, hasTone, isIdentityCurve, toHalf } from '../curves'
import { constrainCrop, fitsInside, maxCrop, outputSize, aspectOf } from '../geometry'
import { defaultAdjustments } from '../adjustments'
import { parseXmpPreset, presetToXmp, parseLrTemplate } from '../lrPreset'

describe('curvas', () => {
  it('reta é identidade e a curva passa pelos pontos sem sair de 0..255', () => {
    expect(isIdentityCurve([0, 0, 255, 255])).toBe(true)
    const f = curveFn([0, 0, 64, 40, 192, 220, 255, 255])
    expect(f(64)).toBeCloseTo(40, 5)
    expect(f(192)).toBeCloseTo(220, 5)
    let prev = -1
    for (let x = 0; x <= 255; x++) {
      const y = f(x)
      expect(y).toBeGreaterThanOrEqual(prev - 1e-9)
      prev = y
    }
  })
  it('níveis entram na tabela e o padrão não liga nada', () => {
    expect(hasTone(defaultAdjustments())).toBe(false)
    const lut = buildToneLut({ ...defaultAdjustments(), levelsInBlack: 51 }, 256)
    expect(lut[0]).toBe(0)
    expect(lut[51 * 4]).toBeCloseTo(0, 3)
    expect(lut[255 * 4]).toBeCloseTo(1, 3)
    expect(toHalf(1)).toBe(0x3c00)
    expect(toHalf(0.5)).toBe(0x3800)
  })
})

describe('corte', () => {
  it('endireitar encolhe o corte até não sobrar canto vazio', () => {
    const r = maxCrop(10, 3000, 2000)
    expect(fitsInside(r, 10, 3000, 2000)).toBe(true)
    expect(r.w).toBeLessThan(1)
    expect((r.w * 3000) / (r.h * 2000)).toBeCloseTo(1.5, 2)
    const c = constrainCrop({ x: 0, y: 0, w: 1, h: 1 }, 5, 3000, 2000)
    expect(fitsInside(c, 5, 3000, 2000)).toBe(true)
  })
  it('tamanho final segue o corte e os quartos de volta', () => {
    expect(outputSize(3000, 2000, { cropW: 0.5, cropH: 1, rot90: 1 })).toEqual({ w: 1000, h: 3000 })
    expect(aspectOf('4:5', 3000, 2000)).toBeCloseTo(1.25)
    expect(aspectOf('4:5', 2000, 3000)).toBeCloseTo(0.8)
  })
})

describe('presets com os ajustes novos', () => {
  it('lê curva em lista, clareza e calibração do .xmp', () => {
    const xmp = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" crs:Clarity2012="+25" crs:Dehaze="10" crs:BlueSaturation="+30" crs:ColorGradeMidtoneSat="12">
<crs:ToneCurvePV2012><rdf:Seq><rdf:li>0, 20</rdf:li><rdf:li>128, 140</rdf:li><rdf:li>255, 250</rdf:li></rdf:Seq></crs:ToneCurvePV2012>
</rdf:Description></rdf:RDF></x:xmpmeta>`
    const p = parseXmpPreset(xmp, 'Teste.xmp')
    expect(p.adjustments.clarity).toBe(25)
    expect(p.adjustments.dehaze).toBe(10)
    expect(p.adjustments.calBlueSat).toBe(30)
    expect(p.adjustments.gradeMidSat).toBe(12)
    expect(p.adjustments.curve).toEqual([0, 20, 128, 140, 255, 250])
    const out = presetToXmp({ id: 'x', name: 'Ida e volta', adjustments: p.adjustments })
    const back = parseXmpPreset(out.replace(/norva:Ajustes="[^"]*"/, ''), 'x.xmp')
    expect(back.adjustments.curve).toEqual([0, 20, 128, 140, 255, 250])
    expect(back.adjustments.clarity).toBe(25)
  })
  it('lê curva do .lrtemplate', () => {
    const t = `s = { title = "Fosco", value = { settings = { Contrast2012 = 10, ToneCurvePV2012 = { 0, 30, 255, 240, }, }, }, }`
    expect(parseLrTemplate(t).adjustments.curve).toEqual([0, 30, 255, 240])
  })
})

import { developToAdjustments } from '../lrPreset'
describe('catálogo do Lightroom', () => {
  it('revelação com corte e curva', () => {
    const a = developToAdjustments('s = { Exposure2012 = 0.5, HasCrop = true, CropLeft = 0.1, CropTop = 0.2, CropRight = 0.9, CropBottom = 0.8, CropAngle = 2.5, ToneCurvePV2012 = { 0, 20, 255, 255, }, }')
    expect(a.exposure).toBe(0.5)
    expect(a.cropX).toBeCloseTo(0.1)
    expect(a.cropW).toBeCloseTo(0.8)
    expect(a.cropH).toBeCloseTo(0.6)
    expect(a.angle).toBe(2.5)
    expect(a.curve).toEqual([0, 20, 255, 255])
  })
})
