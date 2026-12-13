import { decodeSig } from './faceAlign'
import { getOriginal, getRawSource } from './catalog'
import { rawPreview } from './raw'
import type { FaceInfo } from './faceTypes'
import type { Renderer } from './renderer'
import type { AssetMeta, FaceSwap } from './types'

/**
 * Fotografia de família (fotos de grupo): escolher quais rostos recebem o retoque e trocar
 * olhos fechados pelos olhos abertos da mesma pessoa em outra foto da mesma sequência.
 * Tudo em memória e só na região dos olhos.
 */

export const BLINK_OPEN = 0.35
export const BLINK_SHUT = 0.5
export const MAX_SWAPS = 4

export const eyesClosed = (f: FaceInfo) => Math.max(f.blink[0], f.blink[1]) >= BLINK_SHUT
const eyesOpen = (f: FaceInfo) => Math.max(f.blink[0], f.blink[1]) < BLINK_OPEN

export interface SwapCandidate {
  asset: AssetMeta
  face: number
  score: number
}

/** Outras fotos da sequência (até 5 min de diferença) em que a mesma pessoa está de olhos abertos. */
export function swapCandidates(assets: AssetMeta[], cur: AssetMeta, faceIndex: number, limit = 6): SwapCandidate[] {
  const f = cur.faces?.[faceIndex]
  const v = f?.sig ? decodeSig(f.sig) : undefined
  if (!f || !v) return []
  const out: SwapCandidate[] = []
  for (const a of assets) {
    if (a.id === cur.id || !a.faces?.length || Math.abs(a.capturedAt - cur.capturedAt) > 5 * 60 * 1000) continue
    a.faces.forEach((g, j) => {
      const w = g.sig ? decodeSig(g.sig) : undefined
      if (!w || !eyesOpen(g)) return
      let d = 0
      for (let i = 0; i < v.length; i++) d += v[i] * w[i]
      if (d >= 0.4) out.push({ asset: a, face: j, score: d + g.sharpness / 400 })
    })
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit)
}

const center = (pts: number[], W: number, H: number): [number, number] => {
  let x = 0, y = 0
  for (let i = 0; i < pts.length; i += 2) {
    x += pts[i]
    y += pts[i + 1]
  }
  const n = pts.length / 2 || 1
  return [(x / n) * W, (y / n) * H]
}

/** Semelhança (escala, rotação, deslocamento) que leva os pontos a nos pontos b, por mínimos quadrados. */
function similarity(a: [number, number][], b: [number, number][]) {
  const n = a.length
  let ax = 0, ay = 0, bx = 0, by = 0
  for (let i = 0; i < n; i++) {
    ax += a[i][0]; ay += a[i][1]; bx += b[i][0]; by += b[i][1]
  }
  ax /= n; ay /= n; bx /= n; by /= n
  let sxx = 0, sxy = 0, norm = 0
  for (let i = 0; i < n; i++) {
    const x = a[i][0] - ax, y = a[i][1] - ay, u = b[i][0] - bx, v = b[i][1] - by
    sxx += x * u + y * v
    sxy += x * v - y * u
    norm += x * x + y * y
  }
  const p = sxx / (norm || 1), q = sxy / (norm || 1)
  // b = [p -q; q p] a + t
  return { p, q, tx: bx - (p * ax - q * ay), ty: by - (q * ax + p * ay) }
}

const keyPoints = (f: FaceInfo, W: number, H: number): [number, number][] => [center(f.poly.eyeL, W, H), center(f.poly.eyeR, W, H), center(f.poly.lips, W, H)]

const bitmaps = new Map<string, Promise<ImageBitmap | undefined>>()
async function sourceBitmap(a: AssetMeta): Promise<ImageBitmap | undefined> {
  const blob = a.raw ? await getRawSource(a.id).then((s) => (s ? rawPreview(s, 4096) : undefined)) : await getOriginal(a.id)
  return blob ? createImageBitmap(blob, { imageOrientation: 'from-image' }) : undefined
}
function cachedBitmap(a: AssetMeta) {
  let p = bitmaps.get(a.id)
  if (!p) {
    p = sourceBitmap(a).catch(() => undefined)
    bitmaps.set(a.id, p)
    // Guarda no máximo duas fotos de origem na memória.
    while (bitmaps.size > 2) {
      const k = bitmaps.keys().next().value as string
      void bitmaps.get(k)?.then((b) => b?.close())
      bitmaps.delete(k)
    }
  }
  return p
}

export const swapsKey = (swaps: FaceSwap[] | undefined, W: number, H: number) => (swaps?.length ? JSON.stringify([W, H, swaps]) : '')

