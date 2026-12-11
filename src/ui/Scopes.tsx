import { useEffect, useRef } from 'react'
import { clipStats, SKIN_LINE, type GridData, type HistogramData, type ScopeData, type ScopeKind } from '../core/scopes'

const SHORT: Record<ScopeKind, string> = { histograma: 'Histograma', onda: 'Onda', parade: 'Parade', vetor: 'Vetor' }

export const SCOPE_LABELS: Record<ScopeKind, string> = { histograma: 'Histograma', onda: 'Forma de onda', parade: 'Parade RGB', vetor: 'Vetorscópio' }

function drawHistogram(ctx: CanvasRenderingContext2D, w: number, h: number, data: HistogramData) {
  // Ignora os extremos ao escalar, para que recortes não achatem o gráfico.
  let max = 1
  for (const ch of [data.r, data.g, data.b]) for (let i = 2; i < 254; i++) max = Math.max(max, ch[i])
  ctx.globalCompositeOperation = 'lighter'
  const draw = (ch: Uint32Array, color: string) => {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(0, h)
    for (let i = 0; i < 256; i++) ctx.lineTo((i / 255) * w, h - Math.min(1, ch[i] / max) * h)
    ctx.lineTo(w, h)
    ctx.closePath()
    ctx.fill()
  }
  draw(data.r, 'rgba(230,80,80,0.55)')
  draw(data.g, 'rgba(80,200,110,0.55)')
  draw(data.b, 'rgba(80,130,240,0.55)')
  ctx.globalCompositeOperation = 'source-over'
}

const PARADE_COLORS: [number, number, number][] = [
  [255, 90, 90],
  [90, 230, 120],
  [100, 150, 255],
]

/** Densidade em brilho logarítmico: poucos pixels ainda aparecem, muitos não estouram. */
function gridImage(d: GridData): ImageData {
  const W = d.w * d.channels
  const img = new ImageData(W, d.h)
  let max = 1
  for (let i = 0; i < d.bins.length; i++) if (d.bins[i] > max) max = d.bins[i]
  const k = 1 / Math.log1p(max * 0.6)
  const plane = d.w * d.h
  for (let c = 0; c < d.channels; c++) {
    const [cr, cg, cb] = d.kind === 'parade' ? PARADE_COLORS[c] : d.kind === 'vetor' ? [235, 240, 255] : [190, 235, 255]
    for (let y = 0; y < d.h; y++) {
      for (let x = 0; x < d.w; x++) {
        const n = d.bins[c * plane + y * d.w + x]
        if (!n) continue
        const v = Math.min(1, Math.log1p(n) * k)
        const o = (y * W + c * d.w + x) * 4
        img.data[o] = cr
        img.data[o + 1] = cg
        img.data[o + 2] = cb
        img.data[o + 3] = Math.round(60 + 195 * v)
      }
    }
  }
  return img
}

function drawGraticule(ctx: CanvasRenderingContext2D, w: number, h: number, d: GridData) {
  ctx.strokeStyle = 'rgba(255,255,255,0.12)'
  ctx.fillStyle = 'rgba(255,255,255,0.35)'
  ctx.lineWidth = 1
  ctx.font = '10px Inter, sans-serif'
  if (d.kind === 'vetor') {
    const cx = w / 2, cy = h / 2, r = Math.min(w, h) / 2 - 2
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.moveTo(cx - r, cy)
    ctx.lineTo(cx + r, cy)
    ctx.moveTo(cx, cy - r)
    ctx.lineTo(cx, cy + r)
    ctx.stroke()
    // Linha de pele.
    ctx.strokeStyle = 'rgba(255,190,140,0.55)'
    ctx.beginPath()
    ctx.moveTo(cx, cy)
    ctx.lineTo(cx + SKIN_LINE.cb * r, cy - SKIN_LINE.cr * r)
    ctx.stroke()
    // Alvos das cores primárias e secundárias a 75%.
    const targets: [string, number, number, number][] = [
      ['R', 0.75, 0, 0], ['Am', 0.75, 0.75, 0], ['G', 0, 0.75, 0], ['C', 0, 0.75, 0.75], ['B', 0, 0, 0.75], ['M', 0.75, 0, 0.75],
    ]
    for (const [name, R, G, B] of targets) {
      const Y = 0.2126 * R + 0.7152 * G + 0.0722 * B
      const x = cx + ((B - Y) / 1.8556) * 2 * r
      const y = cy - ((R - Y) / 1.5748) * 2 * r
      ctx.strokeStyle = 'rgba(255,255,255,0.3)'
      ctx.strokeRect(x - 4, y - 4, 8, 8)
      ctx.fillText(name, x + 6, y + 3)
    }
    return
  }
  const lanes = d.channels
  for (const pct of [0, 25, 50, 75, 100]) {
    const y = Math.round(h - 1 - (pct / 100) * (h - 2)) + 0.5
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(w, y)
    ctx.stroke()
  }
  for (let i = 1; i < lanes; i++) {
    const x = Math.round((i * w) / lanes) + 0.5
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, h)
    ctx.stroke()
  }
}

