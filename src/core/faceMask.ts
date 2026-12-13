import type { FaceInfo } from './faceTypes'
import type { MaskEdit, MaskTarget } from './types'

export const MASK_TARGETS: { target: MaskTarget; label: string }[] = [
  { target: 'pele', label: 'Pele' },
  { target: 'olhos', label: 'Olhos' },
  { target: 'dentes', label: 'Dentes' },
  { target: 'pessoa', label: 'Pessoa (fundo)' },
]

const editsFor = (edits: MaskEdit[] | undefined, target: MaskTarget) => (edits ?? []).filter((e) => e.target === target).flatMap((e) => e.strokes)
export const hasFaceEdits = (edits?: MaskEdit[]) => (edits ?? []).some((e) => e.target !== 'pessoa' && e.strokes.length)
export const hasPersonEdits = (edits?: MaskEdit[]) => (edits ?? []).some((e) => e.target === 'pessoa' && e.strokes.length)

/**
 * Pinceladas manuais em ordem: somar pinta branco, tirar pinta preto. Devolve, por pixel,
 * quanto o pincel cobre (a) e para onde puxa (v: 1 soma, 0 tira), com borda suave.
 */
function editLayer(strokes: import('./types').Stroke[], w: number, h: number) {
  if (!strokes.length) return undefined
  const sharp = new OffscreenCanvas(w, h)
  const s = sharp.getContext('2d')!
  s.lineCap = 'round'
  s.lineJoin = 'round'
  let maxSize = 0
  for (const st of strokes) {
    s.strokeStyle = st.erase ? '#000' : '#fff'
    s.lineWidth = Math.max(1, st.size * w)
    maxSize = Math.max(maxSize, st.size * w)
    s.beginPath()
    for (let i = 0; i < st.pts.length; i += 2) {
      if (i === 0) s.moveTo(st.pts[i] * w, st.pts[i + 1] * h)
      else s.lineTo(st.pts[i] * w, st.pts[i + 1] * h)
    }
    if (st.pts.length === 2) s.lineTo(st.pts[0] * w + 0.01, st.pts[1] * h)
    s.stroke()
  }
  const c = new OffscreenCanvas(w, h)
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  const blur = maxSize * 0.12
  if (blur > 0.5) ctx.filter = `blur(${blur.toFixed(1)}px)`
  ctx.drawImage(sharp, 0, 0)
  return ctx.getImageData(0, 0, w, h).data
}

/** Aplica as pinceladas manuais num canal da máscara (0..255). protect: canal que some onde a pele é somada e cresce onde é tirada. */
function applyEdit(data: Uint8Array, ch: number, layer: Uint8ClampedArray | undefined, protect?: number) {
  if (!layer) return
  for (let i = 0; i < data.length; i += 4) {
    const a = layer[i + 3] / 255
    if (a <= 0) continue
    const v = layer[i] / 255
    data[i + ch] = Math.round(data[i + ch] * (1 - a) + 255 * v * a)
    if (protect !== undefined) data[i + protect] = Math.round(data[i + protect] * (1 - a) + 255 * (1 - v) * a)
  }
}

/**
 * Máscaras de retoque desenhadas a partir dos contornos do rosto, em RGBA de 8 bits:
 * R = pele do rosto, G = olhos, B = boca por dentro (dentes),
 * A = detalhes que o retoque de pele não deve tocar (olhos, sobrancelhas, lábios).
 */
export interface FaceMask {
  data: Uint8Array
  width: number
  height: number
}

const MASK_SIDE = 1024

