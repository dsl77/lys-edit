import { useEffect, useState } from 'react'

/** Caixa arrastada sobre a foto para selecionar um objeto. Devolve a caixa em 0..1. */
export function BoxOverlay({ canvas, layout, onBox }: { canvas: HTMLCanvasElement | null; layout?: string; onBox: (b: { x: number; y: number; w: number; h: number }) => void }) {
  const [rect, setRect] = useState<{ left: number; top: number; width: number; height: number }>()
  const [a, setA] = useState<[number, number]>()
  const [b, setB] = useState<[number, number]>()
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
    const r = (e.currentTarget as SVGElement).getBoundingClientRect()
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))]
  }
  const box = a && b ? { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) } : undefined
  return (
    <svg
      className="local-overlay box-pick"
      style={{ left: rect.left, top: rect.top, width: W, height: H }}
      viewBox={`0 0 ${W} ${H}`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        const p = norm(e)
        setA(p)
        setB(p)
      }}
      onPointerMove={(e) => a && setB(norm(e))}
      onPointerUp={() => {
        if (box && box.w > 0.01 && box.h > 0.01) onBox(box)
        setA(undefined)
        setB(undefined)
      }}
    >
      {box && <rect className="pick-box" x={box.x * W} y={box.y * H} width={box.w * W} height={box.h * H} />}
    </svg>
  )
}
