import { Heart, MessageSquare, Link2, Unlink, AlertTriangle, Check, Crown, EyeOff, Gauge, ScanFace, Sparkles, Star, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { CatalogApi } from '../App'
import { BLINK_CLOSED } from '../core/analysis'
import { analyzeMissingFaces, regroup } from '../core/catalog'
import { pickFolders, scanPaths } from '../core/desktop'
import { matchMoved } from '../core/ingest'
import { viewableBlob } from '../core/source'
import { groupSizes, suggestFlag } from '../core/suggest'
import type { AssetMeta, Flag } from '../core/types'
import { useThumb } from './useThumb'
import { applySelection, decodeSelection } from '../core/gallery'

type Filter = 'todas' | 'escolhidas' | 'rejeitadas' | 'sugeridas' | 'problemas' | 'olhos' | 'sem-marca' | 'cliente'

const FILTERS: [Filter, string][] = [
  ['todas', 'Todas'],
  ['sugeridas', 'Sugeridas pela IA'],
  ['escolhidas', 'Escolhidas'],
  ['sem-marca', 'Sem marcação'],
  ['problemas', 'Com problemas'],
  ['olhos', 'Olhos fechados'],
  ['rejeitadas', 'Rejeitadas'],
  ['cliente', 'Favoritas do cliente'],
]


function Cell({ asset, active, selected, missing, onClick, onOpen }: { asset: AssetMeta; active: boolean; selected: boolean; missing?: boolean; onClick: (e: React.MouseEvent) => void; onOpen: () => void }) {
  const url = useThumb(asset.id)
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [active])
  const a = asset.analysis
  return (
    <button
      ref={ref}
      className={`cell ${active ? 'active' : ''} ${selected ? 'selected' : ''} ${asset.flag === 'reject' ? 'rejected' : ''}`}
      onClick={onClick}
      onDoubleClick={onOpen}
      aria-label={`${asset.name}, ${asset.rating} estrelas${asset.flag === 'pick' ? ', escolhida' : asset.flag === 'reject' ? ', rejeitada' : ''}`}
      aria-pressed={selected}
    >
      {url && <img src={url} alt="" loading="lazy" />}
      <div className="badges">
        {missing && (
          <span className="badge issue" title={asset.path}>
            <Unlink size={11} /> Arquivo fora do lugar
          </span>
        )}
        {asset.client?.fav && (
          <span className="badge client" title={asset.client.note ? `Comentário do cliente: ${asset.client.note}` : 'Favorita do cliente'}>
            <Heart size={11} fill="currentColor" /> Cliente{asset.client.note ? <MessageSquare size={11} /> : null}
          </span>
        )}
        {asset.bestInGroup && (
          <span className="badge best">
            <Crown size={11} /> Melhor do grupo
          </span>
        )}
        {a?.issues.map((i) => (
          <span key={i} className="badge issue">
            {i === 'Olhos fechados' ? <EyeOff size={11} /> : <AlertTriangle size={11} />} {i}
          </span>
        ))}
      </div>
      <div className="meta">
        <span className={`stars ${asset.rating ? '' : 'none'}`} aria-label={`${asset.rating} estrelas`}>
          {Array.from({ length: asset.rating || 5 }, (_, i) => (
            <Star key={i} size={10} fill="currentColor" strokeWidth={0} />
          ))}
        </span>
        <span className="ext-tag" data-no-tr title="Tipo do arquivo">
          {(asset.name.split('.').pop() ?? '').toUpperCase().slice(0, 4)}
        </span>
        <span className={`flagdot ${asset.flag === 'pick' ? 'flag-pick' : asset.flag === 'reject' ? 'flag-reject' : 'quiet'}`}>
          {asset.flag === 'pick' ? (
            <>
              <Check size={12} strokeWidth={3} /> escolhida
            </>
          ) : asset.flag === 'reject' ? (
            <>
              <X size={12} strokeWidth={3} /> rejeitada
            </>
          ) : a ? (
            `nota ${a.score}`
          ) : (
            ''
          )}
        </span>
      </div>
    </button>
  )
}