let scratch: OffscreenCanvas | undefined

/** Painel de escopos acima dos ajustes: troca de tipo por abas; o aviso de recorte acende os cantos. */
export function Scopes({ data, kind, onKind, clip, onClip }: { data?: ScopeData; kind: ScopeKind; onKind: (k: ScopeKind) => void; clip: boolean; onClip: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const square = kind === 'vetor'
  useEffect(() => {
    const c = ref.current
    if (!c || !data || data.kind !== kind) return
    const w = (c.width = square ? 360 : 512)
    const h = (c.height = square ? 360 : kind === 'histograma' ? 180 : 256)
    const ctx = c.getContext('2d')!
    ctx.clearRect(0, 0, w, h)
    if (data.kind === 'histograma') {
      drawHistogram(ctx, w, h, data)
      return
    }
    const img = gridImage(data)
    scratch ??= new OffscreenCanvas(img.width, img.height)
    scratch.width = img.width
    scratch.height = img.height
    scratch.getContext('2d')!.putImageData(img, 0, 0)
    ctx.imageSmoothingEnabled = true
    if (data.kind === 'vetor') {
      const r = Math.min(w, h) - 4
      ctx.drawImage(scratch, (w - r) / 2, (h - r) / 2, r, r)
    } else ctx.drawImage(scratch, 0, 0, w, h)
    drawGraticule(ctx, w, h, data)
  }, [data, kind, square])

  const hist = data?.kind === 'histograma' ? data : undefined
  const stats = hist ? clipStats(hist) : undefined
  return (
    <div className="scopes">
      <div className="scope-tabs" role="tablist" aria-label="Escopo">
        {(Object.keys(SCOPE_LABELS) as ScopeKind[]).map((k) => (
          <button key={k} role="tab" aria-selected={kind === k} className="scope-tab" title={SCOPE_LABELS[k]} onClick={() => onKind(k)}>
            {SHORT[k]}
          </button>
        ))}
      </div>
      <div className="scope-wrap">
        <canvas ref={ref} className={`histogram ${square ? 'square' : kind === 'histograma' ? '' : 'tall'}`} role="img" aria-label={SCOPE_LABELS[kind]} />
        <button
          className={`clip-dot low ${stats && stats.low > 0.002 ? 'on' : ''}`}
          aria-pressed={clip}
          onClick={onClip}
          title={`Sombras empastadas${stats ? `: ${(stats.low * 100).toFixed(1)}%` : ''} (J mostra na foto)`}
          aria-label="Mostrar recortes na foto"
        />
        <button
          className={`clip-dot high ${stats && stats.high > 0.002 ? 'on' : ''}`}
          aria-pressed={clip}
          onClick={onClip}
          title={`Altas luzes estouradas${stats ? `: ${(stats.high * 100).toFixed(1)}%` : ''} (J mostra na foto)`}
          aria-label="Mostrar recortes na foto"
        />
      </div>
    </div>
  )
}
