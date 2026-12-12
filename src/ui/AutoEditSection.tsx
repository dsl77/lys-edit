import { Brain, Sparkles, Trash2, Undo2, X } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import type { CatalogApi } from '../App'
import { cloneAdjustments } from '../core/adjustments'
import { autoEditBatch, learnFromAssets, type Control } from '../core/autoEdit'
import { pushHistory } from '../core/history'
import { AUTO_LABEL, describeStyle, isUserEdited, loadStyles, saveStyles, type StyleProfile } from '../core/style'
import type { Adjustments, AssetMeta } from '../core/types'
import { Slider } from './controls'

const MIN_SAMPLES = 5

interface Prefs {
  styleId: string
  strength: number
  retouch: boolean
  consistent: boolean
  redoEdited: boolean
}

function loadPrefs(): Prefs {
  const base: Prefs = { styleId: '', strength: 100, retouch: true, consistent: true, redoEdited: false }
  try {
    return { ...base, ...JSON.parse(localStorage.getItem('lys:auto-lote') ?? '{}') }
  } catch {
    return base
  }
}

/** O último lote pode ser desfeito mesmo depois de trocar de tela (só na memória). */
let lastBatch: Map<string, Adjustments> | undefined

type Busy = { kind: 'aprendendo' | 'editando'; done: number; total: number }

