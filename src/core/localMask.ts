import { drawObjects } from './objectSelect'
import { MAX_LOCALS } from './adjustments'
import type { LocalAdjustment } from './types'

/**
 * Rasteriza os ajustes locais numa textura RGBA de 8 bits: um canal por ajuste
 * (R = 1º, G = 2º, B = 3º, A = 4º). Gradientes, radiais e pincel viram a mesma coisa
 * para a GPU, que só lê o peso de cada ajuste em cada pixel.
 */
export interface LocalMask {
  data: Uint8Array
  width: number
  height: number
}

const SIDE = 1024

export function buildLocalMask(locals: LocalAdjustment[] | undefined, imgW: number, imgH: number): LocalMask | undefined {
  const list = (locals ?? []).slice(0, MAX_LOCALS)
  if (!list.length || !imgW || !imgH) return undefined
  const s = Math.min(1, SIDE / Math.max(imgW, imgH))
  const w = Math.max(1, Math.round(imgW * s))
  const h = Math.max(1, Math.round(imgH * s))
  const data = new Uint8Array(w * h * 4)
  list.forEach((l, ch) => {
    const a = layer(l, w, h)
    for (let i = 0, j = ch; i < w * h; i++, j += 4) data[j] = a[i * 4 + 3]
  })
  // Canais sem ajuste ficam zerados (o alfa da textura também é um canal de ajuste).
  return { data, width: w, height: h }
}

function layer(l: LocalAdjustment, w: number, h: number): Uint8ClampedArray {
  const c = new OffscreenCanvas(w, h)
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  if (l.kind === 'linear') {
    const g = ctx.createLinearGradient(l.x1 * w, l.y1 * h, l.x2 * w, l.y2 * h)
    g.addColorStop(0, 'rgba(255,255,255,1)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
  } else if (l.kind === 'radial') {
    const inner = Math.max(0, Math.min(0.99, 1 - l.feather / 100))
    ctx.setTransform(Math.max(1e-3, l.rx) * w, 0, 0, Math.max(1e-3, l.ry) * h, l.x1 * w, l.y1 * h)
    const g = ctx.createRadialGradient(0, 0, inner, 0, 0, 1)
    g.addColorStop(0, 'rgba(255,255,255,1)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(0, 0, 1, 0, Math.PI * 2)
    ctx.fill()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
  } else {
    const sharp = new OffscreenCanvas(w, h)
    const sctx = sharp.getContext('2d')!
    sctx.lineCap = 'round'
    sctx.lineJoin = 'round'
    sctx.strokeStyle = '#fff'
    sctx.fillStyle = '#fff'
    // Objetos selecionados por caixa entram primeiro; as pinceladas somam ou apagam por cima.
    drawObjects(sctx, l.objects, w, h)
    let maxSize = l.objects?.length ? Math.min(w, h) * 0.02 : 0
    for (const st of l.strokes) {
      sctx.globalCompositeOperation = st.erase ? 'destination-out' : 'source-over'
      sctx.lineWidth = Math.max(1, st.size * w)
      maxSize = Math.max(maxSize, st.size * w)
      sctx.beginPath()
      for (let i = 0; i < st.pts.length; i += 2) {
        const x = st.pts[i] * w
        const y = st.pts[i + 1] * h
        if (i === 0) sctx.moveTo(x, y)
        else sctx.lineTo(x, y)
      }
      if (st.pts.length === 2) sctx.lineTo(st.pts[0] * w + 0.01, st.pts[1] * h) // um clique vira um ponto
      sctx.stroke()
    }
    const blur = (maxSize * l.feather) / 100 / 3
    if (blur > 0.5) ctx.filter = `blur(${blur.toFixed(1)}px)`
    ctx.drawImage(sharp, 0, 0)
  }
  if (l.invert) {
    ctx.filter = 'none'
    ctx.globalCompositeOperation = 'xor'
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, w, h)
  }
  return ctx.getImageData(0, 0, w, h).data
}
