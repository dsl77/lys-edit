import { defaultAdjustments } from './adjustments'
import type { Adjustments, Preset } from './types'

/**
 * Presets do Lightroom / Camera Raw (.xmp e o formato antigo .lrtemplate) e exportação
 * em .xmp compatível. Sem dependências: lê os campos "crs:" e converte para os ajustes do NORVA Pro.
 * Os valores originais ficam guardados no preset (lr) para quando novos ajustes entrarem no sistema.
 */

const BANDS_LR = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta']

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const num = (v: string | undefined) => {
  if (v === undefined) return undefined
  const n = Number(String(v).replace(/^\+/, ''))
  return Number.isFinite(n) ? n : undefined
}

/** Converte os campos do Lightroom (nome → valor em texto) para ajustes do NORVA Pro. */
export function settingsToAdjustments(s: Record<string, string>): { adjustments: Partial<Adjustments>; used: string[] } {
  const out: Partial<Adjustments> = {}
  const used: string[] = []
  const take = (key: string) => {
    const v = num(s[key])
    if (v !== undefined) used.push(key)
    return v
  }
  const direct: [keyof Adjustments, string[], number, number][] = [
    ['exposure', ['Exposure2012', 'Exposure'], -5, 5],
    ['contrast', ['Contrast2012', 'Contrast'], -100, 100],
    ['highlights', ['Highlights2012', 'HighlightRecovery'], -100, 100],
    ['shadows', ['Shadows2012', 'FillLight'], -100, 100],
    ['whites', ['Whites2012'], -100, 100],
    ['blacks', ['Blacks2012'], -100, 100],
    ['vibrance', ['Vibrance'], -100, 100],
    ['saturation', ['Saturation'], -100, 100],
    ['vignette', ['PostCropVignetteAmount'], -100, 100],
    ['clarity', ['Clarity2012', 'Clarity'], -100, 100],
    ['texture', ['Texture'], -100, 100],
    ['dehaze', ['Dehaze'], -100, 100],
    ['noiseLuma', ['LuminanceSmoothing'], 0, 100],
    ['noiseColor', ['ColorNoiseReduction'], 0, 100],
    ['gradeMidHue', ['ColorGradeMidtoneHue'], 0, 360],
    ['gradeMidSat', ['ColorGradeMidtoneSat'], 0, 100],
    ['gradeGlobalHue', ['ColorGradeGlobalHue'], 0, 360],
    ['gradeGlobalSat', ['ColorGradeGlobalSat'], 0, 100],
    ['gradeBlend', ['ColorGradeBlending'], 0, 100],
    ['calShadowTint', ['ShadowTint'], -100, 100],
    ['calRedHue', ['RedHue'], -100, 100],
    ['calRedSat', ['RedSaturation'], -100, 100],
    ['calGreenHue', ['GreenHue'], -100, 100],
    ['calGreenSat', ['GreenSaturation'], -100, 100],
    ['calBlueHue', ['BlueHue'], -100, 100],
    ['calBlueSat', ['BlueSaturation'], -100, 100],
    ['lensDistortion', ['LensManualDistortionAmount'], -100, 100],
    ['lensVignette', ['VignetteAmount'], -100, 100],
  ]
  for (const [field, keys, lo, hi] of direct) {
    for (const k of keys) {
      const v = take(k)
      if (v !== undefined) {
        ;(out as Record<string, unknown>)[field] = clamp(v, lo, hi)
        break
      }
    }
  }
  // Nitidez: Lightroom vai até 150.
  const sharp = take('Sharpness')
  if (sharp !== undefined) out.sharpen = Math.round(clamp(sharp / 1.5, 0, 100))
  // Balanço de branco: relativo (JPEG) ou em Kelvin (RAW), convertido para a escala -100..100.
  const it = take('IncrementalTemperature')
  const k = take('Temperature')
  if (it !== undefined) out.temperature = clamp(it, -100, 100)
  else if (k !== undefined && k > 1000) out.temperature = Math.round(clamp((Math.log2(k / 5500) * 100) / 1.2, -100, 100))
  const itint = take('IncrementalTint')
  const tint = itint ?? take('Tint')
  if (tint !== undefined) out.tint = Math.round(clamp((tint * 100) / 150, -100, 100))
  // HSL nas oito faixas.
  for (const [field, prefix] of [
    ['hslHue', 'HueAdjustment'],
    ['hslSat', 'SaturationAdjustment'],
    ['hslLum', 'LuminanceAdjustment'],
  ] as const) {
    const vals = BANDS_LR.map((b) => take(prefix + b))
    if (vals.some((v) => v !== undefined)) out[field] = vals.map((v) => clamp(v ?? 0, -100, 100))
  }
  // Separação de tons (ou Gradação de cor, quando não houver a antiga).
  const sh = take('SplitToningShadowHue') ?? take('ColorGradeShadowHue')
  const ss = take('SplitToningShadowSaturation') ?? take('ColorGradeShadowSat')
  const hh = take('SplitToningHighlightHue') ?? take('ColorGradeHighlightHue')
  const hs = take('SplitToningHighlightSaturation') ?? take('ColorGradeHighlightSat')
  const bal = take('SplitToningBalance')
  if (sh !== undefined) out.splitShadowHue = clamp(sh, 0, 360)
  if (ss !== undefined) out.splitShadowSat = clamp(ss, 0, 100)
  if (hh !== undefined) out.splitHighlightHue = clamp(hh, 0, 360)
  if (hs !== undefined) out.splitHighlightSat = clamp(hs, 0, 100)
  if (bal !== undefined) out.splitBalance = clamp(bal, -100, 100)
  // Curvas de tom (pontos "x, y" de 0 a 255), geral e por canal.
  for (const [field, key] of [
    ['curve', 'ToneCurvePV2012'],
    ['curveR', 'ToneCurvePV2012Red'],
    ['curveG', 'ToneCurvePV2012Green'],
    ['curveB', 'ToneCurvePV2012Blue'],
  ] as const) {
    const pts = parseCurve(s[key])
    if (pts) {
      used.push(key)
      if (!(pts.length === 4 && pts[0] === 0 && pts[1] === 0 && pts[2] === 255 && pts[3] === 255)) out[field] = pts
    }
  }
  return { adjustments: out, used }
}

