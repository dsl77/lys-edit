import { Activity, Bot, Brush, Crop, Minus, PersonStanding, BoxSelect, Plus, Undo2, Eraser, Trash2, FlipHorizontal2, FlipVertical2, Focus, Glasses, Layers, RotateCcw, RotateCw, SlidersHorizontal, Sparkles } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CURVE_PRESETS, curveFn, curvePairs, type CurveKey } from '../core/curves'
import { applyAspect, aspectOf, ASPECTS, constrainCrop, frameSize, maxCrop } from '../core/geometry'
import { FILTER_THEMES } from '../core/filters'
import type { Adjustments, AreaKind, LiquifyMode, MaskTarget, Preset } from '../core/types'
import { LIQUIFY_MODES } from '../core/liquify'
import { AREA_KINDS } from '../core/areas'
import { MASK_TARGETS } from '../core/faceMask'
import { Slider } from './controls'

type Change = (label: string, patch: Partial<Adjustments>) => void

const CHANNELS: { key: CurveKey; label: string; color: string }[] = [
  { key: 'curve', label: 'RGB', color: '#F7F5EF' },
  { key: 'curveR', label: 'Vermelho', color: '#ef6b6b' },
  { key: 'curveG', label: 'Verde', color: '#6bd68f' },
  { key: 'curveB', label: 'Azul', color: '#6b9bef' },
]

/** Editor de curva: clique para pôr um ponto, arraste para mover, clique duplo para tirar. */
function CurveEditor({ pts, color, onChange }: { pts: number[]; color: string; onChange: (pts: number[]) => void }) {
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<number | null>(null)
  const pairs = curvePairs(pts)
  const fn = useMemo(() => curveFn(pts), [pts])
  const path = useMemo(() => {
    let d = ''
    for (let x = 0; x <= 255; x += 3) d += `${x === 0 ? 'M' : 'L'}${x},${255 - fn(x)}`
    return d + `L255,${255 - fn(255)}`
  }, [fn])
  const at = (e: React.PointerEvent) => {
    const r = svg.current!.getBoundingClientRect()
    return [Math.round(Math.max(0, Math.min(255, ((e.clientX - r.left) / r.width) * 255))), Math.round(Math.max(0, Math.min(255, 255 - ((e.clientY - r.top) / r.height) * 255)))]
  }
  const flat = (ps: [number, number][]) => ps.flatMap((p) => p)
  const down = (e: React.PointerEvent) => {
    const [x, y] = at(e)
    let i = pairs.findIndex((p) => Math.abs(p[0] - x) < 10 && Math.abs(p[1] - y) < 14)
    let next = pairs
    if (i < 0) {
      next = [...pairs, [x, Math.round(fn(x))] as [number, number]].sort((a, b) => a[0] - b[0])
      i = next.findIndex((p) => p[0] === x)
      onChange(flat(next))
    }
    drag.current = i
    svg.current!.setPointerCapture(e.pointerId)
  }
  const move = (e: React.PointerEvent) => {
    const i = drag.current
    if (i === null) return
    const [x, y] = at(e)
    const next = pairs.map((p) => [...p] as [number, number])
    const lo = i > 0 ? next[i - 1][0] + 1 : 0
    const hi = i < next.length - 1 ? next[i + 1][0] - 1 : 255
    next[i] = [i === 0 ? Math.min(x, hi) : i === next.length - 1 ? Math.max(x, lo) : Math.max(lo, Math.min(hi, x)), y]
    onChange(flat(next))
  }
  const dbl = (e: React.MouseEvent) => {
    const r = svg.current!.getBoundingClientRect()
    const x = ((e.clientX - r.left) / r.width) * 255
    const i = pairs.findIndex((p) => Math.abs(p[0] - x) < 10)
    if (i > 0 && i < pairs.length - 1) onChange(flat(pairs.filter((_, j) => j !== i)))
  }
  return (
    <svg
      ref={svg}
      className="curve-editor"
      viewBox="-4 -4 263 263"
      role="img"
      aria-label="Gráfico da curva"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={() => (drag.current = null)}
      onDoubleClick={dbl}
    >
      {[64, 128, 192].map((v) => (
        <g key={v} className="grid">
          <line x1={v} y1={0} x2={v} y2={255} />
          <line x1={0} y1={v} x2={255} y2={v} />
        </g>
      ))}
      <line className="diag" x1={0} y1={255} x2={255} y2={0} />
      <path d={path} stroke={color} />
      {pairs.map(([x, y], i) => (
        <circle key={i} cx={x} cy={255 - y} r={5} fill={color} />
      ))}
    </svg>
  )
}