/** Edição automática em lote: aprende o estilo das fotos que você editou e aplica nas demais. */
export function AutoEditSection({ api, targets }: { api: CatalogApi; targets: AssetMeta[] }) {
  const { assets, selection, updateMany, notify } = api
  const [styles, setStylesState] = useState<StyleProfile[]>(loadStyles)
  const [prefs, setPrefsState] = useState<Prefs>(loadPrefs)
  const [busy, setBusy] = useState<Busy>()
  const [learning, setLearning] = useState(false)
  const [name, setName] = useState('')
  const [fromSelection, setFromSelection] = useState(false)
  const [undoable, setUndoableState] = useState<Map<string, Adjustments> | undefined>(() => lastBatch)
  const setUndoable = (m: Map<string, Adjustments> | undefined) => {
    lastBatch = m
    setUndoableState(m)
  }
  const ctl = useRef<Control>({ cancelled: false })

  const setStyles = (list: StyleProfile[]) => {
    setStylesState(list)
    saveStyles(list)
  }
  const setPref = <K extends keyof Prefs>(k: K, v: Prefs[K]) => {
    const next = { ...prefs, [k]: v }
    setPrefsState(next)
    localStorage.setItem('lys:auto-lote', JSON.stringify(next))
  }

  const style = styles.find((s) => s.id === prefs.styleId)
  const edited = useMemo(() => assets.filter((a) => a.flag !== 'reject' && isUserEdited(a)), [assets])
  const editedSel = useMemo(() => edited.filter((a) => selection.has(a.id)), [edited, selection])
  const learnSet = fromSelection ? editedSel : edited
  const toEdit = useMemo(() => (prefs.redoEdited ? targets : targets.filter((a) => !isUserEdited(a))), [targets, prefs.redoEdited])
  const skipped = targets.length - toEdit.length

  const learn = async () => {
    if (learnSet.length < MIN_SAMPLES) return
    ctl.current = { cancelled: false }
    setBusy({ kind: 'aprendendo', done: 0, total: learnSet.length })
    const nm = name.trim() || `Meu estilo ${styles.length + 1}`
    const profile = await learnFromAssets(nm, learnSet, (done, total) => setBusy({ kind: 'aprendendo', done, total }), ctl.current)
    setBusy(undefined)
    if (!profile) return
    setStyles([...styles, profile])
    setPref('styleId', profile.id)
    setLearning(false)
    setName('')
    notify(`Estilo "${profile.name}" aprendido com ${profile.samples} fotos.`)
  }

  const run = async () => {
    if (!toEdit.length) return
    ctl.current = { cancelled: false }
    const before = new Map(toEdit.map((a) => [a.id, cloneAdjustments(a.adjustments)]))
    setBusy({ kind: 'editando', done: 0, total: toEdit.length })
    const label = style ? `${AUTO_LABEL}: ${style.name}` : AUTO_LABEL
    const n = await autoEditBatch(
      toEdit,
      style,
      { strength: prefs.strength, retouch: prefs.retouch, consistent: prefs.consistent },
      (done, total) => setBusy({ kind: 'editando', done, total }),
      (results) => {
        const byId = new Map(results.map((r) => [r.id, r.adjustments]))
        updateMany(byId.keys(), (a) => pushHistory(a, label, byId.get(a.id)!))
      },
      ctl.current,
    )
    setBusy(undefined)
    if (!n) return
    setUndoable(before)
    notify(`${n} ${n === 1 ? 'foto editada' : 'fotos editadas'} automaticamente${style ? ` no estilo "${style.name}"` : ''}.`)
  }

  const undoBatch = () => {
    if (!undoable) return
    updateMany(undoable.keys(), (a) => pushHistory(a, 'Lote automático desfeito', undoable.get(a.id)!))
    notify(`Edição automática desfeita em ${undoable.size} fotos.`)
    setUndoable(undefined)
  }

  const remove = (id: string) => {
    setStyles(styles.filter((s) => s.id !== id))
    if (prefs.styleId === id) setPref('styleId', '')
  }

  const pct = busy ? Math.round((busy.done / Math.max(1, busy.total)) * 100) : 0

  return (
    <section className="auto-edit" aria-label="Edição automática">
      <h3>
        <Sparkles size={13} /> Edição automática
      </h3>
      <p className="quiet" style={{ margin: 0 }}>
        Cada foto recebe a própria correção de luz e cor e, por cima, o seu estilo aprendido. Tudo roda no aparelho, a partir das miniaturas, sem criar arquivos.
      </p>

      <div className="style-list" role="radiogroup" aria-label="Estilo">
        <button className="style-card" role="radio" aria-checked={!style} onClick={() => setPref('styleId', '')}>
          <strong>Só correção automática</strong>
          <span className="quiet">Exposição, balanço de branco e recuperação de luzes, foto a foto.</span>
        </button>
        {styles.map((s) => (
          <div key={s.id} className="style-card" role="radio" tabIndex={0} aria-checked={style?.id === s.id} onClick={() => setPref('styleId', s.id)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setPref('styleId', s.id)}>
            <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
              <strong>
                <Brain size={13} /> {s.name}
              </strong>
              <button
                className="icon-btn"
                aria-label={`Apagar o estilo ${s.name}`}
                title="Apagar estilo"
                onClick={(e) => {
                  e.stopPropagation()
                  remove(s.id)
                }}
              >
                <Trash2 size={13} />
              </button>
            </div>
            <span className="quiet">
              {s.samples} fotos{s.portraitSamples ? `, ${s.portraitSamples} com rosto` : ''} · {s.spread > 45 ? 'edições variadas' : 'estilo consistente'}
            </span>
            <span className="style-traits">{describeStyle(s).join(' · ')}</span>
          </div>
        ))}
        {!learning && (
          <button className="style-card add" onClick={() => setLearning(true)} disabled={!!busy}>
            <strong>
              <Brain size={13} /> Aprender meu estilo
            </strong>
            <span className="quiet">A partir das fotos que você já editou ({edited.length}).</span>
          </button>
        )}
      </div>

      {learning && (
        <div className="learn-box">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <strong>Aprender um estilo</strong>
            <button className="icon-btn" aria-label="Fechar" onClick={() => setLearning(false)}>
              <X size={14} />
            </button>
          </div>
          <div className="field">
            <label htmlFor="style-name">Nome do estilo</label>
            <input id="style-name" type="text" placeholder="Ex.: Casamento claro" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="row">
            <button className="chip" aria-pressed={!fromSelection} onClick={() => setFromSelection(false)}>
              Todas as editadas ({edited.length})
            </button>
            <button className="chip" aria-pressed={fromSelection} onClick={() => setFromSelection(true)}>
              Editadas e selecionadas ({editedSel.length})
            </button>
          </div>
          <span className="quiet">
            {learnSet.length < MIN_SAMPLES
              ? `Edite pelo menos ${MIN_SAMPLES} fotos no editor para o NORVA Pro aprender. Quanto mais variadas as cenas, melhor.`
              : learnSet.length < 30
                ? 'Já dá para aprender. Com 30 fotos ou mais, de cenas diferentes, o estilo fica mais fiel.'
                : 'Boa quantidade de exemplos.'}
          </span>
          <button className="btn primary" disabled={learnSet.length < MIN_SAMPLES || !!busy} onClick={learn}>
            <Brain size={15} /> Aprender com {learnSet.length} fotos
          </button>
        </div>
      )}

      <div className="auto-opts">
        <div style={{ flex: '1 1 220px' }}>
          <Slider label="Intensidade do estilo" value={prefs.strength} min={0} max={100} defaultValue={100} onChange={(v) => setPref('strength', v)} format={(v) => `${v}%`} disabled={!style} />
        </div>
        <label className="row quiet">
          <input type="checkbox" checked={prefs.consistent} onChange={(e) => setPref('consistent', e.target.checked)} /> Mesma luz em fotos da mesma sequência
        </label>
        <label className="row quiet">
          <input type="checkbox" checked={prefs.retouch} onChange={(e) => setPref('retouch', e.target.checked)} disabled={!style?.portraitSamples} /> Retoque de pele e olhos nos retratos
        </label>
        <label className="row quiet">
          <input type="checkbox" checked={prefs.redoEdited} onChange={(e) => setPref('redoEdited', e.target.checked)} /> Refazer fotos que eu já editei
        </label>
      </div>

      {busy ? (
        <div className="col" style={{ gap: 8 }}>
          <div className="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div style={{ width: `${pct}%` }} />
          </div>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span>
              {busy.kind === 'aprendendo' ? 'Aprendendo' : 'Editando'}: {busy.done} de {busy.total}
            </span>
            <button className="btn warn small" onClick={() => (ctl.current.cancelled = true)}>
              Cancelar
            </button>
          </div>
        </div>
      ) : (
        <div className="row">
          <button className="btn magic" disabled={!toEdit.length} onClick={run}>
            <Sparkles size={16} /> Editar {toEdit.length} {toEdit.length === 1 ? 'foto' : 'fotos'} automaticamente
          </button>
          {undoable && (
            <button className="btn" onClick={undoBatch}>
              <Undo2 size={15} /> Desfazer este lote
            </button>
          )}
          {skipped > 0 && <span className="quiet">{skipped} já editadas por você ficam como estão.</span>}
        </div>
      )}
    </section>
  )
}