/** "0, 0; 64, 56; 255, 255" (ou só números) → [0, 0, 64, 56, 255, 255]. */
export function parseCurve(v: string | undefined): number[] | undefined {
  if (!v) return undefined
  const n = (v.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number)
  if (n.length < 4 || n.length % 2) return undefined
  return n.map((x) => clamp(Math.round(x), 0, 255))
}

/** Lê um .xmp do Lightroom/Camera Raw. Devolve um preset (sem id) ou erro com o motivo. */
export function parseXmpPreset(text: string, fileName = 'Preset'): Omit<Preset, 'id'> {
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw new Error('arquivo XMP inválido')
  const s: Record<string, string> = {}
  const CRS = 'http://ns.adobe.com/camera-raw-settings/1.0/'
  let name: string | undefined
  let group: string | undefined
  const local = (n: string) => n.split(':').pop() ?? n
  for (const el of Array.from(doc.getElementsByTagName('*'))) {
    const isCrs = el.namespaceURI === CRS || el.tagName.startsWith('crs:')
    const tag = local(el.tagName)
    // Campos como atributos: <rdf:Description crs:Exposure2012="+0.50">
    for (const at of Array.from(el.attributes)) {
      if (at.namespaceURI === CRS || at.name.startsWith('crs:')) s[local(at.name)] = at.value
    }
    // Campos como elementos: <crs:Exposure2012>+0.50</crs:Exposure2012>
    if (isCrs && el.children.length === 0 && el.textContent?.trim()) {
      s[tag] = el.textContent.trim()
    }
    // Listas (curvas): <crs:ToneCurvePV2012><rdf:Seq><rdf:li>0, 0</rdf:li>...
    if (isCrs && tag.startsWith('ToneCurve') && el.children.length) {
      const items = Array.from(el.getElementsByTagName('*')).filter((c) => local(c.tagName) === 'li')
      s[tag] = items.map((c) => (c.textContent ?? '').trim()).join('; ')
    }
    if (isCrs && (tag === 'Name' || tag === 'Group')) {
      const li = el.getElementsByTagName('rdf:li')[0] ?? el.getElementsByTagNameNS('http://www.w3.org/1999/02/22-rdf-syntax-ns#', 'li')[0]
      const v = (li?.textContent ?? el.textContent ?? '').trim()
      if (tag === 'Name') name = v || name
      else group = v || group
    }
  }
  const { adjustments, used } = settingsToAdjustments(s)
  if (!used.length && !Object.keys(s).length) throw new Error('nenhum ajuste do Lightroom encontrado')
  return {
    name: name || fileName.replace(/\.[^.]+$/, ''),
    folder: group || undefined,
    adjustments,
    lr: s,
    source: 'lightroom',
  }
}

