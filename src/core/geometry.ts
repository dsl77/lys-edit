import type { Adjustments } from './types'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** Tamanho do quadro depois dos quartos de volta. */
export function frameSize(w: number, h: number, rot90 = 0): { w: number; h: number } {
  return ((rot90 % 4) + 4) % 2 === 1 ? { w: h, h: w } : { w, h }
}

/** Tamanho final da foto cortada, em pixels. */
export function outputSize(w: number, h: number, a: Partial<Adjustments>): { w: number; h: number } {
  const f = frameSize(w, h, a.rot90 ?? 0)
  return { w: Math.max(1, Math.round(f.w * (a.cropW ?? 1))), h: Math.max(1, Math.round(f.h * (a.cropH ?? 1))) }
}

/** Proporção (largura/altura) pedida no corte; undefined = livre. */
export function aspectOf(mode: string | undefined, fw: number, fh: number): number | undefined {
  if (!mode || mode === 'original') return fw / fh
  if (mode === 'livre') return undefined
  const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(mode)
  if (!m) return fw / fh
  const r = Number(m[1]) / Number(m[2])
  // A proporção segue a orientação do quadro (4:5 vira 5:4 numa foto deitada).
  return fw >= fh ? Math.max(r, 1 / r) : Math.min(r, 1 / r)
}

/** O retângulo (normalizado no quadro) cabe dentro da foto girada por `deg` graus? */
export function fitsInside(r: Rect, deg: number, fw: number, fh: number): boolean {
  const t = (deg * Math.PI) / 180
  const c = Math.cos(t)
  const s = Math.sin(t)
  const corners = [
    [r.x, r.y],
    [r.x + r.w, r.y],
    [r.x, r.y + r.h],
    [r.x + r.w, r.y + r.h],
  ]
  for (const [nx, ny] of corners) {
    const px = (nx - 0.5) * fw
    const py = (ny - 0.5) * fh
    const qx = c * px + s * py
    const qy = -s * px + c * py
    if (Math.abs(qx) > fw / 2 + 0.5 || Math.abs(qy) > fh / 2 + 0.5) return false
  }
  return true
}

/** Encolhe o retângulo em volta do centro dele até caber na foto girada (sem cantos vazios). */
export function constrainCrop(r: Rect, deg: number, fw: number, fh: number): Rect {
  let x = Math.max(0, Math.min(1, r.x))
  let y = Math.max(0, Math.min(1, r.y))
  let w = Math.max(0.02, Math.min(1 - x, r.w))
  let h = Math.max(0.02, Math.min(1 - y, r.h))
  const cur = { x, y, w, h }
  if (fitsInside(cur, deg, fw, fh)) return cur
  // Primeiro tenta trazer o centro para o meio; depois encolhe.
  const cx = x + w / 2
  const cy = y + h / 2
  let lo = 0
  let hi = 1
  for (let i = 0; i < 30; i++) {
    const k = (lo + hi) / 2
    const t = { x: cx - (w * k) / 2, y: cy - (h * k) / 2, w: w * k, h: h * k }
    if (fitsInside(t, deg, fw, fh)) lo = k
    else hi = k
  }
  if (lo > 0.05) return { x: cx - (w * lo) / 2, y: cy - (h * lo) / 2, w: w * lo, h: h * lo }
  x = 0.5 - w / 2
  y = 0.5 - h / 2
  lo = 0
  hi = 1
  for (let i = 0; i < 30; i++) {
    const k = (lo + hi) / 2
    if (fitsInside({ x: 0.5 - (w * k) / 2, y: 0.5 - (h * k) / 2, w: w * k, h: h * k }, deg, fw, fh)) lo = k
    else hi = k
  }
  return { x: 0.5 - (w * lo) / 2, y: 0.5 - (h * lo) / 2, w: w * lo, h: h * lo }
}

/** Maior retângulo centrado com a proporção pedida que cabe na foto girada. */
export function maxCrop(deg: number, fw: number, fh: number, aspect?: number): Rect {
  const ar = aspect ?? fw / fh
  // Em coordenadas normalizadas: w * fw / (h * fh) = ar.
  let w = 1
  let h = (w * fw) / (ar * fh)
  if (h > 1) {
    h = 1
    w = (ar * fh) / fw
  }
  return constrainCrop({ x: 0.5 - w / 2, y: 0.5 - h / 2, w, h }, deg, fw, fh)
}

/** Ajusta o retângulo à proporção, mantendo o centro e cabendo no quadro. */
export function applyAspect(r: Rect, deg: number, fw: number, fh: number, aspect?: number): Rect {
  if (!aspect) return constrainCrop(r, deg, fw, fh)
  const cx = r.x + r.w / 2
  const cy = r.y + r.h / 2
  const area = r.w * fw * r.h * fh
  let wpx = Math.sqrt(area * aspect)
  let hpx = wpx / aspect
  const k = Math.min(1, fw / wpx, fh / hpx)
  wpx *= k
  hpx *= k
  const w = wpx / fw
  const h = hpx / fh
  const x = Math.max(0, Math.min(1 - w, cx - w / 2))
  const y = Math.max(0, Math.min(1 - h, cy - h / 2))
  const out = constrainCrop({ x, y, w, h }, deg, fw, fh)
  return out
}

export const ASPECTS: { id: string; label: string }[] = [
  { id: 'original', label: 'Original' },
  { id: 'livre', label: 'Livre' },
  { id: '1:1', label: '1:1 Quadrado' },
  { id: '4:5', label: '4:5 Retrato' },
  { id: '2:3', label: '2:3 (10x15)' },
  { id: '3:4', label: '3:4' },
  { id: '5:7', label: '5:7' },
  { id: '8:10', label: '8:10 (20x25)' },
  { id: '9:16', label: '9:16 Vertical' },
  { id: '16:9', label: '16:9 Tela' },
]
