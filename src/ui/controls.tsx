import { useEffect, useRef } from 'react'

export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  defaultValue = 0,
  format,
  disabled,
  track,
}: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  onChange: (v: number) => void
  defaultValue?: number
  format?: (v: number) => string
  disabled?: boolean
  /** Trilho colorido: matiz, temperatura ou tint. */
  track?: 'hue' | 'temp' | 'tint'
}) {
  const id = `s-${label.replace(/\W+/g, '-')}-${min}-${max}`
  // O trecho aceso vai do ponto neutro até o valor atual.
  const pos = (v: number) => `${(((Math.max(min, Math.min(max, v)) - min) / (max - min)) * 100).toFixed(2)}%`
  const origin = Math.max(min, Math.min(max, defaultValue))
  const [a, b] = value < origin ? [pos(value), pos(origin)] : [pos(origin), pos(value)]
  return (
    <div className="slider" onDoubleClick={() => !disabled && onChange(defaultValue)} title="Clique duplo volta ao padrão" style={disabled ? { opacity: 0.45 } : undefined}>
      <label htmlFor={id}>{label}</label>
      <output htmlFor={id} className={value === defaultValue ? 'zero' : undefined} onClick={() => !disabled && onChange(defaultValue)}>
        {format ? format(value) : value > 0 && min < 0 ? `+${value}` : value}
      </output>
      <input id={id} type="range" min={min} max={max} step={step} value={value} disabled={disabled} className={track} style={{ ['--a' as string]: a, ['--b' as string]: b }} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  )
}

export function Histogram({ data }: { data?: { r: Uint32Array; g: Uint32Array; b: Uint32Array; l: Uint32Array } }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current
    if (!c || !data) return
    const w = (c.width = 512)
    const h = (c.height = 180)
    const ctx = c.getContext('2d')!
    ctx.clearRect(0, 0, w, h)
    // ignora os extremos ao escalar, para que recortes não achatem o gráfico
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
  }, [data])
  return <canvas ref={ref} className="histogram" role="img" aria-label="Histograma RGB" />
}
