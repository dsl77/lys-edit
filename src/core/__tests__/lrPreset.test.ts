// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { parseLrTemplate, parsePresetFile, parseXmpPreset, presetToXmp } from '../lrPreset'

const XMP_ATTR = `<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Adobe XMP Core 7.0">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about="" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
   crs:PresetType="Normal" crs:Version="15.4" crs:ProcessVersion="11.0"
   crs:Exposure2012="+0.65" crs:Contrast2012="-12" crs:Highlights2012="-40" crs:Shadows2012="+35"
   crs:Whites2012="+10" crs:Blacks2012="-8" crs:Vibrance="+15" crs:Saturation="-5"
   crs:Temperature="4200" crs:Tint="+12" crs:Sharpness="60" crs:Clarity2012="+10"
   crs:HueAdjustmentOrange="-6" crs:SaturationAdjustmentOrange="-10" crs:LuminanceAdjustmentOrange="+12"
   crs:SplitToningShadowHue="210" crs:SplitToningShadowSaturation="12" crs:SplitToningHighlightHue="45"
   crs:SplitToningHighlightSaturation="8" crs:SplitToningBalance="+20" crs:PostCropVignetteAmount="-15">
   <crs:Name><rdf:Alt><rdf:li xml:lang="x-default">Casamento Dourado</rdf:li></rdf:Alt></crs:Name>
   <crs:Group><rdf:Alt><rdf:li xml:lang="x-default">Casamentos</rdf:li></rdf:Alt></crs:Group>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>`

const XMP_ELEM = `<?xml version="1.0"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"><crs:Exposure2012>-0.30</crs:Exposure2012><crs:IncrementalTemperature>+18</crs:IncrementalTemperature></rdf:Description></rdf:RDF></x:xmpmeta>`

const LRT = `s = {
	id = "6F5E0B6A",
	internalName = "Filme Antigo",
	title = ZSTR "Filme Antigo",
	type = "Develop",
	value = {
		settings = {
			Contrast2012 = 25,
			Exposure2012 = 0.2,
			Saturation = -30,
			SplitToningHighlightHue = 50,
			SplitToningHighlightSaturation = 20,
		},
		uuid = "x",
	},
	version = 0,
}`

describe('presets do Lightroom', () => {
  it('lê .xmp com campos em atributos, nome e pasta', () => {
    const p = parseXmpPreset(XMP_ATTR, 'x.xmp')
    expect(p.name).toBe('Casamento Dourado')
    expect(p.folder).toBe('Casamentos')
    expect(p.adjustments.exposure).toBeCloseTo(0.65)
    expect(p.adjustments.contrast).toBe(-12)
    expect(p.adjustments.shadows).toBe(35)
    expect(p.adjustments.temperature).toBeLessThan(0)
    expect(p.adjustments.tint).toBe(8)
    expect(p.adjustments.sharpen).toBe(40)
    expect(p.adjustments.hslLum?.[1]).toBe(12)
    expect(p.adjustments.splitBalance).toBe(20)
    expect(p.adjustments.vignette).toBe(-15)
    expect(p.lr?.Clarity2012).toBe('+10')
  })
  it('lê .xmp com campos em elementos', () => {
    const p = parseXmpPreset(XMP_ELEM, 'Frio.xmp')
    expect(p.name).toBe('Frio')
    expect(p.adjustments).toEqual({ exposure: -0.3, temperature: 18 })
  })
  it('lê o formato antigo .lrtemplate', () => {
    const p = parseLrTemplate(LRT)
    expect(p.name).toBe('Filme Antigo')
    expect(p.adjustments).toMatchObject({ contrast: 25, exposure: 0.2, saturation: -30, splitHighlightHue: 50, splitHighlightSat: 20 })
  })
  it('exporta .xmp que volta igual e que o Lightroom entende', () => {
    const adj = { exposure: 0.5, contrast: 10, hslSat: [0, -10, 0, 0, 0, 5, 0, 0], skinSmooth: 30 }
    const xmp = presetToXmp({ id: '1', name: 'Pele & Luz', folder: 'Retrato', adjustments: adj })
    const back = parsePresetFile('a.xmp', xmp)
    expect(back.name).toBe('Pele & Luz')
    expect(back.folder).toBe('Retrato')
    expect(back.adjustments).toEqual(adj)
    expect(xmp).toContain('crs:Exposure2012="+0.50"')
    expect(xmp).toContain('crs:SaturationAdjustmentOrange="-10"')
  })
  it('recusa arquivo que não é preset', () => {
    expect(() => parsePresetFile('a.txt', 'oi')).toThrow()
  })
})