/** Lê o formato antigo do Lightroom (.lrtemplate, uma tabela Lua). */
export function parseLrTemplate(text: string, fileName = 'Preset'): Omit<Preset, 'id'> {
  const title = text.match(/title\s*=\s*(?:ZSTR\s*)?"((?:[^"\\]|\\.)*)"/)?.[1]
  const at = text.search(/settings\s*=\s*\{/)
  if (at < 0) throw new Error('arquivo .lrtemplate sem ajustes')
  const body = text.slice(at)
  const s: Record<string, string> = {}
  for (const m of body.matchAll(/(ToneCurvePV2012(?:Red|Green|Blue)?)\s*=\s*\{([^}]*)\}/g)) s[m[1]] = m[2]
  for (const m of body.matchAll(/([A-Za-z][A-Za-z0-9]*)\s*=\s*(-?\d+(?:\.\d+)?|true|false|"(?:[^"\\]|\\.)*")/g)) {
    if (!(m[1] in s)) s[m[1]] = m[2].replace(/^"|"$/g, '')
  }
  const { adjustments, used } = settingsToAdjustments(s)
  if (!used.length) throw new Error('nenhum ajuste reconhecido no .lrtemplate')
  return { name: title || fileName.replace(/\.[^.]+$/, ''), adjustments, lr: s, source: 'lightroom' }
}

/**
 * Ajustes de revelação guardados no catálogo do Lightroom (a mesma tabela Lua do .lrtemplate,
 * só que direto: "s = { Exposure2012 = 0.5, ... }"). Inclui o corte, quando houver.
 */
export function developToAdjustments(text: string): Partial<Adjustments> {
  const s: Record<string, string> = {}
  for (const m of text.matchAll(/(ToneCurvePV2012(?:Red|Green|Blue)?)\s*=\s*\{([^}]*)\}/g)) s[m[1]] = m[2]
  for (const m of text.matchAll(/([A-Za-z][A-Za-z0-9]*)\s*=\s*(-?\d+(?:\.\d+)?(?:e-?\d+)?|true|false|"(?:[^"\\]|\\.)*")/g)) {
    if (!(m[1] in s)) s[m[1]] = m[2].replace(/^"|"$/g, '')
  }
  const out = settingsToAdjustments(s).adjustments
  const n = (k: string) => (s[k] !== undefined ? Number(s[k]) : undefined)
  const l = n('CropLeft')
  const t = n('CropTop')
  const r = n('CropRight')
  const b = n('CropBottom')
  if (s.HasCrop === 'true' && l !== undefined && t !== undefined && r !== undefined && b !== undefined && r > l && b > t) {
    out.cropX = clamp(l, 0, 1)
    out.cropY = clamp(t, 0, 1)
    out.cropW = clamp(r - l, 0.02, 1)
    out.cropH = clamp(b - t, 0.02, 1)
    out.cropAspect = 'livre'
    const ang = n('CropAngle')
    if (ang) out.angle = clamp(ang, -45, 45)
  }
  return out
}

/** Escolhe o leitor pela extensão. Aceita também o .xmp exportado pelo próprio NORVA Pro. */
export function parsePresetFile(name: string, text: string): Omit<Preset, 'id'> {
  const ext = name.split('.').pop()?.toLowerCase()
  if (ext === 'lrtemplate') return parseLrTemplate(text, name)
  if (ext === 'xmp' || text.includes('camera-raw-settings')) {
    const p = parseXmpPreset(text, name)
    // Ajustes do NORVA Pro guardados junto (exportados daqui): voltam exatamente iguais.
    const own = text.match(/norva:Ajustes="([^"]*)"/)?.[1]
    if (own) {
      try {
        p.adjustments = JSON.parse(decodeURIComponent(own))
        p.source = 'norva'
      } catch {
        /* fica com a conversão do Lightroom */
      }
    }
    return p
  }
  throw new Error('formato não reconhecido (use .xmp ou .lrtemplate)')
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
const sign = (v: number, d = 0) => (v > 0 ? '+' : '') + v.toFixed(d)

