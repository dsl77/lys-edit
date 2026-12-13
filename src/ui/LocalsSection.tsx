import { BoxSelect, Brush, Circle, Eye, EyeOff, FlipHorizontal2, Layers3, MoveVertical, Trash2 } from 'lucide-react'
import { LOCAL_LABELS, MAX_LOCALS, newLocal } from '../core/adjustments'
import type { Adjustments, LocalAdjustment, LocalKind } from '../core/types'
import { Slider } from './controls'

const COLORS = ['#ff6b5a', '#7ee2a8', '#8fd8f7', '#ffd27a']
const ICONS: Record<LocalKind, typeof Brush> = { linear: MoveVertical, radial: Circle, brush: Brush }

/** Painel dos ajustes locais: criar, escolher e ajustar gradientes, radiais e pincéis. */
export function LocalsSection({
  adj,
  selectedId,
  onSelect,
  brush,
  setBrush,
  showMask,
  setShowMask,
  change,
  changeLocal,
  objectPick,
  setObjectPick,
}: {
  adj: Adjustments
  selectedId?: string
  onSelect: (id: string | undefined) => void
  brush: { size: number; erase: boolean }
  setBrush: (b: { size: number; erase: boolean }) => void
  showMask: boolean
  setShowMask: (v: boolean) => void
  change: (label: string, patch: Partial<Adjustments>) => void
  changeLocal: (id: string, patch: Partial<LocalAdjustment>, label: string) => void
  objectPick: boolean
  setObjectPick: (v: boolean) => void
}) {
  const locals = adj.locals ?? []
  const sel = locals.find((l) => l.id === selectedId)
  const add = (kind: LocalKind) => {
    const l = newLocal(kind)
    change(`Novo ajuste local: ${LOCAL_LABELS[kind]}`, { locals: [...locals, l] })
    onSelect(l.id)
    if (kind === 'brush') setShowMask(true)
  }
  // Novo ajuste já na seleção de objeto: arraste uma caixa em volta dele.
  const addObject = () => {
    const l = newLocal('brush')
    change('Novo ajuste local: Objeto', { locals: [...locals, l] })
    onSelect(l.id)
    setShowMask(true)
    setTimeout(() => setObjectPick(true), 0)
  }
  const remove = (id: string) => {
    change('Ajuste local removido', { locals: locals.filter((l) => l.id !== id) })
    onSelect(undefined)
  }
  const set = (key: keyof LocalAdjustment, label: string) => (v: number) => sel && changeLocal(sel.id, { [key]: v }, `${LOCAL_LABELS[sel.kind]}: ${label}`)

  return (
    <details className="section" open>
      <summary>
        <h2>
          <Layers3 size={16} /> Ajustes locais
        </h2>
      </summary>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        {(['linear', 'radial', 'brush'] as const).map((k) => {
          const Icon = ICONS[k]
          return (
            <button key={k} className="btn small" style={{ flex: 1 }} disabled={locals.length >= MAX_LOCALS} onClick={() => add(k)} title={`Novo ${LOCAL_LABELS[k].toLowerCase()}`}>
              <Icon size={14} /> {LOCAL_LABELS[k]}
            </button>
          )
        })}
        <button className="btn small" style={{ flex: 1 }} disabled={locals.length >= MAX_LOCALS} onClick={addObject} aria-label="Novo ajuste por objeto">
          <BoxSelect size={14} /> Objeto
        </button>
      </div>
      {locals.length > 0 && (
        <div className="locals-list">
          {locals.map((l, i) => {
            const Icon = ICONS[l.kind]
            return (
              <button key={l.id} aria-pressed={l.id === selectedId} onClick={() => onSelect(l.id === selectedId ? undefined : l.id)}>
                <span className="dot" style={{ background: COLORS[i] }} />
                <Icon size={14} />
                {LOCAL_LABELS[l.kind]} {i + 1}
                <span className="quiet" style={{ marginLeft: 'auto' }}>
                  {l.exposure ? `${l.exposure > 0 ? '+' : ''}${l.exposure.toFixed(2)} EV` : ''}
                </span>
              </button>
            )
          })}
        </div>
      )}
      {!locals.length && <div className="quiet">Escureça um céu com o gradiente, destaque o rosto com o radial ou pinte só onde quiser. Até {MAX_LOCALS} por foto.</div>}
      {sel && (
        <>
          <div className="row" style={{ flexWrap: 'nowrap' }}>
            <button className="btn small" aria-pressed={showMask} onClick={() => setShowMask(!showMask)} title="Mostra onde o ajuste age">
              {showMask ? <EyeOff size={14} /> : <Eye size={14} />} Máscara
            </button>
            <button className="btn small" aria-pressed={sel.invert} onClick={() => changeLocal(sel.id, { invert: !sel.invert }, 'Inverter máscara')}>
              <FlipHorizontal2 size={14} /> Inverter
            </button>
            <button className="btn small warn" style={{ marginLeft: 'auto' }} onClick={() => remove(sel.id)} aria-label="Remover ajuste local">
              <Trash2 size={14} />
            </button>
          </div>
          {sel.kind === 'brush' && (
            <>
              <div className="row" style={{ flexWrap: 'nowrap' }}>
                <button className="btn small" style={{ flex: 1 }} aria-pressed={!brush.erase} onClick={() => setBrush({ ...brush, erase: false })}>
                  <Brush size={14} /> Pintar
                </button>
                <button className="btn small" style={{ flex: 1 }} aria-pressed={brush.erase} onClick={() => setBrush({ ...brush, erase: true })}>
                  Apagar
                </button>
                <button className="btn small" style={{ flex: 1 }} aria-pressed={objectPick} onClick={() => setObjectPick(!objectPick)}>
                  <BoxSelect size={14} /> Objeto
                </button>
              </div>
              <Slider label="Tamanho do pincel" value={brush.size} min={2} max={100} defaultValue={30} onChange={(v) => setBrush({ ...brush, size: v })} />
            </>
          )}
          {sel.kind !== 'linear' && <Slider label="Suavidade da borda" value={sel.feather} min={0} max={100} defaultValue={sel.kind === 'brush' ? 30 : 50} onChange={set('feather', 'borda')} />}
          <Slider label="Exposição" value={sel.exposure} min={-3} max={3} step={0.05} format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(2)} EV`} onChange={set('exposure', 'exposição')} />
          <Slider label="Contraste" value={sel.contrast} min={-100} max={100} onChange={set('contrast', 'contraste')} />
          <Slider label="Temperatura" track="temp" value={sel.temperature} min={-100} max={100} onChange={set('temperature', 'temperatura')} />
          <Slider label="Matiz (tint)" track="tint" value={sel.tint} min={-100} max={100} onChange={set('tint', 'tint')} />
          <Slider label="Saturação" value={sel.saturation} min={-100} max={100} onChange={set('saturation', 'saturação')} />
          <Slider label="Nitidez" value={sel.sharpen} min={-100} max={100} onChange={set('sharpen', 'nitidez')} />
          <div className="quiet">
            {sel.kind === 'linear'
              ? 'Arraste as pontas na foto: o efeito é pleno na linha contínua e some na tracejada.'
              : sel.kind === 'radial'
                ? 'Arraste o centro para mover e as alças para mudar o tamanho.'
                : objectPick
                  ? 'Arraste uma caixa em volta do objeto: a IA acha o contorno. Depois, pinte ou apague para corrigir.'
                  : 'Pinte sobre a foto ou use Objeto para selecionar com uma caixa. Use Apagar para corrigir.'}
          </div>
        </>
      )}
    </details>
  )
}
