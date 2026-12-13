import { useEffect, useRef, useState } from 'react'
import type { LocalAdjustment, Stroke } from '../core/types'

/**
 * Alças sobre a foto para o ajuste local selecionado: arrastar pontas do gradiente,
 * mover e redimensionar o radial, ou pintar com o pincel.
 */
export function LocalOverlay({
  canvas,
  layout,
  local,
  brush,
  onChange,
  onStroke,
}: {
  canvas: HTMLCanvasElement | null
  /** Muda quando a foto é ampliada ou arrastada: refaz a posição do desenho. */
  layout?: string
  local: LocalAdjustment
  brush: { size: number; erase: boolean }
  onChange: (patch: Partial<LocalAdjustment>) => void
  onStroke: (s: Stroke) => void
}) {
  const [rect, setRect] = useState<{ left: number; top: number; width: number; height: number }>()
  const drag = useRef<string | undefined>(undefined)
  const stroke = useRef<Stroke | undefined>(undefined)
  const [live, setLive] = useState<Stroke>()
  const [cursor, setCursor] = useState<[number, number]>()

  // Acompanha a posição e o tamanho da foto na tela.
  useEffect(() => {
    if (!canvas) return
    const update = () => setRect({ left: canvas.offsetLeft, top: canvas.offsetTop, width: canvas.clientWidth, height: canvas.clientHeight })
    update()
    const ro = new ResizeObserver(update)
    ro.observe(canvas)
    if (canvas.parentElement) ro.observe(canvas.parentElement)
    return () => ro.disconnect()
  }, [canvas, layout])

  if (!rect || !rect.width) return null
  const W = rect.width
  const H = rect.height
  const norm = (e: React.PointerEvent): [number, number] => {
    const b = (e.currentTarget as SVGElement).closest('svg')!.getBoundingClientRect()
    return [Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), Math.min(1, Math.max(0, (e.clientY - b.top) / b.height))]
  }

  const start = (key: string) => (e: React.PointerEvent) => {
    e.stopPropagation()
    ;(e.currentTarget as Element).closest('svg')!.setPointerCapture(e.pointerId)
    drag.current = key
  }
  const move = (e: React.PointerEvent) => {
    const [x, y] = norm(e)
    if (local.kind === 'brush') {
      setCursor([x, y])
      if (stroke.current) {
        stroke.current.pts.push(Number(x.toFixed(4)), Number(y.toFixed(4)))
        setLive({ ...stroke.current })
      }
      return
    }
    const k = drag.current
    if (!k) return
    if (k === 'a') onChange({ x1: x, y1: y })
    else if (k === 'b') onChange({ x2: x, y2: y })
    else if (k === 'c') onChange({ x1: x, y1: y })
    else if (k === 'rx') onChange({ rx: Math.max(0.01, Math.abs(x - local.x1)) })
    else if (k === 'ry') onChange({ ry: Math.max(0.01, Math.abs(y - local.y1)) })
  }
  const end = () => {
    drag.current = undefined
    if (stroke.current && stroke.current.pts.length >= 2) onStroke(stroke.current)
    stroke.current = undefined
    setLive(undefined)
  }
  const down = (e: React.PointerEvent) => {
    if (local.kind !== 'brush') return
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    const [x, y] = norm(e)
    stroke.current = { pts: [Number(x.toFixed(4)), Number(y.toFixed(4))], size: brush.size / 100 / 4, erase: brush.erase }
    setLive({ ...stroke.current })
  }

  const handle = (x: number, y: number, key: string, label: string) => (
    <circle className="handle" cx={x * W} cy={y * H} r={8} onPointerDown={start(key)} aria-label={label} />
  )

  return (
    <svg
      className={`local-overlay ${local.kind === 'brush' ? 'painting' : ''}`}
      style={{ left: rect.left, top: rect.top, width: W, height: H }}
      viewBox={`0 0 ${W} ${H}`}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onPointerDown={down}
      onPointerLeave={() => setCursor(undefined)}
    >
      {local.kind === 'linear' && (
        <>
          <line className="guide" x1={local.x1 * W} y1={local.y1 * H} x2={local.x2 * W} y2={local.y2 * H} />
          {/* linhas perpendiculares nas duas pontas, como réguas */}
          {[
            [local.x1, local.y1],
            [local.x2, local.y2],
          ].map(([x, y], i) => {
            const dx = (local.x2 - local.x1) * W
            const dy = (local.y2 - local.y1) * H
            const len = Math.hypot(dx, dy) || 1
            const px = (-dy / len) * 2000
            const py = (dx / len) * 2000
            return <line key={i} className={i ? 'guide faint' : 'guide'} x1={x * W - px} y1={y * H - py} x2={x * W + px} y2={y * H + py} />
          })}
          {handle(local.x1, local.y1, 'a', 'Início do gradiente (efeito pleno)')}
          {handle(local.x2, local.y2, 'b', 'Fim do gradiente (sem efeito)')}
        </>
      )}
      {local.kind === 'radial' && (
        <>
          <ellipse className="guide" cx={local.x1 * W} cy={local.y1 * H} rx={local.rx * W} ry={local.ry * H} />
          <ellipse className="guide faint" cx={local.x1 * W} cy={local.y1 * H} rx={local.rx * W * (1 - local.feather / 100)} ry={local.ry * H * (1 - local.feather / 100)} />
          {handle(local.x1, local.y1, 'c', 'Centro')}
          {handle(local.x1 + local.rx, local.y1, 'rx', 'Largura')}
          {handle(local.x1, local.y1 + local.ry, 'ry', 'Altura')}
        </>
      )}
      {local.kind === 'brush' && (
        <>
          {live && live.pts.length >= 2 && (
            <polyline
              className={`live ${live.erase ? 'erase' : ''}`}
              points={live.pts.reduce<string[]>((acc, v, i) => (i % 2 ? (acc.push(`${live.pts[i - 1] * W},${v * H}`), acc) : acc), []).join(' ')}
              strokeWidth={live.size * W}
            />
          )}
          {cursor && <circle className={`brush-cursor ${brush.erase ? 'erase' : ''}`} cx={cursor[0] * W} cy={cursor[1] * H} r={(brush.size / 100 / 4) * W * 0.5} />}
        </>
      )}
    </svg>
  )
}
