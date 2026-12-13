import { Aperture, Blend, Bookmark, ChevronLeft, ChevronRight, Copy, GitBranch, History, Info, Loader2, Palette, ScanFace, Smile, SplitSquareHorizontal, Sun, TriangleAlert, Wand2, Image as ImageIcon, Printer, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CatalogApi } from '../App'
import { ADJUSTMENT_GROUPS, applyPartial, defaultAdjustments, GROUP_LABELS, pickGroups, type AdjustmentGroup } from '../core/adjustments'
import { canRedo, canUndo, jumpHistory, pushHistory, redo, undo } from '../core/history'
import { Renderer } from '../core/renderer'
import { autoAdjust, faceLuma } from '../core/auto'
import { mainFaces } from '../core/faces'
import { loadBackground, loadExtras, loadIntoRenderer } from '../core/source'
import { saveBackground } from '../core/catalog'
import { buildLocalMask } from '../core/localMask'
import { LocalOverlay } from './LocalOverlay'
import { LocalsSection } from './LocalsSection'
import { SpotOverlay, SpotsSection } from './SpotOverlay'
import { newSpot, pickSource } from '../core/spots'
import type { Spot } from '../core/types'
import { HSL_BANDS, type Adjustments, type AssetMeta, type LocalAdjustment } from '../core/types'
import { Slider } from './controls'
import { Scopes } from './Scopes'
import { CameraProfileField } from './CameraProfile'
import { iccProofLut, PROOFS, proofById } from '../core/proof'
import { parseIcc } from '../core/icc'
import { addIcc, listIcc, removeIcc, type StoredIcc } from '../core/catalog'
import type { ScopeData, ScopeKind } from '../core/scopes'
import { useThumb } from './useThumb'

const PREVIEW_MAX = 2560

function StripItem({ asset, active, selected, onClick }: { asset: AssetMeta; active: boolean; selected: boolean; onClick: (e: React.MouseEvent) => void }) {
  const url = useThumb(asset.id)
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [active])
  return (
    <button ref={ref} className={`${active ? 'active' : ''} ${selected ? 'selected' : ''}`} onClick={onClick} aria-label={asset.name} aria-pressed={selected}>
      {url && <img src={url} alt="" />}
    </button>
  )
}