export function CurvesSection({ adj, change }: { adj: Adjustments; change: Change }) {
  const [ch, setCh] = useState<CurveKey>('curve')
  const info = CHANNELS.find((c) => c.key === ch)!
  return (
    <details className="section">
      <summary>
        <h2>
          <Activity size={16} /> Curvas e níveis
        </h2>
      </summary>
      <div className="seg" role="tablist" aria-label="Canal da curva">
        {CHANNELS.map((c) => (
          <button key={c.key} role="tab" aria-selected={ch === c.key} aria-pressed={ch === c.key} onClick={() => setCh(c.key)} aria-label={`Curva ${c.label}`}>
            {c.label}
          </button>
        ))}
      </div>
      <CurveEditor pts={adj[ch]} color={info.color} onChange={(pts) => change(`Curva ${info.label}`, { [ch]: pts })} />
      <div className="row" style={{ gap: 6 }}>
        <select
          aria-label="Curva pronta"
          value=""
          onChange={(e) => {
            const p = CURVE_PRESETS.find((x) => x.id === e.target.value)
            if (p) change(`Curva: ${p.label}`, { [ch]: [...p.pts] })
          }}
        >
          <option value="">Curva pronta…</option>
          {CURVE_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
        <button className="btn small" onClick={() => change('Curvas redefinidas', { curve: [0, 0, 255, 255], curveR: [0, 0, 255, 255], curveG: [0, 0, 255, 255], curveB: [0, 0, 255, 255] })}>
          Zerar curvas
        </button>
      </div>
      <div className="quiet">Clique na curva para criar um ponto, arraste para mover e clique duas vezes para apagar.</div>
      <h3>Níveis</h3>
      <Slider label="Entrada: preto" value={adj.levelsInBlack} min={0} max={250} onChange={(v) => change('Níveis: entrada preto', { levelsInBlack: Math.min(v, adj.levelsInWhite - 5) })} />
      <Slider label="Entrada: branco" value={adj.levelsInWhite} min={5} max={255} defaultValue={255} onChange={(v) => change('Níveis: entrada branco', { levelsInWhite: Math.max(v, adj.levelsInBlack + 5) })} />
      <Slider label="Meio-tom" value={adj.levelsGamma} min={0.3} max={3} step={0.01} defaultValue={1} format={(v) => v.toFixed(2)} onChange={(v) => change('Níveis: meio-tom', { levelsGamma: v })} />
      <Slider label="Saída: preto" value={adj.levelsOutBlack} min={0} max={250} onChange={(v) => change('Níveis: saída preto', { levelsOutBlack: v })} />
      <Slider label="Saída: branco" value={adj.levelsOutWhite} min={5} max={255} defaultValue={255} onChange={(v) => change('Níveis: saída branco', { levelsOutWhite: v })} />
    </details>
  )
}

export function GradingSection({ adj, change }: { adj: Adjustments; change: Change }) {
  return (
    <details className="section">
      <summary>
        <h2>
          <Layers size={16} /> Gradação de cor
        </h2>
      </summary>
      <Slider label="Sombras: matiz" track="hue" value={adj.splitShadowHue} min={0} max={360} defaultValue={220} format={(v) => `${v}°`} onChange={(v) => change('Gradação: matiz das sombras', { splitShadowHue: v })} />
      <Slider label="Sombras: intensidade" value={adj.splitShadowSat} min={0} max={100} onChange={(v) => change('Gradação: sombras', { splitShadowSat: v })} />
      <Slider label="Meios-tons: matiz" track="hue" value={adj.gradeMidHue} min={0} max={360} defaultValue={30} format={(v) => `${v}°`} onChange={(v) => change('Gradação: matiz dos meios-tons', { gradeMidHue: v })} />
      <Slider label="Meios-tons: intensidade" value={adj.gradeMidSat} min={0} max={100} onChange={(v) => change('Gradação: meios-tons', { gradeMidSat: v })} />
      <Slider label="Altas luzes: matiz" track="hue" value={adj.splitHighlightHue} min={0} max={360} defaultValue={40} format={(v) => `${v}°`} onChange={(v) => change('Gradação: matiz das luzes', { splitHighlightHue: v })} />
      <Slider label="Altas luzes: intensidade" value={adj.splitHighlightSat} min={0} max={100} onChange={(v) => change('Gradação: luzes', { splitHighlightSat: v })} />
      <Slider label="Global: matiz" track="hue" value={adj.gradeGlobalHue} min={0} max={360} defaultValue={30} format={(v) => `${v}°`} onChange={(v) => change('Gradação: matiz global', { gradeGlobalHue: v })} />
      <Slider label="Global: intensidade" value={adj.gradeGlobalSat} min={0} max={100} onChange={(v) => change('Gradação: global', { gradeGlobalSat: v })} />
      <Slider label="Equilíbrio" value={adj.splitBalance} min={-100} max={100} onChange={(v) => change('Gradação: equilíbrio', { splitBalance: v })} />
      <Slider label="Mesclagem" value={adj.gradeBlend} min={0} max={100} defaultValue={50} onChange={(v) => change('Gradação: mesclagem', { gradeBlend: v })} />
    </details>
  )
}

export function DetailSection({ adj, change }: { adj: Adjustments; change: Change }) {
  return (
    <details className="section">
      <summary>
        <h2>
          <Focus size={16} /> Detalhe e ruído
        </h2>
      </summary>
      <Slider label="Textura" value={adj.texture} min={-100} max={100} onChange={(v) => change('Textura', { texture: v })} />
      <Slider label="Clareza" value={adj.clarity} min={-100} max={100} onChange={(v) => change('Clareza', { clarity: v })} />
      <Slider label="Desembaçar" value={adj.dehaze} min={-100} max={100} onChange={(v) => change('Desembaçar', { dehaze: v })} />
      <Slider label="Ruído: luminância" value={adj.noiseLuma} min={0} max={100} onChange={(v) => change('Ruído: luminância', { noiseLuma: v })} />
      <Slider label="Ruído: cor" value={adj.noiseColor} min={0} max={100} onChange={(v) => change('Ruído: cor', { noiseColor: v })} />
      <div className="quiet">Confira a redução de ruído em 100% (tecla Z).</div>
    </details>
  )
}

export function LensSection({ adj, change }: { adj: Adjustments; change: Change }) {
  return (
    <details className="section">
      <summary>
        <h2>
          <Glasses size={16} /> Correção de lente
        </h2>
      </summary>
      <Slider label="Distorção" value={adj.lensDistortion} min={-100} max={100} onChange={(v) => change('Lente: distorção', { lensDistortion: v })} />
      <Slider label="Vinheta da lente" value={adj.lensVignette} min={-100} max={100} onChange={(v) => change('Lente: vinheta', { lensVignette: v })} />
      <Slider label="Aberração cromática" value={adj.lensCA} min={-100} max={100} onChange={(v) => change('Lente: aberração cromática', { lensCA: v })} />
    </details>
  )
}

export function CalibrationSection({ adj, change }: { adj: Adjustments; change: Change }) {
  return (
    <details className="section">
      <summary>
        <h2>
          <SlidersHorizontal size={16} /> Calibração de cores
        </h2>
      </summary>
      <Slider label="Sombras: verde ou magenta" track="tint" value={adj.calShadowTint} min={-100} max={100} onChange={(v) => change('Calibração: sombras', { calShadowTint: v })} />
      <Slider label="Primária vermelha: matiz" value={adj.calRedHue} min={-100} max={100} onChange={(v) => change('Calibração: matiz do vermelho', { calRedHue: v })} />
      <Slider label="Primária vermelha: saturação" value={adj.calRedSat} min={-100} max={100} onChange={(v) => change('Calibração: saturação do vermelho', { calRedSat: v })} />
      <Slider label="Primária verde: matiz" value={adj.calGreenHue} min={-100} max={100} onChange={(v) => change('Calibração: matiz do verde', { calGreenHue: v })} />
      <Slider label="Primária verde: saturação" value={adj.calGreenSat} min={-100} max={100} onChange={(v) => change('Calibração: saturação do verde', { calGreenSat: v })} />
      <Slider label="Primária azul: matiz" value={adj.calBlueHue} min={-100} max={100} onChange={(v) => change('Calibração: matiz do azul', { calBlueHue: v })} />
      <Slider label="Primária azul: saturação" value={adj.calBlueSat} min={-100} max={100} onChange={(v) => change('Calibração: saturação do azul', { calBlueSat: v })} />
    </details>
  )
}

/** Corte e rotação. O retângulo é editado na foto (ferramenta de corte, tecla R). */
export function CropSection({ adj, change, active, setActive, src }: { adj: Adjustments; change: Change; active: boolean; setActive: (v: boolean) => void; src?: { w: number; h: number } }) {
  const fr = src ? frameSize(src.w, src.h, adj.rot90) : undefined
  const setAngle = (deg: number) => {
    if (!fr) return
    const asp = aspectOf(adj.cropAspect, fr.w, fr.h)
    const full = adj.cropW >= 0.999 && adj.cropH >= 0.999 && !adj.angle
    // Ao endireitar, o corte encolhe só o necessário para não sobrar canto vazio.
    const r = full || !adj.angle ? maxCrop(deg, fr.w, fr.h, asp ?? (adj.cropW * fr.w) / (adj.cropH * fr.h)) : constrainCrop({ x: adj.cropX, y: adj.cropY, w: adj.cropW, h: adj.cropH }, deg, fr.w, fr.h)
    const fit = maxCrop(deg, fr.w, fr.h, (adj.cropW * fr.w) / (adj.cropH * fr.h))
    const pick = full ? r : r.w * r.h > fit.w * fit.h * 1.0001 ? fit : r
    change('Endireitar', { angle: deg, cropX: pick.x, cropY: pick.y, cropW: pick.w, cropH: pick.h })
  }
  const rotate = (d: 1 | -1) => {
    const rot90 = (((adj.rot90 + d) % 4) + 4) % 4
    // O quadro troca de orientação: o corte volta ao maior possível na proporção escolhida.
    const f2 = src ? frameSize(src.w, src.h, rot90) : undefined
    const r = f2 && adj.cropAspect !== 'livre' ? maxCrop(0, f2.w, f2.h, aspectOf(adj.cropAspect, f2.w, f2.h)) : { x: 0, y: 0, w: 1, h: 1 }
    change(d > 0 ? 'Girar à direita' : 'Girar à esquerda', { rot90, cropX: r.x, cropY: r.y, cropW: r.w, cropH: r.h, angle: 0 })
  }
  const setAspect = (id: string) => {
    if (!fr) return change('Corte: proporção', { cropAspect: id })
    const r = applyAspect({ x: adj.cropX, y: adj.cropY, w: adj.cropW, h: adj.cropH }, adj.angle, fr.w, fr.h, aspectOf(id, fr.w, fr.h))
    change('Corte: proporção', { cropAspect: id, cropX: r.x, cropY: r.y, cropW: r.w, cropH: r.h })
  }
  return (
    <details className="section" open={active || undefined}>
      <summary>
        <h2>
          <Crop size={16} /> Corte e rotação
        </h2>
      </summary>
      <div className="row" style={{ gap: 6 }}>
        <button className="btn small" aria-pressed={active} onClick={() => setActive(!active)} title="R">
          <Crop size={14} /> {active ? 'Concluir corte' : 'Cortar foto'}
        </button>
        <select aria-label="Proporção do corte" value={adj.cropAspect} onChange={(e) => setAspect(e.target.value)}>
          {ASPECTS.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
      </div>
      <Slider label="Endireitar" value={adj.angle} min={-45} max={45} step={0.1} format={(v) => `${v.toFixed(1)}°`} onChange={setAngle} />
      <div className="row" style={{ gap: 6 }}>
        <button className="btn small" aria-label="Girar à esquerda" onClick={() => rotate(-1)}>
          <RotateCcw size={14} />
        </button>
        <button className="btn small" aria-label="Girar à direita" onClick={() => rotate(1)}>
          <RotateCw size={14} />
        </button>
        <button className="btn small" aria-label="Espelhar na horizontal" aria-pressed={adj.flipH} onClick={() => change('Espelhar na horizontal', { flipH: !adj.flipH })}>
          <FlipVertical2 size={14} />
        </button>
        <button className="btn small" aria-label="Espelhar na vertical" aria-pressed={adj.flipV} onClick={() => change('Espelhar na vertical', { flipV: !adj.flipV })}>
          <FlipHorizontal2 size={14} />
        </button>
        <button className="btn small" onClick={() => change('Corte redefinido', { cropX: 0, cropY: 0, cropW: 1, cropH: 1, angle: 0, rot90: 0, flipH: false, flipV: false, cropAspect: 'original' })}>
          Redefinir corte
        </button>
      </div>
      {active && <div className="quiet">Arraste os cantos ou as bordas para cortar e o meio para mover. Enter ou R conclui; ESC também.</div>}
    </details>
  )
}

/** Moldura do corte sobre a foto (que aparece inteira e já endireitada enquanto corta). */
export function CropOverlay({ box, adj, src, change }: { box: { left: number; top: number; width: number; height: number }; adj: Adjustments; src: { w: number; h: number }; change: Change }) {
  const fr = frameSize(src.w, src.h, adj.rot90)
  const drag = useRef<{ mode: string; x: number; y: number; r: { x: number; y: number; w: number; h: number } } | null>(null)
  const r = { x: adj.cropX, y: adj.cropY, w: adj.cropW, h: adj.cropH }
  const asp = aspectOf(adj.cropAspect, fr.w, fr.h)
  const start = (mode: string) => (e: React.PointerEvent) => {
    e.stopPropagation()
    drag.current = { mode, x: e.clientX, y: e.clientY, r }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  const move = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = (e.clientX - d.x) / box.width
    const dy = (e.clientY - d.y) / box.height
    let { x, y, w, h } = d.r
    if (d.mode === 'move') {
      x = Math.max(0, Math.min(1 - w, x + dx))
      y = Math.max(0, Math.min(1 - h, y + dy))
      const t = { x, y, w, h }
      if (!fitsOk(t)) return
      return change('Corte: posição', { cropX: t.x, cropY: t.y, cropW: t.w, cropH: t.h })
    }
    const m = d.mode
    if (m.includes('w')) {
      x = Math.min(x + w - 0.03, Math.max(0, x + dx))
      w = d.r.x + d.r.w - x
    }
    if (m.includes('e')) w = Math.max(0.03, Math.min(1 - x, w + dx))
    if (m.includes('n')) {
      y = Math.min(y + h - 0.03, Math.max(0, y + dy))
      h = d.r.y + d.r.h - y
    }
    if (m.includes('s')) h = Math.max(0.03, Math.min(1 - y, h + dy))
    if (asp) {
      // Mantém a proporção pelo lado que mais mudou, ancorado no canto oposto.
      const wpx = w * fr.w
      const hpx = h * fr.h
      if (m === 'n' || m === 's' || (m.length === 2 && Math.abs(dy) > Math.abs(dx))) w = (hpx * asp) / fr.w
      else h = wpx / asp / fr.h
      if (m.includes('w')) x = d.r.x + d.r.w - w
      if (m.includes('n')) y = d.r.y + d.r.h - h
      if (x < 0 || y < 0 || x + w > 1.0001 || y + h > 1.0001) return
    }
    const t = { x, y, w, h }
    if (!fitsOk(t)) return
    change('Corte', { cropX: t.x, cropY: t.y, cropW: t.w, cropH: t.h })
  }
  const fitsOk = (t: { x: number; y: number; w: number; h: number }) => {
    const c = constrainCrop(t, adj.angle, fr.w, fr.h)
    return Math.abs(c.w - t.w) < 1e-4 && Math.abs(c.h - t.h) < 1e-4
  }
  const pct = (v: number) => `${v * 100}%`
  return (
    <div className="crop-layer" style={{ left: box.left, top: box.top, width: box.width, height: box.height }} onPointerMove={move} onPointerUp={() => (drag.current = null)}>
      <div className="crop-rect" style={{ left: pct(r.x), top: pct(r.y), width: pct(r.w), height: pct(r.h) }} onPointerDown={start('move')} role="group" aria-label="Área do corte">
        <i className="third v1" />
        <i className="third v2" />
        <i className="third h1" />
        <i className="third h2" />
        {['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((k) => (
          <span key={k} className={`crop-handle ${k}`} onPointerDown={start(k)} />
        ))}
      </div>
    </div>
  )
}

/** Filtros prontos por tema, com prévia ao passar o mouse. */
export function FiltersSection({ onApply, onHover }: { onApply: (p: Preset) => void; onHover: (p?: Preset) => void }) {
  const [theme, setTheme] = useState(() => localStorage.getItem('lys:filtro-tema') ?? FILTER_THEMES[0].id)
  const cur = FILTER_THEMES.find((t) => t.id === theme) ?? FILTER_THEMES[0]
  return (
    <details className="section">
      <summary>
        <h2>
          <Sparkles size={16} /> Filtros
        </h2>
      </summary>
      <div className="row" style={{ gap: 6 }} role="tablist" aria-label="Temas de filtros">
        {FILTER_THEMES.map((t) => (
          <button
            key={t.id}
            className="chip"
            role="tab"
            aria-selected={t.id === cur.id}
            aria-pressed={t.id === cur.id}
            aria-label={`Tema ${t.label}`}
            onClick={() => {
              setTheme(t.id)
              localStorage.setItem('lys:filtro-tema', t.id)
            }}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="filter-grid" onMouseLeave={() => onHover(undefined)}>
        {cur.looks.map((l) => {
          const p: Preset = { id: `filtro:${cur.id}:${l.name}`, name: l.name, adjustments: l.adj }
          return (
            <button key={l.name} className="filter-tile" aria-label={`Filtro ${l.name}`} onMouseEnter={() => onHover(p)} onFocus={() => onHover(p)} onBlur={() => onHover(undefined)} onClick={() => onApply(p)}>
              <span className="filter-swatch" style={{ background: l.swatch }} />
              <span>{l.name}</span>
            </button>
          )
        })}
      </div>
      <div className="quiet">Passe o mouse para ver na foto; clique para aplicar. Desfaça com Ctrl+Z.</div>
    </details>
  )
}

/** Retoque IA: correções automáticas e pincéis de área (remover objeto, tatuagem, roupa, dissolver, recuperar). */
export function AiRetouchSection({
  objectPick,
  setObjectPick,
  adj,
  change,
  hasFaces,
  tool,
  setTool,
  brush,
  setBrush,
  filling,
}: {
  adj: Adjustments
  change: Change
  hasFaces: boolean
  tool?: AreaKind
  setTool: (k?: AreaKind) => void
  brush: { size: number; erase: boolean }
  setBrush: (b: { size: number; erase: boolean }) => void
  filling: boolean
  objectPick: boolean
  setObjectPick: (v: boolean) => void
}) {
  const areas = adj.areas ?? []
  const cur = tool ? areas.find((a) => a.kind === tool) : undefined
  const info = AREA_KINDS.find((k) => k.kind === tool)
  const box = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    if (tool && box.current) box.current.open = true
  }, [tool])
  return (
    <details className="section" ref={box}>
      <summary>
        <h2>
          <Bot size={16} /> Retoque IA
        </h2>
      </summary>
      <Slider label="Olhos vermelhos" value={adj.redEye} min={0} max={100} disabled={!hasFaces} onChange={(v) => change('Olhos vermelhos', { redEye: v })} />
      <Slider label="Reflexo nos óculos" value={adj.glassesGlare} min={0} max={100} disabled={!hasFaces} onChange={(v) => change('Reflexo nos óculos', { glassesGlare: v })} />
      <Slider label="Corrigir foto desfocada" value={adj.deblur} min={0} max={100} onChange={(v) => change('Foto desfocada', { deblur: v })} />
      <Slider label="Restaurar foto antiga" value={adj.restoreOld} min={0} max={100} onChange={(v) => change('Restaurar foto antiga', { restoreOld: v })} />
      <h3>Pincéis de área</h3>
      <div className="area-tools" role="group" aria-label="Pincéis de área">
        {AREA_KINDS.map((k) => {
          const fx = areas.find((a) => a.kind === k.kind)
          const n = (fx?.strokes.length ?? 0) + (fx?.objects?.length ?? 0)
          return (
            <button key={k.kind} className="chip" aria-pressed={tool === k.kind} onClick={() => setTool(tool === k.kind ? undefined : k.kind)}>
              {k.label}
              {n > 0 && <span className="count">{n}</span>}
            </button>
          )
        })}
      </div>
      {tool && (
        <>
          <Slider label="Tamanho do pincel de área" value={brush.size} min={2} max={100} onChange={(v) => setBrush({ ...brush, size: v })} />
          <div className="row">
            <button className="btn small" aria-pressed={brush.erase} onClick={() => setBrush({ ...brush, erase: !brush.erase })}>
              <Eraser size={14} /> {brush.erase ? 'Apagando pincelada' : 'Apagar pincelada'}
            </button>
            <button className="btn small" aria-pressed={objectPick} onClick={() => setObjectPick(!objectPick)}>
              <BoxSelect size={14} /> Selecionar objeto
            </button>
            {cur && (
              <button className="btn small" aria-label="Limpar este pincel" onClick={() => change(`${info?.label}: limpo`, { areas: areas.filter((a) => a.kind !== tool) })}>
                <Trash2 size={14} /> Limpar
              </button>
            )}
          </div>
          {cur && tool !== 'remover' && tool !== 'recuperar' && (
            <Slider label="Força do pincel de área" value={cur.amount} min={0} max={100} defaultValue={info?.amount ?? 100} onChange={(v) => change(`${info?.label}: força`, { areas: areas.map((a) => (a.kind === tool ? { ...a, amount: v } : a)) })} />
          )}
          <div className="quiet">{filling ? 'Preenchendo a área com a textura em volta…' : objectPick ? 'Arraste uma caixa em volta do objeto: a IA acha o contorno dele.' : 'Pinte sobre a foto ou selecione um objeto com uma caixa. ESC desliga o pincel.'}</div>
        </>
      )}
    </details>
  )
}

/**
 * Ajuste manual das máscaras da IA: escolha a máscara (pele, olhos, dentes ou pessoa recortada
 * do fundo) e pinte para somar ou tirar. Enquanto o pincel está ligado, só essa máscara aparece.
 */
export function MaskEditSection({
  adj,
  change,
  tool,
  setTool,
  brush,
  setBrush,
}: {
  adj: Adjustments
  change: Change
  tool?: MaskTarget
  setTool: (k?: MaskTarget) => void
  brush: { size: number; erase: boolean }
  setBrush: (b: { size: number; erase: boolean }) => void
}) {
  const edits = adj.maskEdits ?? []
  const cur = tool ? edits.find((m) => m.target === tool) : undefined
  const info = MASK_TARGETS.find((m) => m.target === tool)
  const box = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    if (tool && box.current) box.current.open = true
  }, [tool])
  return (
    <details className="section" ref={box}>
      <summary>
        <h2>
          <Brush size={16} /> Ajustar máscaras
        </h2>
      </summary>
      <div className="area-tools" role="group" aria-label="Máscara para ajustar">
        {MASK_TARGETS.map((m) => {
          const n = edits.find((e) => e.target === m.target)?.strokes.length ?? 0
          return (
            <button key={m.target} className="chip" aria-label={`Ajustar máscara ${m.label}`} aria-pressed={tool === m.target} onClick={() => setTool(tool === m.target ? undefined : m.target)}>
              {m.label}
              {n > 0 && <span className="count">{n}</span>}
            </button>
          )
        })}
      </div>
      {tool ? (
        <>
          <div className="seg" role="group" aria-label="Modo do pincel de máscara">
            <button className="btn small" aria-pressed={!brush.erase} onClick={() => setBrush({ ...brush, erase: false })}>
              <Plus size={14} /> Somar à máscara
            </button>
            <button className="btn small" aria-pressed={brush.erase} onClick={() => setBrush({ ...brush, erase: true })}>
              <Minus size={14} /> Tirar da máscara
            </button>
          </div>
          <Slider label="Tamanho do pincel de máscara" value={brush.size} min={2} max={100} onChange={(v) => setBrush({ ...brush, size: v })} />
          {cur && cur.strokes.length > 0 && (
            <div className="row">
              <button className="btn small" aria-label="Desfazer última pincelada da máscara" onClick={() => change(`Máscara ${info?.label.toLowerCase()}: desfazer`, { maskEdits: edits.map((m) => (m.target === tool ? { ...m, strokes: m.strokes.slice(0, -1) } : m)) })}>
                <Undo2 size={14} /> Última pincelada
              </button>
              <button className="btn small" aria-label="Voltar à máscara da IA" onClick={() => change(`Máscara ${info?.label.toLowerCase()}: da IA`, { maskEdits: edits.filter((m) => m.target !== tool) })}>
                <Trash2 size={14} /> Voltar à da IA
              </button>
            </div>
          )}
          <div className="quiet">Só a máscara escolhida aparece colorida; o resto escurece. Pinte para somar ou tirar. X troca o modo, ESC desliga o pincel.</div>
        </>
      ) : (
        <div className="quiet">Corrija à mão onde a IA errou: pele do retoque, olhos, dentes ou a pessoa recortada para a troca de fundo.</div>
      )}
    </details>
  )
}