export function buildFaceMask(faces: FaceInfo[] | undefined, imgW: number, imgH: number, edits?: MaskEdit[]): FaceMask | undefined {
  if (!imgW || !imgH || (!faces?.length && !hasFaceEdits(edits))) return undefined
  const s = Math.min(1, MASK_SIDE / Math.max(imgW, imgH))
  const w = Math.max(1, Math.round(imgW * s))
  const h = Math.max(1, Math.round(imgH * s))
  const finish = (data: Uint8Array) => {
    applyEdit(data, 0, editLayer(editsFor(edits, 'pele'), w, h), 3)
    applyEdit(data, 1, editLayer(editsFor(edits, 'olhos'), w, h))
    applyEdit(data, 2, editLayer(editsFor(edits, 'dentes'), w, h))
    return { data, width: w, height: h }
  }
  if (!faces?.length) return finish(new Uint8Array(w * h * 4))

  const layer = (draw: (ctx: OffscreenCanvasRenderingContext2D, face: FaceInfo, size: number) => void, featherFrac: number) => {
    const sharp = new OffscreenCanvas(w, h)
    const ctx = sharp.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.strokeStyle = '#fff'
    ctx.lineJoin = 'round'
    for (const f of faces) draw(ctx, f, Math.max(f.box[2] * w, f.box[3] * h))
    // Bordas suaves, proporcionais ao tamanho de cada rosto (aqui, do maior).
    const biggest = Math.max(...faces.map((f) => Math.max(f.box[2] * w, f.box[3] * h)))
    const out = new OffscreenCanvas(w, h)
    const octx = out.getContext('2d', { willReadFrequently: true })!
    octx.filter = `blur(${Math.max(0.5, biggest * featherFrac).toFixed(1)}px)`
    octx.drawImage(sharp, 0, 0)
    return octx.getImageData(0, 0, w, h).data
  }

  const path = (ctx: OffscreenCanvasRenderingContext2D, pts: number[]) => {
    ctx.beginPath()
    for (let i = 0; i < pts.length; i += 2) {
      const x = pts[i] * w
      const y = pts[i + 1] * h
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.closePath()
  }
  const fill = (ctx: OffscreenCanvasRenderingContext2D, pts: number[], grow = 0) => {
    path(ctx, pts)
    ctx.fill()
    if (grow > 0) {
      ctx.lineWidth = grow
      ctx.stroke()
    }
  }

  // Pele: o oval do rosto, um pouco recolhido para não vazar no cabelo e no fundo.
  const skin = layer((ctx, f, size) => {
    fill(ctx, f.poly.oval)
    ctx.globalCompositeOperation = 'destination-out'
    ctx.lineWidth = size * 0.04
    path(ctx, f.poly.oval)
    ctx.stroke()
    ctx.globalCompositeOperation = 'source-over'
  }, 0.03)
  const eyes = layer((ctx, f, size) => {
    fill(ctx, f.poly.eyeL, size * 0.03)
    fill(ctx, f.poly.eyeR, size * 0.03)
  }, 0.012)
  const mouth = layer((ctx, f) => fill(ctx, f.poly.mouth), 0.006)
  const features = layer((ctx, f, size) => {
    for (const k of ['eyeL', 'eyeR', 'browL', 'browR', 'lips'] as const) fill(ctx, f.poly[k], size * 0.05)
  }, 0.02)

  const data = new Uint8Array(w * h * 4)
  for (let i = 0; i < w * h * 4; i += 4) {
    data[i] = skin[i + 3]
    data[i + 1] = eyes[i + 3]
    data[i + 2] = mouth[i + 3]
    data[i + 3] = features[i + 3]
  }
  return finish(data)
}

/**
 * Máscaras extras em RGBA 8 bits: R = região das olheiras (dos pontos faciais),
 * G = pessoa recortada do fundo (1 = pessoa). Sem pessoa recortada, G fica 1 (tudo é "pessoa").
 */
export function buildExtraMask(
  faces: FaceInfo[] | undefined,
  person: { width: number; height: number; data: Uint8Array } | undefined,
  imgW: number,
  imgH: number,
  edits?: MaskEdit[],
): FaceMask | undefined {
  if (!faces?.length && !person && !hasPersonEdits(edits)) return undefined
  const s = Math.min(1, MASK_SIDE / Math.max(imgW, imgH))
  const w = Math.max(1, Math.round(imgW * s))
  const h = Math.max(1, Math.round(imgH * s))

  // Olheiras: uma meia-lua logo abaixo da pálpebra inferior de cada olho.
  const under = new OffscreenCanvas(w, h)
  const uctx = under.getContext('2d')!
  uctx.fillStyle = '#fff'
  let biggest = 0
  for (const f of faces ?? []) {
    const size = f.box[3] * h
    biggest = Math.max(biggest, size)
    for (const eye of [f.poly.eyeL, f.poly.eyeR]) {
      const lid: [number, number][] = []
      for (let i = 0; i < 9; i++) lid.push([eye[i * 2] * w, eye[i * 2 + 1] * h]) // os 9 primeiros pontos são a pálpebra de baixo
      const top = size * 0.02
      const deep = size * 0.11
      uctx.beginPath()
      lid.forEach(([x, y], i) => (i ? uctx.lineTo(x, y + top) : uctx.moveTo(x, y + top)))
      for (let i = lid.length - 1; i >= 0; i--) {
        const k = Math.sin((Math.PI * i) / (lid.length - 1))
        uctx.lineTo(lid[i][0], lid[i][1] + top + deep * (0.25 + 0.75 * k))
      }
      uctx.closePath()
      uctx.fill()
    }
  }
  const soft = new OffscreenCanvas(w, h)
  const sctx = soft.getContext('2d', { willReadFrequently: true })!
  sctx.filter = `blur(${Math.max(0.5, biggest * 0.025).toFixed(1)}px)`
  sctx.drawImage(under, 0, 0)
  const u = sctx.getImageData(0, 0, w, h).data

  let p: Uint8ClampedArray | undefined
  if (person) {
    const src = new OffscreenCanvas(person.width, person.height)
    const img = new ImageData(person.width, person.height)
    for (let i = 0; i < person.data.length; i++) {
      img.data[i * 4 + 3] = person.data[i]
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 255
    }
    src.getContext('2d')!.putImageData(img, 0, 0)
    const pc = new OffscreenCanvas(w, h)
    const pctx = pc.getContext('2d', { willReadFrequently: true })!
    pctx.imageSmoothingQuality = 'high'
    pctx.filter = `blur(${Math.max(1, Math.max(w, h) / 400).toFixed(1)}px)`
    pctx.drawImage(src, 0, 0, w, h)
    p = pctx.getImageData(0, 0, w, h).data
  }

  const data = new Uint8Array(w * h * 4)
  for (let i = 0; i < w * h * 4; i += 4) {
    data[i] = u[i + 3]
    data[i + 1] = p ? p[i + 3] : 255
    data[i + 3] = 255
  }
  applyEdit(data, 1, editLayer(editsFor(edits, 'pessoa'), w, h))
  return { data, width: w, height: h }
}