export function EditorView({ api }: { api: CatalogApi }) {
  const { assets, activeId, setActiveId, update, updateMany, selection, setSelection, notify, mode, presets, setPresets } = api
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const rendererRef = useRef<Renderer | null>(null)
  const [ready, setReady] = useState(false)
  const [developing, setDeveloping] = useState(false)
  const [error, setError] = useState<string>()
  const [before, setBefore] = useState(false)
  const [showMask, setShowMask] = useState(false)
  const [scope, setScope] = useState<ScopeData>()
  const [scopeKind, setScopeKindState] = useState<ScopeKind>(() => (localStorage.getItem('lys:escopo') as ScopeKind) || 'histograma')
  const setScopeKind = (k: ScopeKind) => {
    setScopeKindState(k)
    localStorage.setItem('lys:escopo', k)
  }
  const [clip, setClip] = useState(false)
  const [proofOn, setProofOn] = useState(false)
  const [proofId, setProofIdState] = useState<string>(() => localStorage.getItem('lys:prova') ?? 'brilhante')
  const setProofId = (v: string) => {
    setProofIdState(v)
    localStorage.setItem('lys:prova', v)
  }
  const [proofWarn, setProofWarn] = useState(false)
  const [iccList, setIccList] = useState<StoredIcc[]>([])
  const [proofIntent, setProofIntent] = useState(() => (localStorage.getItem('lys:prova-intencao') === '0' ? 0 : 1))
  const [proofPaper, setProofPaper] = useState(() => localStorage.getItem('lys:prova-papel') === '1')
  const [lutKey, setLutKey] = useState('')
  const iccInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (proofOn) void listIcc().then(setIccList)
  }, [proofOn])
  const icc = proofId.startsWith('icc:') ? iccList.find((x) => `icc:${x.id}` === proofId) : undefined
  const wantKey = icc ? `${icc.id}|${proofIntent}|${proofPaper}` : ''
  // A tabela do perfil é montada uma vez por perfil, intenção e papel, e fica só na memória.
  useEffect(() => {
    const r = rendererRef.current
    if (!proofOn || !icc || !r || !ready || wantKey === lutKey) return
    try {
      r.setProofLut(iccProofLut(icc, proofIntent, proofPaper), 33)
      setLutKey(wantKey)
    } catch (e) {
      notify(`Não foi possível usar este perfil: ${(e as Error).message}`)
      setProofId('brilhante')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proofOn, icc, wantKey, lutKey, ready])
  const proof = useMemo(() => {
    if (!proofOn) return undefined
    if (proofId.startsWith('icc:')) {
      if (!icc || lutKey !== wantKey) return undefined
      return { white: [1, 1, 1] as [number, number, number], black: 0, sat: 1, warn: proofWarn, icc: true }
    }
    const c = proofById(proofId)
    return { white: c.white, black: c.black, sat: c.sat, warn: proofWarn }
  }, [proofOn, proofId, proofWarn, icc, lutKey, wantKey])
  const loadIcc = async (file: File) => {
    try {
      const data = await file.arrayBuffer()
      const p = parseIcc(data, file.name.replace(/\.(icc|icm)$/i, ''))
      p.toLab(1)
      p.fromLab(1)
      const item = { id: `${Date.now().toString(36)}-${data.byteLength}`, name: p.name, data }
      await addIcc(item)
      setIccList(await listIcc())
      setProofId(`icc:${item.id}`)
      notify(`Perfil "${p.name}" carregado.`)
    } catch (e) {
      notify(`Não foi possível ler o perfil: ${(e as Error).message}`)
    }
  }
  const [hslTab, setHslTab] = useState<'hslHue' | 'hslSat' | 'hslLum'>('hslHue')
  const [onlyPicks, setOnlyPicks] = useState(() => assets.some((a) => a.flag === 'pick'))
  const [clipboard, setClipboard] = useState<Partial<Adjustments>>()
  const [syncGroups, setSyncGroups] = useState<AdjustmentGroup[]>(Object.keys(ADJUSTMENT_GROUPS) as AdjustmentGroup[])
  const [renderMs, setRenderMs] = useState<number>()
  const [maskTick, setMaskTick] = useState(0)
  const [localId, setLocalId] = useState<string>()
  const [spotTool, setSpotTool] = useState(false)
  const [spotSize, setSpotSize] = useState(0.015)
  const [spotMode, setSpotMode] = useState<Spot['mode']>('heal')
  const [spotId, setSpotId] = useState<string>()
  const [brush, setBrush] = useState({ size: 30, erase: false })
  const [showLocal, setShowLocal] = useState(false)
  const [cutting, setCutting] = useState(false)
  const personFor = useRef<string | undefined>(undefined)
  const bgFileRef = useRef<HTMLInputElement>(null)

  const strip = useMemo(
    () => [...assets].filter((a) => !onlyPicks || a.flag === 'pick' || a.id === activeId).sort((a, b) => a.capturedAt - b.capturedAt || a.name.localeCompare(b.name)),
    [assets, onlyPicks, activeId],
  )
  const asset = assets.find((a) => a.id === activeId) ?? strip[0]
  const adj = asset?.adjustments

  // Máscaras dos ajustes locais: só são redesenhadas quando a geometria muda
  // (mexer na exposição de um ajuste local não refaz a máscara).
  const localKey = JSON.stringify((adj?.locals ?? []).map((l) => [l.kind, l.x1, l.y1, l.x2, l.y2, l.rx, l.ry, l.feather, l.invert, l.strokes]))
  const localsRef = useRef(adj?.locals)
  localsRef.current = adj?.locals
  useEffect(() => {
    const r = rendererRef.current
    if (!ready || !r) return
    const ls = localsRef.current ?? []
    r.setLocalMask(buildLocalMask(ls, r.width, r.height), ls.length)
  }, [ready, localKey])


  // Cria o renderizador uma vez.
  useEffect(() => {
    if (!canvasRef.current) return
    try {
      rendererRef.current = new Renderer(canvasRef.current, { p3: window.matchMedia?.('(color-gamut: p3)').matches })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
    return () => {
      rendererRef.current?.dispose()
      rendererRef.current = null
    }
  }, [])

  // Carrega o original da foto ativa.
  useEffect(() => {
    if (!asset) return
    let alive = true
    setReady(false)
    setError(undefined)
    const r = rendererRef.current
    if (!r) return
    personFor.current = (asset.adjustments.bgBlur ?? 0) > 0 || (asset.adjustments.bgMode ?? 'none') !== 'none' ? asset.id : undefined
    setDeveloping(false)
    loadIntoRenderer(r, asset, PREVIEW_MAX, () => alive, () => {
      // Prévia embutida já na tela: dá para olhar e ajustar enquanto o RAW revela.
      setDeveloping(true)
      setReady(true)
    })
      .then(() => {
        if (!alive) return
        setDeveloping(false)
        setReady(true)
        setMaskTick((t) => t + 1)
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asset?.id, asset?.adjustments.cameraProfile])

  // Renderiza a cada mudança, no máximo uma vez por quadro.
  useEffect(() => {
    const r = rendererRef.current
    if (!ready || !r || !adj) return
    const id = requestAnimationFrame(() => {
      const t0 = performance.now()
      r.render(before ? defaultAdjustments() : adj, { showMask, showLocal: showLocal && !!localId, clip, proof })
      setRenderMs(performance.now() - t0)
    })
    // Os escopos leem a imagem de volta da GPU: só depois que o controle para de mexer,
    // e sem o aviso de recorte pintado por cima (renderiza limpo, lê e volta).
    const h = mode === 'simples'
      ? 0
      : window.setTimeout(() => {
          const opts = { showMask, showLocal: showLocal && !!localId, proof: proof && { ...proof, warn: false } }
          if (clip || proof?.warn) r.render(before ? defaultAdjustments() : adj, opts)
          setScope(r.scope(scopeKind, 8))
          if (clip || proof?.warn) r.render(before ? defaultAdjustments() : adj, { ...opts, clip, proof })
        }, 160)
    return () => {
      cancelAnimationFrame(id)
      window.clearTimeout(h)
    }
  }, [ready, adj, before, showMask, maskTick, showLocal, localId, localKey, clip, proof, scopeKind, mode])

  // Recorte de pessoa sob demanda: só quando o desfoque de fundo sai do zero.
  const wantsPerson = (adj?.bgBlur ?? 0) > 0 || (adj?.bgMode ?? 'none') !== 'none'
  // Imagem da troca de fundo: carrega quando muda (decodifica uma vez só).
  const bgImageId = adj?.bgMode === 'imagem' ? adj.bgImage : undefined
  useEffect(() => {
    const r = rendererRef.current
    if (!ready || !r) return
    let alive = true
    loadBackground(r, bgImageId, () => alive).then(() => alive && setMaskTick((t) => t + 1))
    return () => {
      alive = false
    }
  }, [ready, bgImageId])
  const pickBackground = async (file: File | undefined) => {
    if (!file) return
    try {
      const id = await saveBackground(file)
      change('Fundo: imagem', { bgMode: 'imagem', bgImage: id })
    } catch {
      notify('Não foi possível ler essa imagem.')
    }
  }
  useEffect(() => {
    const r = rendererRef.current
    if (!ready || !r || !asset || !wantsPerson || personFor.current === asset.id) return
    personFor.current = asset.id
    let alive = true
    setCutting(true)
    loadExtras(r, asset, () => alive, true).finally(() => {
      if (!alive) return
      setCutting(false)
      setMaskTick((t) => t + 1)
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, wantsPerson, asset?.id])

  const change = useCallback(
    (label: string, patch: Partial<Adjustments>) => {
      if (!asset) return
      update(asset.id, (a) => pushHistory(a, label, applyPartial(a.adjustments, patch)))
    },
    [asset, update],
  )

  const faces = mainFaces(asset?.faces)
  const hasFaces = faces.length > 0

  // Ajuste automático calculado sobre a imagem revelada, sem ajustes, e expondo pela pele quando há rosto.
  const runAuto = () => {
    const r = rendererRef.current
    if (!r || !ready || !asset) return
    r.render(defaultAdjustments())
    const px = r.pixels()
    const main = faces.reduce<(typeof faces)[number] | undefined>((a, b) => (!a || b.box[2] * b.box[3] > a.box[2] * a.box[3] ? b : a), undefined)
    const fl = main ? faceLuma(px, main.box, true) : undefined
    change('Automático', autoAdjust(px, fl))
    notify(main ? 'Ajuste automático feito com base na pele do rosto.' : 'Ajuste automático aplicado.')
  }

  const selectedLocal = adj?.locals?.find((l) => l.id === localId)
  const changeLocal = (id: string, patch: Partial<LocalAdjustment>, label: string) => {
    if (!adj) return
    change(label, { locals: adj.locals.map((l) => (l.id === id ? { ...l, ...patch } : l)) })
  }

  const spots = adj?.spots ?? []
  const selectedSpot = spots.find((p) => p.id === spotId)
  const changeSpot = (id: string, patch: Partial<Spot>, label = 'Mancha: posição') => change(label, { spots: spots.map((p) => (p.id === id ? { ...p, ...patch } : p)) })
  const removeSpot = (id: string) => {
    change('Mancha apagada', { spots: spots.filter((p) => p.id !== id) })
    setSpotId(undefined)
  }
  const addSpot = (x: number, y: number) => {
    const r = rendererRef.current
    const sp = newSpot(x, y, spotSize, spotMode)
    if (r) Object.assign(sp, pickSource({ data: r.readback(), width: r.width, height: r.height, flipY: true }, x, y, spotSize))
    change(spotMode === 'heal' ? 'Mancha corrigida' : 'Mancha clonada', { spots: [...spots, sp] })
    setSpotId(sp.id)
  }
  const toggleSpotTool = (v: boolean) => {
    setSpotTool(v)
    if (v) setLocalId(undefined)
    else setSpotId(undefined)
  }

  const setArr = (key: 'hslHue' | 'hslSat' | 'hslLum', i: number, v: number) => {
    if (!adj) return
    const arr = [...adj[key]]
    arr[i] = v
    change(`HSL ${HSL_BANDS[i]}`, { [key]: arr })
  }

  const syncTargets = [...selection].filter((id) => id !== asset?.id)
  const syncToSelection = () => {
    if (!asset || !syncTargets.length) return
    const patch = pickGroups(asset.adjustments, syncGroups)
    updateMany(syncTargets, (a) => pushHistory(a, 'Sincronizado', applyPartial(a.adjustments, patch)))
    notify(`Ajustes sincronizados em ${syncTargets.length} fotos.`)
  }

  const savePreset = () => {
    if (!asset) return
    const name = window.prompt('Nome do preset:', `Preset ${presets.length + 1}`)
    if (!name) return
    setPresets([...presets, { id: crypto.randomUUID(), name, adjustments: pickGroups(asset.adjustments, syncGroups) }])
    notify(`Preset "${name}" salvo.`)
  }

  const saveVersion = () => {
    if (!asset) return
    const name = window.prompt('Nome da versão:', `Versão ${asset.versions.length + 1}`)
    if (!name) return
    update(asset.id, (a) => ({ ...a, versions: [...a.versions, { id: crypto.randomUUID(), name, adjustments: a.adjustments, createdAt: Date.now() }] }))
  }

  const step = (d: number) => {
    const i = strip.findIndex((a) => a.id === asset?.id)
    const next = strip[Math.max(0, Math.min(strip.length - 1, i + d))]
    if (next) {
      setActiveId(next.id)
      setSelection(new Set([next.id]))
    }
  }

  // Atalhos do editor.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (!asset || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
      const k = e.key.toLowerCase()
      const mod = e.ctrlKey || e.metaKey
      if (mod && k === 'z' && !e.shiftKey) update(asset.id, undo)
      else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) update(asset.id, redo)
      else if (mod && e.shiftKey && k === 'c') {
        setClipboard(pickGroups(asset.adjustments, syncGroups))
        notify('Ajustes copiados.')
      } else if (mod && e.shiftKey && k === 'v' && clipboard) change('Ajustes colados', clipboard)
      else if (!mod && k === 'y') setBefore(true)
      else if (!mod && k === 'arrowright') step(1)
      else if (!mod && k === 'arrowleft') step(-1)
      else if (!mod && k === 'm') setShowMask((v) => !v)
      else if (!mod && k === 'j') setClip((v) => !v)
      else if (!mod && k === 's') setProofOn((v) => !v)
      else if (!mod && k === 'h') toggleSpotTool(!spotTool)
      else if (k === 'escape' && (spotTool || spotId)) {
        // ESC desliga o pincel de manchas e solta a mancha selecionada.
        toggleSpotTool(false)
        setSpotId(undefined)
      }
      else if (!mod && k === 'a') runAuto()
      else return
      e.preventDefault()
    }
    const up = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'y') setBefore(false)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  })

  const clickStrip = (a: AssetMeta, e: React.MouseEvent) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      const next = new Set(selection)
      if (asset) next.add(asset.id)
      if (next.has(a.id) && a.id !== asset?.id) next.delete(a.id)
      else next.add(a.id)
      setSelection(next)
    } else {
      setActiveId(a.id)
      setSelection(new Set([a.id]))
    }
  }

  if (!asset || !adj)
    return (
      <div className="glass empty">
        <h2>Nenhuma foto para editar</h2>
        <button className="btn primary" onClick={() => api.go('importar')}>
          Importar fotos
        </button>
      </div>
    )

  const simple = mode === 'simples'
  const tech = mode === 'tecnico'
  const fmtEv = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(2)} EV`

  return (
    <div className="workspace">
      <aside className="glass panel side" aria-label="Histórico, versões e presets">
        <h3>
          <History size={13} /> Histórico
        </h3>
        <div className="row">
          <button className="btn small" disabled={!canUndo(asset)} onClick={() => update(asset.id, undo)} title="Ctrl+Z">
            Desfazer
          </button>
          <button className="btn small" disabled={!canRedo(asset)} onClick={() => update(asset.id, redo)} title="Ctrl+Shift+Z">
            Refazer
          </button>
        </div>
        <div className="list" style={{ maxHeight: 260, overflowY: 'auto' }}>
          {asset.history
            .map((h, i) => ({ h, i }))
            .reverse()
            .map(({ h, i }) => (
              <button key={i} className={i === asset.historyIndex ? 'current' : i > asset.historyIndex ? 'future' : ''} onClick={() => update(asset.id, (a) => jumpHistory(a, i))}>
                <span>{h.label}</span>
                <span className="quiet">{new Date(h.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
              </button>
            ))}
        </div>
        <button className="btn small" onClick={() => change('Redefinir tudo', defaultAdjustments())}>
          Redefinir ajustes
        </button>
        <div className="divider" />
        <h3>
          <GitBranch size={13} /> Versões
        </h3>
        <div className="list">
          {asset.versions.map((v) => (
            <button key={v.id} onClick={() => change(`Versão: ${v.name}`, v.adjustments)}>
              <span>{v.name}</span>
              <span className="quiet">{new Date(v.createdAt).toLocaleDateString('pt-BR')}</span>
            </button>
          ))}
          {!asset.versions.length && <span className="quiet">Nenhuma versão salva.</span>}
        </div>
        <button className="btn small" onClick={saveVersion}>
          Salvar versão
        </button>
        <div className="divider" />
        <h3>
          <Bookmark size={13} /> Presets
        </h3>
        <div className="list">
          {presets.map((p) => (
            <div key={p.id} className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
              <button style={{ flex: 1 }} onClick={() => change(`Preset: ${p.name}`, p.adjustments)}>
                {p.name}
              </button>
              <button className="btn small" aria-label={`Excluir preset ${p.name}`} onClick={() => setPresets(presets.filter((x) => x.id !== p.id))}>
                <X size={13} />
              </button>
            </div>
          ))}
          {!presets.length && <span className="quiet">Nenhum preset ainda.</span>}
        </div>
        <button className="btn small" onClick={savePreset}>
          Salvar ajustes como preset
        </button>
      </aside>

      <main className="main">
        <div className={`stage ${showMask ? '' : ''}`}>
          <canvas ref={canvasRef} aria-label={`Prévia de ${asset.name}`} style={{ opacity: ready ? 1 : 0.3 }} />
          {error && (
            <div className="glass float" style={{ top: 12, left: 12, color: 'var(--warn)' }}>
              {error}
            </div>
          )}
          <div className="glass float" style={{ top: 12, left: 12, display: error ? 'none' : undefined }}>
            {ready && !developing ? <span className="status-dot" data-before={before || undefined} /> : <Loader2 size={13} className="spin" />}
            {developing ? 'Prévia rápida, revelando RAW…' : ready ? (before ? 'Antes' : 'Depois') : asset.raw ? 'Revelando RAW…' : 'Carregando…'} · <span data-no-tr>{asset.name}</span>
          </div>
          {tech && renderMs !== undefined && (
            <div className="glass float quiet" style={{ top: 12, right: 12 }}>
              prévia em {renderMs.toFixed(1)} ms
            </div>
          )}
          {ready && !before && (spotTool || selectedSpot) && (
            <SpotOverlay
              canvas={canvasRef.current}
              spots={spots}
              size={spotSize}
              selectedId={spotId}
              onSelect={setSpotId}
              onAdd={addSpot}
              onChange={(id, patch) => changeSpot(id, patch)}
              onRemove={removeSpot}
            />
          )}
          {ready && !before && !spotTool && selectedLocal && (
            <LocalOverlay
              canvas={canvasRef.current}
              local={selectedLocal}
              brush={brush}
              onChange={(patch) => changeLocal(selectedLocal.id, patch, 'Ajuste local: posição')}
              onStroke={(st) => changeLocal(selectedLocal.id, { strokes: [...selectedLocal.strokes, st] }, 'Pincel')}
            />
          )}
          {proofOn && (
            <div className="glass float dock proof-dock" role="group" aria-label="Opções da prova de impressão" style={{ bottom: 66, left: '50%', transform: 'translateX(-50%)' }}>
                <select
                  className="proof-select"
                  aria-label="Papel da prova"
                  value={proofId}
                  onChange={(e) => {
                    if (e.target.value === '__carregar') iccInput.current?.click()
                    else setProofId(e.target.value)
                  }}
                >
                  <optgroup label="Simulação aproximada">
                    {PROOFS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Perfis ICC">
                    {iccList.map((p) => (
                      <option key={p.id} value={`icc:${p.id}`} data-no-tr>
                        {p.name}
                      </option>
                    ))}
                    <option value="__carregar">Carregar perfil ICC…</option>
                  </optgroup>
                </select>
                <input
                  ref={iccInput}
                  type="file"
                  accept=".icc,.icm,application/vnd.iccprofile"
                  hidden
                  aria-label="Arquivo do perfil ICC"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) void loadIcc(f)
                    e.target.value = ''
                  }}
                />
                {icc && (
                  <>
                    <select
                      className="proof-select narrow"
                      aria-label="Intenção da prova"
                      value={proofIntent}
                      onChange={(e) => {
                        setProofIntent(Number(e.target.value))
                        localStorage.setItem('lys:prova-intencao', e.target.value)
                      }}
                    >
                      <option value={0}>Perceptual</option>
                      <option value={1}>Colorimétrico relativo</option>
                    </select>
                    <button
                      className="btn small"
                      aria-pressed={proofPaper}
                      onClick={() => {
                        setProofPaper((v) => !v)
                        localStorage.setItem('lys:prova-papel', proofPaper ? '0' : '1')
                      }}
                    >
                      Simular papel
                    </button>
                    <button
                      className="btn small"
                      aria-label="Remover perfil"
                      onClick={async () => {
                        await removeIcc(icc.id)
                        setIccList(await listIcc())
                        setProofId('brilhante')
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </>
                )}
                <button className="btn small" aria-pressed={proofWarn} onClick={() => setProofWarn((v) => !v)}>
                  Fora do papel
                </button>
              </div>
          )}
          <div className="glass float dock" style={{ bottom: 14, left: '50%', transform: 'translateX(-50%)' }}>
            <button className="btn small" onClick={() => step(-1)} aria-label="Foto anterior" title="Seta esquerda">
              <ChevronLeft size={16} />
            </button>
            <button className="btn small" aria-pressed={before} onMouseDown={() => setBefore(true)} onMouseUp={() => setBefore(false)} onMouseLeave={() => setBefore(false)} title="Segure Y">
              <SplitSquareHorizontal size={15} /> Antes
            </button>
            <button className="btn small" aria-pressed={showMask} onClick={() => setShowMask((v) => !v)} title="M">
              <ScanFace size={15} /> Máscaras
            </button>
            <button className="btn small" aria-pressed={clip} onClick={() => setClip((v) => !v)} title="J: altas luzes estouradas em vermelho, sombras empastadas em azul">
              <TriangleAlert size={15} /> Recortes
            </button>
            <button className="btn small" aria-pressed={proofOn} onClick={() => setProofOn((v) => !v)} title="S">
              <Printer size={15} /> Prova de impressão
            </button>
            <button className="btn small" onClick={runAuto} disabled={!ready} title="A">
              <Wand2 size={15} /> Auto
            </button>
            <span className="sep" />
            <button className="btn small" onClick={() => step(1)} aria-label="Próxima foto" title="Seta direita">
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
        <div className="glass row" style={{ padding: '0 8px', flexWrap: 'nowrap' }}>
          <label className="row quiet" style={{ whiteSpace: 'nowrap', padding: '0 4px' }}>
            <input type="checkbox" checked={onlyPicks} onChange={(e) => setOnlyPicks(e.target.checked)} /> Só escolhidas
          </label>
          <div className="strip" aria-label="Tira do ensaio (Ctrl+clique para selecionar várias)">
            {strip.map((a) => (
              <StripItem key={a.id} asset={a} active={a.id === asset.id} selected={selection.has(a.id)} onClick={(e) => clickStrip(a, e)} />
            ))}
          </div>
        </div>
      </main>

      <aside className="glass panel side-r" aria-label="Ajustes">
        {!simple && <Scopes data={scope} kind={scopeKind} onKind={setScopeKind} clip={clip} onClip={() => setClip((v) => !v)} />}

        <details className="section" open>
          <summary>
            <h2>
              <Sun size={16} /> Luz e cor
            </h2>
          </summary>
          {asset.raw && (
            <CameraProfileField camera={asset.raw} value={adj.cameraProfile} notify={notify} onChange={(id) => change(id ? 'Perfil de câmera' : 'Perfil de câmera: padrão', { cameraProfile: id || undefined })} />
          )}
          <button className="btn magic wide" style={{ marginBottom: 4 }} onClick={runAuto} disabled={!ready} title="A">
            <Wand2 size={16} /> Ajuste automático
          </button>
          <Slider label="Temperatura" track="temp" value={adj.temperature} min={-100} max={100} onChange={(v) => change('Temperatura', { temperature: v })} />
          <Slider label="Matiz (tint)" track="tint" value={adj.tint} min={-100} max={100} onChange={(v) => change('Matiz', { tint: v })} />
          <Slider label="Exposição" value={adj.exposure} min={-4} max={4} step={0.05} format={fmtEv} onChange={(v) => change('Exposição', { exposure: v })} />
          <Slider label="Contraste" value={adj.contrast} min={-100} max={100} onChange={(v) => change('Contraste', { contrast: v })} />
          <Slider label="Altas luzes" value={adj.highlights} min={-100} max={100} onChange={(v) => change('Altas luzes', { highlights: v })} />
          <Slider label="Sombras" value={adj.shadows} min={-100} max={100} onChange={(v) => change('Sombras', { shadows: v })} />
          {!simple && <Slider label="Brancos" value={adj.whites} min={-100} max={100} onChange={(v) => change('Brancos', { whites: v })} />}
          {!simple && <Slider label="Pretos" value={adj.blacks} min={-100} max={100} onChange={(v) => change('Pretos', { blacks: v })} />}
          <Slider label="Vibração" value={adj.vibrance} min={-100} max={100} onChange={(v) => change('Vibração', { vibrance: v })} />
          <Slider label="Saturação" value={adj.saturation} min={-100} max={100} onChange={(v) => change('Saturação', { saturation: v })} />
        </details>

        <div className="divider" />
        <details className="section" open>
          <summary>
            <h2>
              <Smile size={16} /> Retrato
            </h2>
          </summary>
          <div className={`pill ${hasFaces ? '' : 'off'}`} style={{ alignSelf: 'flex-start' }}>
            <ScanFace size={13} />
            {asset.faces === undefined
              ? 'Rostos ainda não analisados'
              : hasFaces
                ? `${faces.length} ${faces.length === 1 ? 'rosto detectado' : 'rostos detectados'} pela IA.`
                : 'Nenhum rosto detectado'}
          </div>
          <Slider label="Suavizar pele" value={adj.skinSmooth} min={0} max={100} onChange={(v) => change('Suavizar pele', { skinSmooth: v })} />
          <Slider label="Realçar olhos" value={adj.eyes} min={0} max={100} disabled={!hasFaces} onChange={(v) => change('Realçar olhos', { eyes: v })} />
          <Slider label="Clarear dentes" value={adj.teeth} min={0} max={100} disabled={!hasFaces} onChange={(v) => change('Clarear dentes', { teeth: v })} />
          <Slider label="Suavizar olheiras" value={adj.undereye} min={0} max={100} disabled={!hasFaces} onChange={(v) => change('Olheiras', { undereye: v })} />
          <Slider label="Remover imperfeições" value={adj.blemish} min={0} max={100} onChange={(v) => change('Imperfeições', { blemish: v })} />
          <div className="hint">
            <Info size={14} />
            <span>A pele é suavizada sem tocar olhos, sobrancelhas e lábios. Em Máscaras (M): pele em rosa, olhos em azul, dentes em amarelo.</span>
          </div>
          <Slider label="Nitidez" value={adj.sharpen} min={0} max={100} onChange={(v) => change('Nitidez', { sharpen: v })} />
        </details>

        {!simple && (
          <>
            <div className="divider" />
            <details className="section">
              <summary>
                <h2>
                  <Palette size={16} /> HSL por cor
                </h2>
              </summary>
              <div className="seg" role="tablist">
                {(
                  [
                    ['hslHue', 'Matiz'],
                    ['hslSat', 'Saturação'],
                    ['hslLum', 'Luminância'],
                  ] as const
                ).map(([k, l]) => (
                  <button key={k} role="tab" aria-selected={hslTab === k} aria-pressed={hslTab === k} onClick={() => setHslTab(k)}>
                    {l}
                  </button>
                ))}
              </div>
              {HSL_BANDS.map((band, i) => (
                <Slider key={band} label={band} value={adj[hslTab][i]} min={-100} max={100} onChange={(v) => setArr(hslTab, i, v)} />
              ))}
            </details>
            <div className="divider" />
            <details className="section">
              <summary>
                <h2>
                  <Blend size={16} /> Separação de tons
                </h2>
              </summary>
              <Slider label="Sombras: matiz" track="hue" value={adj.splitShadowHue} min={0} max={360} defaultValue={220} format={(v) => `${v}°`} onChange={(v) => change('Separação: matiz das sombras', { splitShadowHue: v })} />
              <Slider label="Sombras: intensidade" value={adj.splitShadowSat} min={0} max={100} onChange={(v) => change('Separação: sombras', { splitShadowSat: v })} />
              <Slider label="Altas luzes: matiz" track="hue" value={adj.splitHighlightHue} min={0} max={360} defaultValue={40} format={(v) => `${v}°`} onChange={(v) => change('Separação: matiz das luzes', { splitHighlightHue: v })} />
              <Slider label="Altas luzes: intensidade" value={adj.splitHighlightSat} min={0} max={100} onChange={(v) => change('Separação: luzes', { splitHighlightSat: v })} />
              <Slider label="Equilíbrio" value={adj.splitBalance} min={-100} max={100} onChange={(v) => change('Separação: equilíbrio', { splitBalance: v })} />
            </details>
            <div className="divider" />
            <details className="section">
              <summary>
                <h2>
                  <Aperture size={16} /> Efeitos
                </h2>
              </summary>
              <Slider label="Vinheta" value={adj.vignette} min={-100} max={100} onChange={(v) => change('Vinheta', { vignette: v })} />
              <Slider label={cutting ? 'Desfocar fundo (recortando…)' : 'Desfocar fundo'} value={adj.bgBlur} min={0} max={100} onChange={(v) => change('Desfocar fundo', { bgBlur: v })} />
              <div className="quiet">A IA recorta a pessoa do fundo na hora. Funciona melhor em retratos; confira as bordas em Máscaras (M).</div>
            </details>
            <div className="divider" />
            <details className="section" open={adj.bgMode !== 'none' || undefined}>
              <summary>
                <h2>
                  <ImageIcon size={16} /> Trocar fundo
                </h2>
              </summary>
              <div className="row" style={{ gap: 6 }} role="radiogroup" aria-label="Tipo de fundo">
                {(
                  [
                    ['none', 'Original'],
                    ['cor', 'Cor lisa'],
                    ['estudio', 'Estúdio'],
                    ['imagem', 'Imagem'],
                  ] as const
                ).map(([m, label]) => (
                  <button key={m} className="chip" role="radio" aria-checked={adj.bgMode === m} aria-pressed={adj.bgMode === m} onClick={() => (m === 'imagem' && !adj.bgImage ? bgFileRef.current?.click() : change('Fundo: tipo', { bgMode: m }))}>
                    {label}
                  </button>
                ))}
              </div>
              <input ref={bgFileRef} type="file" accept="image/*" hidden aria-label="Imagem de fundo" onChange={(e) => { pickBackground(e.target.files?.[0]); e.target.value = '' }} />
              {(adj.bgMode === 'cor' || adj.bgMode === 'estudio') && (
                <div className="row" style={{ gap: 14 }}>
                  <label className="row quiet color-field">
                    <input type="color" value={adj.bgColor} onChange={(e) => change('Fundo: cor', { bgColor: e.target.value })} />
                    {adj.bgMode === 'estudio' ? 'Cor do centro' : 'Cor do fundo'}
                  </label>
                  {adj.bgMode === 'estudio' && (
                    <label className="row quiet color-field">
                      <input type="color" value={adj.bgColor2} onChange={(e) => change('Fundo: cor das bordas', { bgColor2: e.target.value })} />
                      Cor das bordas
                    </label>
                  )}
                </div>
              )}
              {adj.bgMode === 'imagem' && (
                <>
                  <button className="btn small" onClick={() => bgFileRef.current?.click()}>
                    <ImageIcon size={14} /> Trocar imagem de fundo
                  </button>
                  <Slider label="Desfocar imagem de fundo" value={adj.bgImageBlur} min={0} max={100} defaultValue={15} onChange={(v) => change('Fundo: desfoque', { bgImageBlur: v })} />
                </>
              )}
              {adj.bgMode !== 'none' && <Slider label={cutting ? 'Borda do recorte (recortando…)' : 'Borda do recorte'} value={adj.bgEdge} min={-100} max={100} onChange={(v) => change('Fundo: borda', { bgEdge: v })} />}
              <div className="quiet">O novo fundo recebe os mesmos ajustes de luz e cor da foto. Confira os fios de cabelo em Máscaras (M).</div>
            </details>
          </>
        )}

        <div className="divider" />
        <SpotsSection
          active={spotTool}
          setActive={toggleSpotTool}
          spots={spots}
          size={spotSize}
          setSize={setSpotSize}
          mode={spotMode}
          setMode={setSpotMode}
          selected={selectedSpot}
          onChange={changeSpot}
          onRemove={removeSpot}
          onClear={() => change('Manchas apagadas', { spots: [] })}
        />
        <div className="divider" />
        <LocalsSection
          adj={adj}
          selectedId={localId}
          onSelect={(id) => {
            setLocalId(id)
            if (id) toggleSpotTool(false)
          }}
          brush={brush}
          setBrush={setBrush}
          showMask={showLocal}
          setShowMask={setShowLocal}
          change={change}
          changeLocal={changeLocal}
        />
        <div className="divider" />
        <h3>
          <Copy size={13} /> Copiar e sincronizar
        </h3>
        <div className="row" style={{ gap: 6 }}>
          {(Object.keys(ADJUSTMENT_GROUPS) as AdjustmentGroup[]).map((g) => (
            <button key={g} className="chip" aria-pressed={syncGroups.includes(g)} onClick={() => setSyncGroups((s) => (s.includes(g) ? s.filter((x) => x !== g) : [...s, g]))}>
              {GROUP_LABELS[g]}
            </button>
          ))}
        </div>
        <div className="row">
          <button className="btn small" onClick={() => { setClipboard(pickGroups(adj, syncGroups)); notify('Ajustes copiados.') }} title="Ctrl+Shift+C">
            Copiar
          </button>
          <button className="btn small" disabled={!clipboard} onClick={() => clipboard && change('Ajustes colados', clipboard)} title="Ctrl+Shift+V">
            Colar
          </button>
          <button className="btn small primary" disabled={!syncTargets.length} onClick={syncToSelection}>
            Sincronizar ({syncTargets.length})
          </button>
        </div>
        <div className="quiet">Para sincronizar, selecione outras fotos na tira com Ctrl+clique.</div>
      </aside>
    </div>
  )
}