/**
 * Editor de corpo: pincel de liquidificar. Empurrar arrasta o contorno junto com o mouse;
 * afinar e engordar puxam para dentro ou para fora; restaurar devolve ao original onde passar.
 */
export function BodySection({
  adj,
  change,
  tool,
  setTool,
  brush,
  setBrush,
}: {
  adj: Adjustments
  change: Change
  tool?: LiquifyMode
  setTool: (k?: LiquifyMode) => void
  brush: { size: number; strength: number }
  setBrush: (b: { size: number; strength: number }) => void
}) {
  const strokes = adj.liquify ?? []
  const box = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    if (tool && box.current) box.current.open = true
  }, [tool])
  return (
    <details className="section" ref={box}>
      <summary>
        <h2>
          <PersonStanding size={16} /> Editor de corpo
        </h2>
      </summary>
      <div className="area-tools" role="group" aria-label="Pincel do editor de corpo">
        {LIQUIFY_MODES.map((m) => (
          <button key={m.mode} className="chip" aria-label={`Corpo: ${m.label}`} aria-pressed={tool === m.mode} onClick={() => setTool(tool === m.mode ? undefined : m.mode)}>
            {m.label}
          </button>
        ))}
      </div>
      {tool && (
        <>
          <Slider label="Tamanho do pincel de corpo" value={brush.size} min={5} max={100} onChange={(v) => setBrush({ ...brush, size: v })} />
          <Slider label="Força do pincel de corpo" value={brush.strength} min={5} max={100} onChange={(v) => setBrush({ ...brush, strength: v })} />
        </>
      )}
      {strokes.length > 0 && (
        <div className="row">
          <button className="btn small" aria-label="Desfazer última pincelada de corpo" onClick={() => change('Corpo: desfazer pincelada', { liquify: strokes.slice(0, -1) })}>
            <Undo2 size={14} /> Última pincelada
          </button>
          <button className="btn small" aria-label="Zerar editor de corpo" onClick={() => change('Corpo: zerado', { liquify: [] })}>
            <Trash2 size={14} /> Zerar corpo
          </button>
        </div>
      )}
      <div className="quiet">
        {tool
          ? 'Use um pincel maior que a área e passadas curtas. Empurrar: arraste o contorno para onde ele deve ir. ESC desliga o pincel.'
          : 'Afine cintura, braços e rosto ou ajuste contornos com um pincel de liquidificar. Antes (Y) mostra o original.'}
      </div>
    </details>
  )
}
