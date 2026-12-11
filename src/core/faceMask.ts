import type { FaceInfo } from './faceTypes'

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

export function buildFaceMask(faces: FaceInfo[] | undefined, imgW: number, imgH: number): FaceMask | undefined {
  if (!faces?.length || !imgW || !imgH) return undefined
  const s = Math.min(1, MASK_SIDE / Math.max(imgW, imgH))
  const w = Math.max(1, Math.round(imgW * s))
  const h = Math.max(1, Math.round(imgH * s))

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
  return { data, width: w, height: h }
}