/**
 * Monta os remendos dos olhos trocados na resolução carregada e entrega ao renderizador.
 * Cada remendo: região dos olhos e sobrancelhas da outra foto, alinhada pelos olhos e boca,
 * com a cor igualada à desta foto e borda suave.
 */
export async function updateSwaps(r: Renderer, asset: AssetMeta, all: (id: string) => AssetMeta | undefined, isCurrent: () => boolean): Promise<boolean> {
  const W = r.width
  const H = r.height
  const swaps = (asset.adjustments.faceSwaps ?? []).slice(0, MAX_SWAPS)
  const key = swapsKey(swaps, W, H)
  if (key === r.swapKey) return false
  const patches: { x: number; y: number; w: number; h: number; data: Float32Array }[] = []
  for (const sw of swaps) {
    const t = asset.faces?.[sw.face]
    const src = all(sw.from)
    const s = src?.faces?.[sw.fromFace]
    if (!t || !src || !s) continue
    const bmp = await cachedBitmap(src)
    if (!bmp || !isCurrent()) continue
    const sW = bmp.width, sH = bmp.height
    // Região dos olhos e sobrancelhas no destino, com folga.
    const pts = [...t.poly.eyeL, ...t.poly.eyeR, ...t.poly.browL, ...t.poly.browR]
    let x0 = 1, y0 = 1, x1 = 0, y1 = 0
    for (let i = 0; i < pts.length; i += 2) {
      x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i])
      y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1])
    }
    const ew = (x1 - x0) * W, eh = (y1 - y0) * H
    const rx = Math.max(0, Math.floor(x0 * W - ew * 0.18)), ry = Math.max(0, Math.floor(y0 * H - eh * 0.35))
    const rw = Math.min(W, Math.ceil(x1 * W + ew * 0.18)) - rx, rh = Math.min(H, Math.ceil(y1 * H + eh * 0.7)) - ry
    if (rw < 8 || rh < 8) continue
    // Transformação origem -> destino (pixels), pelos dois olhos e a boca.
    const m = similarity(keyPoints(s, sW, sH), keyPoints(t, W, H))
    const c = new OffscreenCanvas(rw, rh)
    const ctx = c.getContext('2d', { willReadFrequently: true })!
    ctx.imageSmoothingQuality = 'high'
    ctx.setTransform(m.p, m.q, -m.q, m.p, m.tx - rx, m.ty - ry)
    ctx.drawImage(bmp, 0, 0)
    const img = ctx.getImageData(0, 0, rw, rh).data
    const dst = r.readSource(rx, ry, rw, rh)
    if (!dst) continue
    // Alfa: elipse suave cobrindo olhos e sobrancelhas.
    const cx = rw / 2, cy = (y0 * H + (y1 * H - y0 * H) * 0.55) - ry
    const ax = rw / 2, ay = rh / 2
    const alpha = new Float32Array(rw * rh)
    for (let y = 0; y < rh; y++)
      for (let x = 0; x < rw; x++) {
        const d = Math.hypot((x - cx) / ax, (y - cy) / ay)
        alpha[y * rw + x] = d >= 1 ? 0 : d <= 0.6 ? 1 : 1 - (d - 0.6) / 0.4
      }
    // Igualar a cor: média e desvio de cada canal, pesados pelo alfa.
    const stat = (get: (i: number, ch: number) => number) => {
      const mean = [0, 0, 0], sq = [0, 0, 0]
      let n = 0
      for (let i = 0; i < rw * rh; i++) {
        // Peso na faixa da borda (pele e sobrancelha), não no miolo do olho, que muda de aberto para fechado.
        const a = alpha[i] * (1 - alpha[i]) * 4
        if (a <= 0) continue
        n += a
        for (let ch = 0; ch < 3; ch++) {
          const v = get(i, ch)
          mean[ch] += v * a
          sq[ch] += v * v * a
        }
      }
      return mean.map((mu, ch) => {
        const mm = mu / (n || 1)
        return [mm, Math.sqrt(Math.max(1e-6, sq[ch] / (n || 1) - mm * mm))]
      })
    }
    const sp = stat((i, ch) => img[i * 4 + ch] / 255)
    const st = stat((i, ch) => dst[i * 4 + ch])
    const out = new Float32Array(rw * rh * 4)
    for (let i = 0; i < rw * rh; i++) {
      for (let ch = 0; ch < 3; ch++) {
        const v = img[i * 4 + ch] / 255
        out[i * 4 + ch] = (v - sp[ch][0]) * Math.min(1.25, Math.max(0.8, st[ch][1] / sp[ch][1])) + st[ch][0]
      }
      out[i * 4 + 3] = img[i * 4 + 3] > 200 ? alpha[i] : 0
    }
    patches.push({ x: rx, y: ry, w: rw, h: rh, data: out })
  }
  if (!isCurrent()) return false
  r.setSwaps(patches, key)
  return true
}
