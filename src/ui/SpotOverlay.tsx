import { Bandage, Stamp, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Spot } from '../core/types'
import { MAX_SPOTS } from '../core/spots'
import { Slider } from './controls'

type Rect = { left: number; top: number; width: number; height: number }

/**
 * Pincel de manchas sobre a foto: clique numa mancha para corrigi-la; arraste o círculo
 * para mover o ponto e o círculo tracejado para trocar a origem. Delete apaga o selecionado.
 */
export function SpotOverlay({
  canvas,
  layout,
  spots,
  size,
  selectedId,
  onSelect,
  onAdd,
  onChange,
  onRemove,
}: {
  canvas: HTMLCanvasElement | null
  /** Muda quando a foto é ampliada ou arrastada: refaz a posição do desenho. */
  layout?: string
  spots: Spot[]
  /** Raio do pincel, relativo à largura da foto. */
  size: number
  selectedId?: string
  onSelect: (id: string | undefined) => void
  onAdd: (x: number, y: number) => void
  onChange: (id: string, patch: Partial<Spot>) => void
  onRemove: (id: string) => void
}) {
  const [rect, setRect] = useState<Rect>()
  const [cursor, setCursor] = useState<[number, number]>()
  const drag = useRef<{ id: string; part: 'dst' | 'src'; ox: number; oy: number } | undefined>(undefined)

  useEffect(() => {
    if (!canvas) return
    const update = () => setRect({ left: canvas.offsetLeft, top: canvas.offsetTop, width: canvas.clientWidth, height: canvas.clientHeight })
    update()
    const ro = new ResizeObserver(update)
    ro.observe(canvas)
    if (canvas.parentElement) ro.observe(canvas.parentElement)
    return () => ro.disconnect()
  }, [canvas, layout])

  useEffect(() => {
    if (!selectedId) return
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('input, textarea, select')) return
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        onRemove(selectedId)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [selectedId, onRemove])

  if (!rect || !rect.width) return null
  const W = rect.width
  const H = rect.height
  const norm = (e: React.PointerEvent): [number, number] => {
    const b = (e.currentTarget as SVGElement).closest('svg')!.getBoundingClientRect()
    return [Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), Math.min(1, Math.max(0, (e.clientY - b.top) / b.height))]
  }

  const grab = (s: Spot, part: 'dst' | 'src') => (e: React.PointerEvent) => {
    e.stopPropagation()
    ;(e.currentTarget as Element).closest('svg')!.setPointerCapture(e.pointerId)
    const [x, y] = norm(e)
    const cx = part === 'dst' ? s.x : s.x + s.dx
    const cy = part === 'dst' ? s.y : s.y + s.dy
    drag.current = { id: s.id, part, ox: x - cx, oy: y - cy }
    onSelect(s.id)
  }
  const move = (e: React.PointerEvent) => {
    const [x, y] = norm(e)
    setCursor([x, y])
    const d = drag.current
    if (!d) return
    const s = spots.find((p) => p.id === d.id)
    if (!s) return
    const nx = x - d.ox
    const ny = y - d.oy
    if (d.part === 'dst') onChange(s.id, { x: nx, y: ny })
    else onChange(s.id, { dx: nx - s.x, dy: ny - s.y })
  }
  const down = (e: React.PointerEvent) => {
    if (spots.length >= MAX_SPOTS) return
    const [x, y] = norm(e)
    onAdd(x, y)
  }

  return (
    <svg
      className="local-overlay spot-overlay"
      style={{ left: rect.left, top: rect.top, width: W, height: H }}
      viewBox={`0 0 ${W} ${H}`}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={() => (drag.current = undefined)}
      onPointerCancel={() => (drag.current = undefined)}
      onPointerLeave={() => setCursor(undefined)}
    >
      {spots.map((s) => {
        const sel = s.id === selectedId
        const r = s.r * W
        const x = s.x * W, y = s.y * H
        const sx = (s.x + s.dx) * W, sy = (s.y + s.dy) * H
        return (
          <g key={s.id} className={sel ? 'spot sel' : 'spot'}>
            {sel && (
              <>
                <line className="guide faint" x1={x} y1={y} x2={sx} y2={sy} />
                <circle className="spot-src" cx={sx} cy={sy} r={r} onPointerDown={grab(s, 'src')} aria-label="Origem da correção" />
              </>
            )}
            <circle className="spot-dst" cx={x} cy={y} r={r} onPointerDown={grab(s, 'dst')} aria-label={s.mode === 'heal' ? 'Ponto corrigido' : 'Ponto clonado'} />
          </g>
        )
      })}
      {cursor && !drag.current && <circle className="brush-cursor" cx={cursor[0] * W} cy={cursor[1] * H} r={size * W} />}
    </svg>
  )
}