/** Exporta em .xmp que o Lightroom e o Camera Raw abrem; os ajustes completos do NORVA Pro vão junto. */
export function presetToXmp(p: Preset): string {
  const a = { ...defaultAdjustments(), ...p.adjustments }
  const set = p.adjustments
  const crs: [string, string][] = []
  const put = (k: keyof Adjustments, lr: string, f: (v: number) => string) => {
    if (set[k] !== undefined) crs.push([lr, f(a[k] as number)])
  }
  put('exposure', 'Exposure2012', (v) => sign(v, 2))
  put('contrast', 'Contrast2012', (v) => sign(Math.round(v)))
  put('highlights', 'Highlights2012', (v) => sign(Math.round(v)))
  put('shadows', 'Shadows2012', (v) => sign(Math.round(v)))
  put('whites', 'Whites2012', (v) => sign(Math.round(v)))
  put('blacks', 'Blacks2012', (v) => sign(Math.round(v)))
  put('vibrance', 'Vibrance', (v) => sign(Math.round(v)))
  put('saturation', 'Saturation', (v) => sign(Math.round(v)))
  put('temperature', 'IncrementalTemperature', (v) => sign(Math.round(v)))
  put('tint', 'IncrementalTint', (v) => sign(Math.round((v * 150) / 100)))
  put('sharpen', 'Sharpness', (v) => String(Math.round(v * 1.5)))
  put('vignette', 'PostCropVignetteAmount', (v) => sign(Math.round(v)))
  for (const [field, prefix] of [
    ['hslHue', 'HueAdjustment'],
    ['hslSat', 'SaturationAdjustment'],
    ['hslLum', 'LuminanceAdjustment'],
  ] as const) {
    if (set[field]) BANDS_LR.forEach((b, i) => crs.push([prefix + b, sign(Math.round(a[field][i]))]))
  }
  put('splitShadowHue', 'SplitToningShadowHue', (v) => String(Math.round(v)))
  put('splitShadowSat', 'SplitToningShadowSaturation', (v) => String(Math.round(v)))
  put('splitHighlightHue', 'SplitToningHighlightHue', (v) => String(Math.round(v)))
  put('splitHighlightSat', 'SplitToningHighlightSaturation', (v) => String(Math.round(v)))
  put('splitBalance', 'SplitToningBalance', (v) => sign(Math.round(v)))
  put('clarity', 'Clarity2012', (v) => sign(Math.round(v)))
  put('texture', 'Texture', (v) => sign(Math.round(v)))
  put('dehaze', 'Dehaze', (v) => sign(Math.round(v)))
  put('noiseLuma', 'LuminanceSmoothing', (v) => String(Math.round(v)))
  put('noiseColor', 'ColorNoiseReduction', (v) => String(Math.round(v)))
  put('gradeMidHue', 'ColorGradeMidtoneHue', (v) => String(Math.round(v)))
  put('gradeMidSat', 'ColorGradeMidtoneSat', (v) => String(Math.round(v)))
  put('gradeGlobalHue', 'ColorGradeGlobalHue', (v) => String(Math.round(v)))
  put('gradeGlobalSat', 'ColorGradeGlobalSat', (v) => String(Math.round(v)))
  put('gradeBlend', 'ColorGradeBlending', (v) => String(Math.round(v)))
  put('calShadowTint', 'ShadowTint', (v) => sign(Math.round(v)))
  put('calRedHue', 'RedHue', (v) => sign(Math.round(v)))
  put('calRedSat', 'RedSaturation', (v) => sign(Math.round(v)))
  put('calGreenHue', 'GreenHue', (v) => sign(Math.round(v)))
  put('calGreenSat', 'GreenSaturation', (v) => sign(Math.round(v)))
  put('calBlueHue', 'BlueHue', (v) => sign(Math.round(v)))
  put('calBlueSat', 'BlueSaturation', (v) => sign(Math.round(v)))
  put('lensDistortion', 'LensManualDistortionAmount', (v) => sign(Math.round(v)))
  put('lensVignette', 'VignetteAmount', (v) => sign(Math.round(v)))
  const attrs = crs.map(([k, v]) => `\n    crs:${k}="${v}"`).join('')
  // Curvas vão como listas (rdf:Seq), do jeito que o Lightroom grava.
  const curves = (
    [
      ['curve', 'ToneCurvePV2012'],
      ['curveR', 'ToneCurvePV2012Red'],
      ['curveG', 'ToneCurvePV2012Green'],
      ['curveB', 'ToneCurvePV2012Blue'],
    ] as const
  )
    .filter(([f]) => set[f])
    .map(([f, lr]) => {
      const pts = a[f]
      const li: string[] = []
      for (let i = 0; i + 1 < pts.length; i += 2) li.push(`     <rdf:li>${Math.round(pts[i])}, ${Math.round(pts[i + 1])}</rdf:li>`)
      return `   <crs:${lr}>\n    <rdf:Seq>\n${li.join('\n')}\n    </rdf:Seq>\n   </crs:${lr}>\n`
    })
    .join('')
  const own = encodeURIComponent(JSON.stringify(p.adjustments))
  return `<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="NORVA Pro">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
    xmlns:norva="https://norva.pro/ns/1.0/"
    crs:PresetType="Normal"
    crs:Cluster=""
    crs:Version="15.0"
    crs:ProcessVersion="11.0"
    crs:HasSettings="True"${attrs}
    norva:Ajustes="${esc(own)}">
   <crs:Name>
    <rdf:Alt>
     <rdf:li xml:lang="x-default">${esc(p.name)}</rdf:li>
    </rdf:Alt>
   </crs:Name>
   <crs:Group>
    <rdf:Alt>
     <rdf:li xml:lang="x-default">${esc(p.folder ?? 'NORVA Pro')}</rdf:li>
    </rdf:Alt>
   </crs:Group>
${curves}  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
`
}
