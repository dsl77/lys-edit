import { useEffect } from 'react'

const LIMITS = { left: { v: '--side-w', min: 200, max: 520, def: 260 }, right: { v: '--side-r-w', min: 280, max: 620, def: 336 } } as const
const key = (side: 'left' | 'right') => `lys:painel-${side}`

/** Aplica as larguras guardadas dos painéis (chamado uma vez ao abrir o programa). */
export function restorePanelWidths() {
  for (const side of ['left', 'right'] as const) {
    const w = Number(localStorage.getItem(key(side)))
    if (w) document.documentElement.style.setProperty(LIMITS[side].v, `${w}px`)
  }
}

/**
 * Barra vertical entre o painel e a área da foto: arraste para alargar ou estreitar o painel,
 * como no Lightroom. Clique duplo volta à largura padrão.
 */
export function Splitter({ side }: { side: 'left' | 'right' }) {
  useEffect(restorePanelWidths, [])
  const lim = LIMITS[side]
  const set = (w: number) => {
    const v = Math.round(Math.max(lim.min, Math.min(lim.max, w)))
    document.documentElement.style.setProperty(lim.v, `${v}px`)
    localStorage.setItem(key(side), String(v))
    window.dispatchEvent(new Event('resize'))
  }
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    const panel = (side === 'left' ? el.previousElementSibling : el.nextElementSibling) as HTMLElement | null
    if (!panel) return
    el.setPointerCapture(e.pointerId)
    const x0 = e.clientX
    const w0 = panel.getBoundingClientRect().width
    el.classList.add('dragging')
    const move = (ev: PointerEvent) => set(side === 'left' ? w0 + ev.clientX - x0 : w0 - (ev.clientX - x0))
    const up = () => {
      el.classList.remove('dragging')
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }
  return (
    <div
      className="splitter"
      role="separator"
      aria-orientation="vertical"
      aria-label={side === 'left' ? 'Largura do painel esquerdo' : 'Largura do painel direito'}
      onPointerDown={down}
      onDoubleClick={() => set(lim.def)}
    />
  )
}