/** Controles do pincel de manchas no painel de ajustes. */
export function SpotsSection({
  active,
  setActive,
  spots,
  size,
  setSize,
  mode,
  setMode,
  selected,
  onChange,
  onRemove,
  onClear,
}: {
  active: boolean
  setActive: (v: boolean) => void
  spots: Spot[]
  size: number
  setSize: (v: number) => void
  mode: Spot['mode']
  setMode: (m: Spot['mode']) => void
  selected?: Spot
  onChange: (id: string, patch: Partial<Spot>, label: string) => void
  onRemove: (id: string) => void
  onClear: () => void
}) {
  return (
    <div className="spots">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h3 style={{ margin: 0 }}>
          <Bandage size={13} /> Remover manchas
        </h3>
        <button className="btn small" aria-pressed={active} onClick={() => setActive(!active)} title="H">
          {active ? 'Concluir' : 'Pincel de manchas'}
        </button>
      </div>
      {active && (
        <>
          <div className="row" style={{ gap: 6 }}>
            <button className="chip" aria-pressed={mode === 'heal'} onClick={() => setMode('heal')}>
              <Bandage size={13} /> Corrigir
            </button>
            <button className="chip" aria-pressed={mode === 'clone'} onClick={() => setMode('clone')}>
              <Stamp size={13} /> Clonar
            </button>
          </div>
          <Slider label="Tamanho do pincel" value={Math.round(size * 1000) / 10} min={0.3} max={12} step={0.1} defaultValue={1.5} onChange={(v) => setSize(v / 100)} format={(v) => `${v.toFixed(1)}%`} />
          <span className="quiet">
            Clique na mancha. O NORVA Pro escolhe de onde copiar; arraste o círculo tracejado para mudar. {spots.length}/{MAX_SPOTS} pontos.
          </span>
        </>
      )}
      {selected && (
        <div className="learn-box" style={{ gap: 8 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <strong>{selected.mode === 'heal' ? 'Ponto corrigido' : 'Ponto clonado'}</strong>
            <button className="icon-btn" aria-label="Apagar ponto" title="Delete" onClick={() => onRemove(selected.id)}>
              <Trash2 size={14} />
            </button>
          </div>
          <Slider label="Tamanho" value={Math.round(selected.r * 1000) / 10} min={0.3} max={12} step={0.1} defaultValue={1.5} onChange={(v) => onChange(selected.id, { r: v / 100 }, 'Mancha: tamanho')} format={(v) => `${v.toFixed(1)}%`} />
          <Slider label="Suavidade da borda" value={selected.feather} min={0} max={100} defaultValue={50} onChange={(v) => onChange(selected.id, { feather: v }, 'Mancha: suavidade')} />
          <div className="row" style={{ gap: 6 }}>
            <button className="chip" aria-pressed={selected.mode === 'heal'} onClick={() => onChange(selected.id, { mode: 'heal' }, 'Mancha: modo')}>
              Corrigir
            </button>
            <button className="chip" aria-pressed={selected.mode === 'clone'} onClick={() => onChange(selected.id, { mode: 'clone' }, 'Mancha: modo')}>
              Clonar
            </button>
          </div>
        </div>
      )}
      {spots.length > 0 && !active && !selected && (
        <div className="row quiet" style={{ justifyContent: 'space-between' }}>
          {spots.length} {spots.length === 1 ? 'ponto' : 'pontos'} de retoque
          <button className="btn small" onClick={onClear}>
            Apagar todos
          </button>
        </div>
      )}
    </div>
  )
}
