import InpaintWorker from './inpaint.worker.ts?worker&inline'
import type { AreaFix, AreaKind, ObjMask, Stroke } from './types'
import { drawObjects } from './objectSelect'
import type { Renderer } from './renderer'

export const AREA_KINDS: { kind: AreaKind; label: string; amount: number }[] = [
  { kind: 'remover', label: 'Remover objeto', amount: 100 },
  { kind: 'tatuagem', label: 'Remover tatuagem', amount: 100 },
  { kind: 'roupa', label: 'Desamassar roupa', amount: 70 },
  { kind: 'dissolver', label: 'Dissolver retoque', amount: 50 },
  { kind: 'recuperar', label: 'Recuperar original', amount: 100 },
]

/** Pinta as pinceladas num canal (0..255), com borda suave proporcional ao pincel. */
function paint(strokes: Stroke[], w: number, h: number, feather: number, reg = { x: 0, y: 0, w, h }, objects?: ObjMask[]): Uint8ClampedArray {
  const sharp = new OffscreenCanvas(reg.w, reg.h)
  const s = sharp.getContext('2d')!
  s.translate(-reg.x, -reg.y)
  s.lineCap = 'round'
  s.lineJoin = 'round'
  s.strokeStyle = '#fff'
  drawObjects(s, objects, w, h)
  let maxSize = Math.min(w, h) * 0.01 * (objects?.length ? 1 : 0)
  for (const st of strokes) {
    s.globalCompositeOperation = st.erase ? 'destination-out' : 'source-over'
    s.lineWidth = Math.max(1, st.size * w)
    maxSize = Math.max(maxSize, st.size * w)
    s.beginPath()
    for (let i = 0; i < st.pts.length; i += 2) {
      const x = st.pts[i] * w
      const y = st.pts[i + 1] * h
      if (i === 0) s.moveTo(x, y)
      else s.lineTo(x, y)
    }
    if (st.pts.length === 2) s.lineTo(st.pts[0] * w + 0.01, st.pts[1] * h)
    s.stroke()
  }
  const c = new OffscreenCanvas(reg.w, reg.h)
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  const blur = maxSize * feather
  if (blur > 0.5) ctx.filter = `blur(${blur.toFixed(1)}px)`
  ctx.drawImage(sharp, 0, 0)
  const d = ctx.getImageData(0, 0, reg.w, reg.h).data
  const out = new Uint8ClampedArray(reg.w * reg.h)
  for (let i = 0; i < reg.w * reg.h; i++) out[i] = d[i * 4 + 3]
  return out
}

const has = (a: AreaFix) => a.strokes.length > 0 || (a.objects?.length ?? 0) > 0
const strokesOf = (areas: AreaFix[], kinds: AreaKind[]) => areas.filter((a) => kinds.includes(a.kind) && has(a))

/** Máscara das áreas para o passo principal (até 1024 px): R remover, G tatuagem, B roupa, A dissolver/recuperar. */
export function buildAreaMask(areas: AreaFix[] | undefined, imgW: number, imgH: number) {
  const list = (areas ?? []).filter(has)
  if (!list.length || !imgW || !imgH) return undefined
  const k = Math.min(1, 1024 / Math.max(imgW, imgH))
  const w = Math.max(1, Math.round(imgW * k))
  const h = Math.max(1, Math.round(imgH * k))
  const data = new Uint8Array(w * h * 4)
  const put = (ch: number, alpha: Uint8ClampedArray, amount: number) => {
    for (let i = 0; i < w * h; i++) data[i * 4 + ch] = Math.max(data[i * 4 + ch], Math.round(alpha[i] * amount))
  }
  for (const a of list) {
    const ch = { remover: 0, tatuagem: 1, roupa: 2, dissolver: 3, recuperar: 3 }[a.kind]
    put(ch, paint(a.strokes, w, h, a.kind === 'roupa' || a.kind === 'dissolver' ? 0.35 : 0.15, undefined, a.objects), a.kind === 'recuperar' ? 1 : a.amount / 100)
  }
  return { data, width: w, height: h }
}

let worker: Worker | undefined
let seq = 0
function runInpaint(rgba: Float32Array, width: number, height: number, mask: Uint8Array): Promise<Float32Array> {
  worker ??= new InpaintWorker()
  const id = ++seq
  const w = worker
  return new Promise((resolve, reject) => {
    const on = (e: MessageEvent<{ id: number; rgba?: Float32Array; error?: string }>) => {
      if (e.data.id !== id) return
      w.removeEventListener('message', on)
      if (e.data.rgba) resolve(e.data.rgba)
      else reject(new Error(e.data.error ?? 'falha no preenchimento'))
    }
    w.addEventListener('message', on)
    w.postMessage({ id, rgba, width, height, mask, seed: 7 }, [rgba.buffer])
  })
}