function Loupe({ asset }: { asset: AssetMeta }) {
  const thumb = useThumb(asset.id)
  const [full, setFull] = useState<string>()
  const [size, setSize] = useState<[number, number]>()
  useEffect(() => {
    let url: string | undefined
    let alive = true
    setFull(undefined)
    setSize(undefined)
    viewableBlob(asset).then((b) => {
      if (!b || !alive) return
      url = URL.createObjectURL(b)
      setFull(url)
    })
    return () => {
      alive = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [asset.id])
  return (
    <div className="stage">
      {(full ?? thumb) && <img src={full ?? thumb} alt={asset.name} onLoad={(e) => setSize([e.currentTarget.naturalWidth, e.currentTarget.naturalHeight])} />}
      {size && !!asset.faces?.length && (
        // Caixas dos rostos sobre a foto: verde com olhos abertos, laranja com olhos fechados.
        <svg className="faces" viewBox={`0 0 ${size[0]} ${size[1]}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
          {asset.faces.map((f, i) => {
            const closed = Math.min(f.blink[0], f.blink[1]) >= BLINK_CLOSED
            const [x, y, w, h] = f.box
            return (
              <g key={i} className={closed ? 'closed' : ''}>
                <rect x={x * size[0]} y={y * size[1]} width={w * size[0]} height={h * size[1]} rx={6} vectorEffect="non-scaling-stroke" />
                <text x={x * size[0]} y={y * size[1]} dy="-0.4em" fontSize={Math.max(12, size[0] / 60)}>
                  {closed ? 'olhos fechados' : `foco ${f.sharpness}`}
                </text>
              </g>
            )
          })}
        </svg>
      )}
      <div className="glass float" style={{ top: 12, left: 12 }}>
        {asset.name}
      </div>
    </div>
  )
}

export function CullingView({ api }: { api: CatalogApi }) {
  const { assets, setAssets, activeId, setActiveId, selection, setSelection, update, updateMany, notify } = api
  const [filter, setFilter] = useState<Filter>('todas')
  const [loupe, setLoupe] = useState(false)
  const [thumbSize, setThumbSize] = useState(180)
  const [undoFlags, setUndoFlags] = useState<Map<string, Flag>>()
  const [clientOpen, setClientOpen] = useState(false)
  const [clientCode, setClientCode] = useState('')
  const [clientPick, setClientPick] = useState(true)
  const sel = useMemo(() => decodeSelection(clientCode), [clientCode])
  const applyClient = () => {
    if (!sel) return
    const r = applySelection(assets, sel, clientPick)
    setAssets(r.assets)
    setClientOpen(false)
    setClientCode('')
    setFilter('cliente')
    notify(`Seleção do cliente aplicada: ${r.found} ${r.found === 1 ? 'foto marcada' : 'fotos marcadas'}${r.missing ? `, ${r.missing} não encontradas neste catálogo` : ''}.`)
  }
  const sizes = useMemo(() => groupSizes(assets), [assets])

  const matches = (a: AssetMeta, filter: Filter) => {
      switch (filter) {
        case 'escolhidas':
          return a.flag === 'pick'
        case 'rejeitadas':
          return a.flag === 'reject'
        case 'sem-marca':
          return a.flag === 'none'
        case 'problemas':
          return !!a.analysis?.issues.length
        case 'olhos':
          return !!a.analysis?.issues.includes('Olhos fechados')
        case 'cliente':
          return !!a.client?.fav
        case 'sugeridas':
          return suggestFlag(a, sizes.get(a.groupId ?? '') ?? 1) === 'pick'
        default:
          return true
      }
  }
  const visible = useMemo(
    () => [...assets].sort((a, b) => a.capturedAt - b.capturedAt || a.name.localeCompare(b.name)).filter((a) => matches(a, filter)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [assets, filter, sizes],
  )
  const counts = useMemo(
    () => Object.fromEntries(FILTERS.map(([id]) => [id, assets.filter((a) => matches(a, id)).length])) as Record<Filter, number>,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [assets, sizes],
  )

  const missingFaces = assets.filter((a) => a.faces === undefined).length
  const [faceProgress, setFaceProgress] = useState<[number, number]>()
  const runFaces = async () => {
    setFaceProgress([0, missingFaces])
    let found = 0
    const n = await analyzeMissingFaces(
      assets,
      (id, patch) => {
        found++
        update(id, patch)
      },
      (d, t) => setFaceProgress([d, t]),
    )
    setAssets((prev) => regroup(prev))
    setFaceProgress(undefined)
    notify(found ? `Rostos analisados em ${found} de ${n} fotos.` : 'A IA de rostos não pôde rodar neste aparelho.')
  }

  const relink = async () => {
    const dirs = await pickFolders()
    if (!dirs.length) return
    const lost = assets.filter((a) => api.missing.has(a.id))
    const found = matchMoved(lost, await scanPaths(dirs))
    for (const [id, path] of found) update(id, (a) => ({ ...a, path }))
    const rest = lost.length - found.size
    notify(found.size ? `${found.size} ${found.size === 1 ? 'foto reconectada' : 'fotos reconectadas'}.${rest ? ` ${rest} ainda fora do lugar.` : ''}` : 'Nenhuma das fotos foi encontrada nessa pasta.')
  }

  const active = assets.find((a) => a.id === activeId) ?? visible[0]
  const activeIndex = visible.findIndex((a) => a.id === active?.id)

  const targets = () => (selection.size > 1 ? [...selection] : active ? [active.id] : [])

  const setFlag = (flag: Flag) => {
    const ids = targets()
    updateMany(ids, (a) => ({ ...a, flag: a.flag === flag && ids.length === 1 ? 'none' : flag }))
    if (ids.length === 1) move(1)
  }
  const setRating = (n: number) => updateMany(targets(), (a) => ({ ...a, rating: n }))
  const move = (d: number) => {
    if (!visible.length) return
    const i = Math.max(0, Math.min(visible.length - 1, (activeIndex < 0 ? 0 : activeIndex) + d))
    setActiveId(visible[i].id)
    setSelection(new Set([visible[i].id]))
  }

  const acceptSuggestions = () => {
    const scope = selection.size > 1 ? assets.filter((a) => selection.has(a.id)) : visible
    const prev = new Map(scope.map((a) => [a.id, a.flag]))
    let picks = 0
    let rejects = 0
    const decided = new Map<string, Flag>()
    for (const a of scope) {
      const f = suggestFlag(a, sizes.get(a.groupId ?? '') ?? 1)
      if (f === 'pick') picks++
      if (f === 'reject') rejects++
      if (f !== 'none') decided.set(a.id, f)
    }
    updateMany(decided.keys(), (a) => ({ ...a, flag: decided.get(a.id)! }))
    setUndoFlags(prev)
    notify(`IA aplicada: ${picks} escolhidas e ${rejects} rejeitadas. Use "Desfazer sugestões" se quiser voltar.`)
  }
  const revertSuggestions = () => {
    if (!undoFlags) return
    updateMany(undoFlags.keys(), (a) => ({ ...a, flag: undoFlags.get(a.id)! }))
    setUndoFlags(undefined)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
      if (e.ctrlKey || e.metaKey) {
        if (e.key.toLowerCase() === 'a') {
          e.preventDefault()
          setSelection(new Set(visible.map((a) => a.id)))
        }
        return
      }
      const k = e.key.toLowerCase()
      const cols = loupe ? 1 : Math.max(1, Math.floor((document.querySelector('.grid')?.clientWidth ?? 800) / (thumbSize + 10)))
      if (k === 'arrowright') move(1)
      else if (k === 'arrowleft') move(-1)
      else if (k === 'arrowdown') move(cols)
      else if (k === 'arrowup') move(-cols)
      else if (k === 'p') setFlag('pick')
      else if (k === 'x') setFlag('reject')
      else if (k === 'u') updateMany(targets(), (a) => ({ ...a, flag: 'none' }))
      else if (/^[0-5]$/.test(k)) setRating(Number(k))
      else if (k === ' ') setLoupe((v) => !v)
      else if (k === 'enter' && active) api.go('editar')
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!assets.length)
    return (
      <div className="glass empty">
        <h2>Nenhuma foto no catálogo</h2>
        <button className="btn primary" onClick={() => api.go('importar')}>
          Importar fotos
        </button>
      </div>
    )

  const clickCell = (a: AssetMeta, e: React.MouseEvent) => {
    if (e.shiftKey && active) {
      const i0 = visible.findIndex((v) => v.id === active.id)
      const i1 = visible.findIndex((v) => v.id === a.id)
      const [s, t] = i0 < i1 ? [i0, i1] : [i1, i0]
      setSelection(new Set(visible.slice(s, t + 1).map((v) => v.id)))
    } else if (e.ctrlKey || e.metaKey) {
      const next = new Set(selection)
      if (next.has(a.id)) next.delete(a.id)
      else next.add(a.id)
      setSelection(next)
    } else {
      setSelection(new Set([a.id]))
    }
    setActiveId(a.id)
  }

  const groupMates = active?.groupId ? assets.filter((a) => a.groupId === active.groupId) : []
  const an = active?.analysis

  return (
    <div className="workspace">
      <main className="main">
        <div className="glass toolbar">
          {FILTERS.map(([id, label]) => (
            <button key={id} className="chip" aria-pressed={filter === id} onClick={() => setFilter(id)}>
              {label}
              <span className="count">{counts[id]}</span>
            </button>
          ))}
          <div className="spacer" />
          <label className="row quiet">
            Tamanho
            <input type="range" min={120} max={320} value={thumbSize} onChange={(e) => setThumbSize(Number(e.target.value))} aria-label="Tamanho das miniaturas" />
          </label>
          {undoFlags && (
            <button className="btn" onClick={revertSuggestions}>
              Desfazer sugestões
            </button>
          )}
          {api.missing.size > 0 && (
            <button className="btn warn" onClick={relink} title="Procura as fotos movidas numa pasta, pelo nome e tamanho">
              <Link2 size={16} /> Reconectar {api.missing.size} {api.missing.size === 1 ? 'foto' : 'fotos'}
            </button>
          )}
          {missingFaces > 0 && (
            <button className="btn" onClick={runFaces} disabled={!!faceProgress} title="Detecta rostos, piscadas e foco no rosto nas fotos importadas antes da IA">
              <ScanFace size={16} />
              {faceProgress ? `Analisando rostos ${faceProgress[0]}/${faceProgress[1]}…` : `Analisar rostos (${missingFaces})`}
            </button>
          )}
          <button className="btn" aria-pressed={clientOpen} onClick={() => setClientOpen((v) => !v)}>
            <Heart size={16} /> Seleção do cliente
          </button>
          <button className="btn primary" onClick={acceptSuggestions} title="Aplica as sugestões da IA às fotos visíveis (ou às selecionadas)">
            <Sparkles size={16} /> Aceitar sugestões da IA
          </button>
        </div>
        {clientOpen && (
          <div className="glass panel client-box" style={{ flex: '0 0 auto' }}>
            <h3 style={{ margin: 0 }}>
              <Heart size={13} /> Seleção do cliente
            </h3>
            <span className="quiet">Cole aqui a mensagem que o cliente enviou pela galeria (com o código NORVA-SELECAO). As favoritas ganham a marca "Cliente" e os comentários aparecem na análise da foto.</span>
            <textarea aria-label="Código da seleção do cliente" placeholder="Minha seleção da galeria… NORVA-SELECAO:…" value={clientCode} onChange={(e) => setClientCode(e.target.value)} />
            <div className="row">
              <label className="row quiet">
                <input type="checkbox" checked={clientPick} onChange={(e) => setClientPick(e.target.checked)} /> Marcar as favoritas como escolhidas
              </label>
              <span className="spacer" />
              {clientCode && !sel && <span className="quiet" style={{ color: 'var(--warn)' }}>Código não reconhecido.</span>}
              {sel && <span className="quiet">{sel.fav.length} favoritas, {Object.keys(sel.notes).length} comentários.</span>}
              <button className="btn primary" disabled={!sel} onClick={applyClient}>
                Aplicar seleção
              </button>
            </div>
          </div>
        )}
        {loupe && active ? (
          <Loupe asset={active} />
        ) : (
          <div className="grid" style={{ ['--thumb' as string]: `${thumbSize}px` }} role="grid" aria-label="Fotos">
            {visible.map((a) => (
              <Cell key={a.id} asset={a} active={a.id === active?.id} selected={selection.has(a.id)} missing={api.missing.has(a.id)} onClick={(e) => clickCell(a, e)} onOpen={() => api.go('editar')} />
            ))}
            {!visible.length && <div className="empty">Nenhuma foto neste filtro.</div>}
          </div>
        )}
      </main>

      <aside className="glass panel side-r" aria-label="Análise da foto">
        {active && (
          <>
            <h2 style={{ wordBreak: 'break-all' }}>{active.name}</h2>
            <div className="quiet">
              {active.width} × {active.height} · {new Date(active.capturedAt).toLocaleString('pt-BR')}
              {groupMates.length > 1 && ` · grupo de ${groupMates.length}`}
            </div>
            {active.client?.fav && (
              <div className="client-note">
                <Heart size={13} fill="currentColor" /> Favorita do cliente
                {active.client.note && <q>{active.client.note}</q>}
              </div>
            )}
            {active.path && (
              <div className="quiet" style={{ wordBreak: 'break-all' }} title="Local do original">
                {active.path}
              </div>
            )}
            {active.raw && (
              <div className="muted">
                {active.raw.make} {active.raw.model}
                {active.raw.lens ? ` · ${active.raw.lens}` : ''}
                <br />
                {[active.raw.iso && `ISO ${active.raw.iso}`, active.raw.exposureTime, active.raw.fnumber && `f/${active.raw.fnumber}`, active.raw.focalLength && `${active.raw.focalLength} mm`].filter(Boolean).join(' · ')}
              </div>
            )}
            {selection.size > 1 && <div className="muted">{selection.size} fotos selecionadas: estrelas e flags valem para todas.</div>}
            <div className="row">
              <button className="btn ok" style={{ flex: 1 }} onClick={() => setFlag('pick')} aria-pressed={active.flag === 'pick'}>
                <Check size={15} /> Escolher <span className="kbd">P</span>
              </button>
              <button className="btn warn" style={{ flex: 1 }} onClick={() => setFlag('reject')} aria-pressed={active.flag === 'reject'}>
                <X size={15} /> Rejeitar <span className="kbd">X</span>
              </button>
            </div>
            <div className="row" role="group" aria-label="Estrelas">
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} className="btn small" aria-label={`${n} estrelas`} aria-pressed={active.rating >= n} onClick={() => update(active.id, (a) => ({ ...a, rating: a.rating === n ? 0 : n }))} style={{ color: active.rating >= n ? 'var(--accent)' : undefined }}>
                  <Star size={14} fill={active.rating >= n ? 'currentColor' : 'none'} />
                </button>
              ))}
            </div>
            <div className="divider" />
            <h3>
              <Gauge size={13} /> Análise automática
            </h3>
            {an ? (
              <>
                {[
                  ['Nitidez', an.sharpness],
                  ['Exposição (brilho médio)', an.exposure],
                  ['Nota geral', an.score],
                ].map(([label, v]) => (
                  <div className="score" key={label as string}>
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      <span>{label}</span>
                      <span className="quiet">{v}</span>
                    </div>
                    <div className={`bar ${(v as number) < 35 ? 'lo' : (v as number) < 60 ? 'mid' : ''}`}>
                      <div style={{ width: `${v}%` }} />
                    </div>
                  </div>
                ))}
                <div className="quiet">
                  Altas luzes estouradas: {(an.clippedHigh * 100).toFixed(1)}% · sombras empastadas: {(an.clippedLow * 100).toFixed(1)}%
                </div>
                <div className="muted">
                  Sugestão: <strong>{{ pick: 'escolher', reject: 'rejeitar', none: 'sem sugestão' }[suggestFlag(active, sizes.get(active.groupId ?? '') ?? 1)]}</strong>
                </div>
              </>
            ) : (
              <div className="quiet">Sem análise.</div>
            )}
            <div className="divider" />
            <h3>
              <ScanFace size={13} /> Rostos (IA)
            </h3>
            {active.faces === undefined ? (
              <div className="quiet">Ainda não analisada.</div>
            ) : !active.faces.length ? (
              <div className="quiet">Nenhum rosto detectado.</div>
            ) : (
              active.faces.map((f, i) => {
                const closed = Math.min(f.blink[0], f.blink[1]) >= BLINK_CLOSED
                return (
                  <div key={i} className="row" style={{ justifyContent: 'space-between' }}>
                    <span>Rosto {i + 1}</span>
                    <span className={closed ? 'flag-reject' : 'quiet'}>
                      {closed ? 'olhos fechados' : 'olhos abertos'} · foco {f.sharpness}
                      {f.smile >= 0.5 ? ' · sorrindo' : ''}
                    </span>
                  </div>
                )
              })
            )}
            <div className="divider" />
            <h3>Atalhos</h3>
            <div className="quiet" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
              <span><span className="kbd">P</span> escolher</span>
              <span><span className="kbd">X</span> rejeitar</span>
              <span><span className="kbd">U</span> tirar marca</span>
              <span><span className="kbd">0–5</span> estrelas</span>
              <span><span className="kbd">Espaço</span> lupa</span>
              <span><span className="kbd">Enter</span> editar</span>
              <span><span className="kbd">Setas</span> navegar</span>
              <span><span className="kbd">Ctrl+A</span> tudo</span>
            </div>
          </>
        )}
      </aside>
    </div>
  )
}
