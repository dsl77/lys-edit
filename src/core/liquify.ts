import type { LiquifyMode, LiquifyStroke } from './types'

export const LIQUIFY_MODES: { mode: LiquifyMode; label: string }[] = [
  { mode: 'empurrar', label: 'Empurrar' },
  { mode: 'afinar', label: 'Afinar' },
  { mode: 'engordar', label: 'Engordar' },
  { mode: 'restaurar', label: 'Restaurar' },
]

/** Lado maior do campo de deslocamento: leve e suave o bastante para corpo e rosto. */
const FIELD_SIDE = 384

export interface WarpField {
  /** Deslocamento (dx, dy) em coordenadas da foto (0..1) para cada ponto do campo, intercalado. */
  data: Float32Array
  width: number
  height: number
}

export const liquifyKey = (s: LiquifyStroke[] | undefined) => (s?.length ? JSON.stringify(s) : '')

/**
 * Monta o campo de deslocamento das pinceladas de liquidificar. Cada pixel da saída lê a foto em
 * (posição + deslocamento): empurrar arrasta o conteúdo junto com o pincel, afinar puxa para o
 * centro do pincel, engordar empurra para fora e restaurar devolve aos poucos ao original.
 */
export function buildWarp(strokes: LiquifyStroke[] | undefined, imgW: number, imgH: number): WarpField | undefined {
  const list = (strokes ?? []).filter((s) => s.pts.length >= 2)
  if (!list.length || !imgW || !imgH) return undefined
  const k = FIELD_SIDE / Math.max(imgW, imgH)
  const W = Math.max(2, Math.round(imgW * k))
  const H = Math.max(2, Math.round(imgH * k))
  let d = new Float32Array(W * H * 2)
  let tmp = new Float32Array(W * H * 2)

  // Leitura bilinear do campo (em pixels do campo), presa às bordas.
  const sample = (src: Float32Array, x: number, y: number, out: number[]) => {
    x = Math.min(W - 1, Math.max(0, x))
    y = Math.min(H - 1, Math.max(0, y))
    const x0 = Math.floor(x), y0 = Math.floor(y)
    const x1 = Math.min(W - 1, x0 + 1), y1 = Math.min(H - 1, y0 + 1)
    const fx = x - x0, fy = y - y0
    for (let c = 0; c < 2; c++) {
      const a = src[(y0 * W + x0) * 2 + c], b = src[(y0 * W + x1) * 2 + c]
      const e = src[(y1 * W + x0) * 2 + c], f = src[(y1 * W + x1) * 2 + c]
      out[c] = (a * (1 - fx) + b * fx) * (1 - fy) + (e * (1 - fx) + f * fx) * fy
    }
  }
  const s2 = [0, 0]

  // Uma "pincelada" num ponto: map(q) passa a ser old_map(q + off(q)); off em pixels do campo.
  const dab = (cx: number, cy: number, r: number, off: (dx: number, dy: number, w: number, o: number[]) => void, restore = 0) => {
    const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(W - 1, Math.ceil(cx + r))
    const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(H - 1, Math.ceil(cy + r))
    if (x0 > x1 || y0 > y1) return
    tmp.set(d)
    const o = [0, 0]
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx, dy = y - cy
        const t = (dx * dx + dy * dy) / (r * r)
        if (t >= 1) continue
        const w = (1 - t) * (1 - t)
        const i = (y * W + x) * 2
        if (restore > 0) {
          const m = 1 - restore * w
          tmp[i] = d[i] * m
          tmp[i + 1] = d[i + 1] * m
          continue
        }
        off(dx, dy, w, o)
        // Composição: o deslocamento antigo é lido no ponto já deslocado.
        sample(d, x + o[0], y + o[1], s2)
        tmp[i] = o[0] / W + s2[0]
        tmp[i + 1] = o[1] / H + s2[1]
      }
    }
    const sw = d
    d = tmp
    tmp = sw
  }

  for (const st of list) {
    const r = Math.max(2, (st.size * W) / 2)
    const amt = Math.max(0, Math.min(1, st.strength / 100))
    const pts: [number, number][] = []
    for (let i = 0; i + 1 < st.pts.length; i += 2) pts.push([st.pts[i] * W, st.pts[i + 1] * H])
    if (st.mode === 'empurrar') {
      // Divide o arrasto em passos curtos para o conteúdo acompanhar o pincel sem rasgar.
      for (let i = 1; i < pts.length; i++) {
        const [ax, ay] = pts[i - 1], [bx, by] = pts[i]
        const len = Math.hypot(bx - ax, by - ay)
        const n = Math.max(1, Math.ceil(len / (r * 0.2)))
        const sx = (bx - ax) / n, sy = (by - ay) / n
        for (let j = 1; j <= n; j++) {
          dab(ax + sx * j, ay + sy * j, r, (_dx, _dy, w, o) => {
            o[0] = -sx * w * amt
            o[1] = -sy * w * amt
          })
        }
      }
    } else {
      // Afinar, engordar e restaurar agem por toques ao longo do caminho.
      const step = r * 0.35
      const dabs: [number, number][] = [pts[0]]
      for (let i = 1; i < pts.length; i++) {
        const [ax, ay] = dabs[dabs.length - 1], [bx, by] = pts[i]
        const len = Math.hypot(bx - ax, by - ay)
        const n = Math.floor(len / step)
        for (let j = 1; j <= n; j++) dabs.push([ax + ((bx - ax) * j * step) / len, ay + ((by - ay) * j * step) / len])
      }
      const sgn = st.mode === 'afinar' ? 1 : -1
      for (const [cx, cy] of dabs) {
        if (st.mode === 'restaurar') dab(cx, cy, r, () => {}, 0.5 * amt)
        else
          dab(cx, cy, r, (dx, dy, w, o) => {
            const s = 0.12 * amt * w * sgn
            o[0] = dx * s
            o[1] = dy * s
          })
      }
    }
  }
  return { data: d, width: W, height: H }
}