/** Chave do preenchimento: muda só quando as pinceladas de remover/tatuagem mudam. */
export function fillKey(areas: AreaFix[] | undefined, w: number, h: number): string {
  const list = strokesOf(areas ?? [], ['remover', 'tatuagem'])
  return list.length ? JSON.stringify([w, h, list.map((a) => [a.kind, a.strokes, a.objects ?? []])]) : ''
}

/**
 * Calcula o preenchimento das áreas de remover objeto e tatuagem na resolução da foto
 * carregada e entrega ao renderizador. Só a região em volta das pinceladas é processada.
 */
export async function updateFill(r: Renderer, areas: AreaFix[] | undefined, isCurrent: () => boolean): Promise<boolean> {
  const W = r.width
  const H = r.height
  const key = fillKey(areas, W, H)
  if (key === r.fillKey) return false
  if (!key) {
    r.setFill(undefined, '')
    return true
  }
  const rem = strokesOf(areas ?? [], ['remover'])
  const tat = strokesOf(areas ?? [], ['tatuagem'])
  // Máscara em resolução cheia, mas só onde há pincelada (recorte pelo retângulo).
  const both = [...rem, ...tat].flatMap((a) => a.strokes)
  let x0 = 1
  let y0 = 1
  let x1 = 0
  let y1 = 0
  for (const st of both)
    for (let i = 0; i < st.pts.length; i += 2) {
      const pad = st.size / 2
      x0 = Math.min(x0, st.pts[i] - pad)
      x1 = Math.max(x1, st.pts[i] + pad)
      y0 = Math.min(y0, st.pts[i + 1] - pad * (W / H))
      y1 = Math.max(y1, st.pts[i + 1] + pad * (W / H))
    }
  for (const ob of [...rem, ...tat].flatMap((a) => a.objects ?? [])) {
    x0 = Math.min(x0, ob.x)
    y0 = Math.min(y0, ob.y)
    x1 = Math.max(x1, ob.x + ob.w)
    y1 = Math.max(y1, ob.y + ob.h)
  }
  const bw = (x1 - x0) * W
  const bh = (y1 - y0) * H
  const margin = Math.max(48, Math.max(bw, bh) * 0.9)
  const rx = Math.max(0, Math.floor(x0 * W - margin))
  const ry = Math.max(0, Math.floor(y0 * H - margin))
  const rw = Math.min(W, Math.ceil(x1 * W + margin)) - rx
  const rh = Math.min(H, Math.ceil(y1 * H + margin)) - ry
  if (rw < 8 || rh < 8) return false
  // Pinta só a região em volta das pinceladas, na resolução da foto.
  const reg = { x: rx, y: ry, w: rw, h: rh }
  const full = (list: AreaFix[]) => (list.length ? paint(list.flatMap((a) => a.strokes), W, H, 0, reg, list.flatMap((a) => a.objects ?? [])) : undefined)
  const mRem = full(rem)
  const mTat = full(tat)
  const hole = new Uint8Array(rw * rh)
  for (let y = 0; y < rh; y++)
    for (let x = 0; x < rw; x++) {
      const i = y * rw + x
      if ((mRem?.[i] ?? 0) > 20 || (mTat?.[i] ?? 0) > 20) hole[y * rw + x] = 1
    }
  // Aumenta um pouco o buraco para não sobrar contorno do objeto.
  const grown = hole.slice()
  const g = Math.max(1, Math.round(Math.min(W, H) / 900))
  for (let y = 0; y < rh; y++)
    for (let x = 0; x < rw; x++) {
      if (!hole[y * rw + x]) continue
      for (let dy = -g; dy <= g; dy++)
        for (let dx = -g; dx <= g; dx++) {
          const nx = x + dx
          const ny = y + dy
          if (nx >= 0 && ny >= 0 && nx < rw && ny < rh) grown[ny * rw + nx] = 1
        }
    }
  const src = r.readSource(rx, ry, rw, rh)
  if (!src) return false
  const filled = await runInpaint(src, rw, rh, grown)
  if (!isCurrent()) return false
  // Alfa: peso da troca (borda suave); negativo marca tatuagem (o passo devolve a textura da pele).
  const soft = paint([...rem, ...tat].flatMap((a) => a.strokes), W, H, 0.12, reg, [...rem, ...tat].flatMap((a) => a.objects ?? []))
  for (let y = 0; y < rh; y++)
    for (let x = 0; x < rw; x++) {
      const i = y * rw + x
      const o = (y * rw + x) * 4
      const wgt = Math.max(soft[i] / 255, grown[y * rw + x] ? Math.min(1, soft[i] / 255 + 0.5) : 0)
      const isTat = (mTat?.[i] ?? 0) > (mRem?.[i] ?? 0)
      filled[o + 3] = isTat ? -wgt : wgt
    }
  r.setFill({ x: rx, y: ry, w: rw, h: rh, data: filled }, key)
  return true
}
