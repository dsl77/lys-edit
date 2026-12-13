import { FolderOpen, Bookmark, Check, Download, FileArchive, FolderDown, Globe, Images, Sparkles, Star, User } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { CatalogApi } from '../App'
import { applyPartial } from '../core/adjustments'
import { buildFileName, RENAME_MODES, type RenameMode, canWriteToFolder, DEFAULT_EXPORT, ExportJob, folderSink, formatDuration, zipSink, type ExportSettings, type JobState } from '../core/exporter'
import { pushHistory } from '../core/history'
import { useThumb } from './useThumb'
import { AutoEditSection } from './AutoEditSection'
import { GallerySection } from './GallerySection'
import { desktopFolderSink, isDesktop, openFolder } from '../core/desktop'
import { groupPeople, loadBook, type PeopleBook } from '../core/people'
import { loadStrictness } from './PeopleView'

function MosaicItem({ id }: { id: string }) {
  const url = useThumb(id)
  return <div>{url && <img src={url} alt="" loading="lazy" />}</div>
}

type Scope = 'escolhidas' | 'selecionadas' | 'estrelas' | 'pessoa' | 'todas'
type Step = 'auto' | 'preset' | 'exportar' | 'galeria'

const STEPS: { id: Step; label: string; desc: string; Icon: typeof Sparkles }[] = [
  { id: 'auto', label: 'Edição automática', desc: 'Luz, cor e o seu estilo', Icon: Sparkles },
  { id: 'preset', label: 'Aplicar preset', desc: 'O mesmo ajuste em todas', Icon: Bookmark },
  { id: 'exportar', label: 'Exportar arquivos', desc: 'JPEG, PNG ou WebP finais', Icon: Download },
  { id: 'galeria', label: 'Galeria do cliente', desc: 'Página para escolher', Icon: Globe },
]

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export function BatchView({ api }: { api: CatalogApi }) {
  const { assets, selection, presets, updateMany, notify } = api
  const [scope, setScope] = useState<Scope>(() => {
    // Vindo da área Pessoas ("Galeria desta pessoa"): já abre com a pessoa escolhida.
    if (localStorage.getItem('lys:lote-escopo') === 'pessoa') {
      localStorage.removeItem('lys:lote-escopo')
      return 'pessoa'
    }
    return assets.some((a) => a.flag === 'pick') ? 'escolhidas' : 'todas'
  })
  const [book, setBook] = useState<PeopleBook>()
  useEffect(() => {
    void loadBook().then(setBook)
  }, [])
  const [personId, setPersonIdState] = useState(() => localStorage.getItem('lys:lote-pessoa') ?? '')
  const setPersonId = (id: string) => {
    setPersonIdState(id)
    localStorage.setItem('lys:lote-pessoa', id)
  }
  const named = useMemo(() => (book?.people.some((p) => p.name) ? groupPeople(assets, book, loadStrictness()).filter((g) => g.name) : []), [assets, book])
  const personPhotos = useMemo(() => new Set(named.find((g) => g.id === personId)?.photos ?? []), [named, personId])
  const [minStars, setMinStars] = useState(3)
  const [settings, setSettings] = useState<ExportSettings>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('lys:exportacao') ?? '{}')
      // Quem já usava um modelo de nome continua com ele.
      if (!saved.renameMode && saved.nameTemplate && saved.nameTemplate !== '{nome}') saved.renameMode = 'modelo'
      return { ...DEFAULT_EXPORT, ...saved }
    } catch {
      return DEFAULT_EXPORT
    }
  })
  const [job, setJob] = useState<JobState>()
  const [destination, setDestination] = useState<string>()
  const [destDir, setDestDir] = useState<string>()
  const jobRef = useRef<ExportJob | null>(null)
  const [presetId, setPresetId] = useState<string>('')
  const [step, setStepState] = useState<Step>(() => (localStorage.getItem('lys:lote-aba') as Step) || 'auto')
  const setStep = (v: Step) => {
    setStepState(v)
    localStorage.setItem('lys:lote-aba', v)
  }
  const picks = assets.filter((a) => a.flag === 'pick').length

  const targets = useMemo(() => {
    const list = assets.filter((a) => {
      if (scope === 'escolhidas') return a.flag === 'pick'
      if (scope === 'selecionadas') return selection.has(a.id)
      if (scope === 'estrelas') return a.rating >= minStars
      if (scope === 'pessoa') return personPhotos.has(a.id) && a.flag !== 'reject'
      return a.flag !== 'reject'
    })
    return list.sort((a, b) => a.capturedAt - b.capturedAt || a.name.localeCompare(b.name))
  }, [assets, scope, selection, minStars, personPhotos])

  const set = <K extends keyof ExportSettings>(k: K, v: ExportSettings[K]) => {
    const next = { ...settings, [k]: v }
    setSettings(next)
    localStorage.setItem('lys:exportacao', JSON.stringify(next))
  }

  const applyPreset = () => {
    const p = presets.find((x) => x.id === presetId)
    if (!p || !targets.length) return
    updateMany(
      targets.map((t) => t.id),
      (a) => pushHistory(a, `Preset em lote: ${p.name}`, applyPartial(a.adjustments, p.adjustments)),
    )
    notify(`Preset "${p.name}" aplicado em ${targets.length} fotos.`)
  }

  const start = async (toFolder: boolean) => {
    if (!targets.length) return
    let sink
    try {
      sink = toFolder ? (isDesktop() ? await desktopFolderSink() : await folderSink()) : zipSink(`norva-pro-${new Date().toISOString().slice(0, 10)}`, download)
    } catch {
      return // usuário cancelou a escolha da pasta
    }
    if (!sink) return
    setDestination(sink.label)
    setDestDir(sink.dir)
    const j = new ExportJob()
    jobRef.current = j
    const { files } = await j.run(targets, settings, sink, setJob)
    jobRef.current = null
    notify(`${files} ${files === 1 ? 'arquivo exportado' : 'arquivos exportados'} para ${sink.label}.`)
  }

  const running = job && (job.status === 'rodando' || job.status === 'pausado')
  const renameMode: RenameMode = settings.renameMode ?? 'modelo'
  const example = buildFileName(settings.nameTemplate, targets[0] ?? { name: 'IMG_7007.CR3', capturedAt: Date.now(), rating: 0 }, 1, settings.format, new Set(), settings)
  const pct = job ? Math.round((job.done / Math.max(1, job.total)) * 100) : 0

  const scopes: { id: Scope; label: string; count?: number; desc: string }[] = [
    { id: 'escolhidas', label: 'Escolhidas', count: picks, desc: 'Marcadas com P na seleção' },
    { id: 'selecionadas', label: 'Selecionadas', count: selection.size, desc: 'Selecionadas na grade ou na tira' },
    { id: 'estrelas', label: 'Por estrelas', desc: 'A partir de um mínimo de estrelas' },
    { id: 'pessoa', label: 'De uma pessoa', desc: 'Fotos em que um convidado aparece' },
    { id: 'todas', label: 'Todas, menos rejeitadas', desc: 'Tudo o que não foi rejeitado' },
  ]
  const fmtLabel = settings.format === 'image/png' ? 'PNG' : settings.format === 'image/webp' ? 'WebP' : 'JPEG'
  const current = STEPS.find((x) => x.id === step) ?? STEPS[0]

  return (
    <div className="workspace batch">
      <aside className="glass panel batch-side" aria-label="Fila de processamento">
        <h2>
          <Images size={16} /> Fotos do lote
        </h2>
        <div className="batch-count">
          <b>{targets.length}</b>
          <span>{targets.length === 1 ? 'foto neste lote' : 'fotos neste lote'}</span>
        </div>
        <div className="scope-list" role="radiogroup" aria-label="Quais fotos entram no lote">
          {scopes.map((o) => (
            <button key={o.id} className="scope-opt" role="radio" aria-checked={scope === o.id} aria-label={o.label} onClick={() => setScope(o.id)}>
              <span className="scope-dot">{scope === o.id && <Check size={11} strokeWidth={3} />}</span>
              <span className="scope-text">
                <strong>{o.label}</strong>
                <span className="quiet">{o.desc}</span>
              </span>
              {o.count !== undefined && <span className="scope-n">{o.count}</span>}
            </button>
          ))}
        </div>
        {scope === 'estrelas' && (
          <div className="field">
            <label htmlFor="min-stars">
              <Star size={12} /> Mínimo de estrelas
            </label>
            <select id="min-stars" value={minStars} onChange={(e) => setMinStars(Number(e.target.value))}>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? '1 estrela ou mais' : n === 5 ? '5 estrelas' : `${n} estrelas ou mais`}
                </option>
              ))}
            </select>
          </div>
        )}
        {scope === 'pessoa' && (
          <div className="field">
            <label htmlFor="lote-pessoa">
              <User size={12} /> Pessoa
            </label>
            {named.length ? (
              <select id="lote-pessoa" value={personId} onChange={(e) => setPersonId(e.target.value)}>
                <option value="">Escolha a pessoa…</option>
                {named.map((g) => (
                  <option key={g.id} value={g.id}>
                    {`${g.name} (${g.photos.length})`}
                  </option>
                ))}
              </select>
            ) : (
              <div className="quiet">Nenhuma pessoa com nome ainda. Dê nomes na área Pessoas.</div>
            )}
          </div>
        )}
        <div className="divider" />
        {targets.length ? (
          <div className="mosaic mini" aria-label="Prévia das fotos do lote">
            {targets.slice(0, 23).map((t) => (
              <MosaicItem key={t.id} id={t.id} />
            ))}
            {targets.length > 23 && <div className="more">+{targets.length - 23}</div>}
          </div>
        ) : (
          <div className="quiet">Nenhuma foto neste lote. Escolha outro grupo acima ou marque fotos em Selecionar.</div>
        )}
      </aside>

      <main className="glass main panel batch-main">
        <div className="batch-steps" role="tablist" aria-label="O que fazer com o lote">
          {STEPS.map((x) => (
            <button key={x.id} role="tab" aria-selected={step === x.id} aria-label={x.label} className="batch-step" onClick={() => setStep(x.id)}>
              <span className="batch-step-icon">
                <x.Icon size={18} />
              </span>
              <span className="scope-text">
                <strong>{x.label}</strong>
                <span className="quiet">{x.desc}</span>
              </span>
            </button>
          ))}
        </div>

        {job && (
          <section className="batch-card job-card" aria-label="Andamento da exportação">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <strong>
                {job.done} de {job.total} · {job.status}
              </strong>
              {running && job.done > 0 && <span className="quiet">faltam cerca de {formatDuration(job.etaMs)}</span>}
            </div>
            <div className="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
              <div style={{ width: `${pct}%` }} />
            </div>
            <div className="job-body">
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
                {destination && <div className="quiet">Destino: {destination}</div>}
                <div className="row">
                  {job.status === 'rodando' && (
                    <button className="btn" onClick={() => jobRef.current?.pause()}>
                      Pausar
                    </button>
                  )}
                  {job.status === 'pausado' && (
                    <button className="btn" onClick={() => jobRef.current?.resume()}>
                      Retomar
                    </button>
                  )}
                  {running && (
                    <button className="btn warn" onClick={() => jobRef.current?.cancel()}>
                      Cancelar
                    </button>
                  )}
                  {!running && destDir && job.done > 0 && (
                    <button className="btn primary" onClick={() => openFolder(destDir).catch((e) => notify(String(e)))}>
                      <FolderOpen size={15} /> Abrir pasta de destino
                    </button>
                  )}
                  {!running && (
                    <button className="btn" onClick={() => setJob(undefined)}>
                      Novo lote
                    </button>
                  )}
                </div>
                {job.failed.length > 0 && (
                  <div className="list">
                    <h3>Falhas ({job.failed.length})</h3>
                    {job.failed.map((f, i) => (
                      <div key={i} className="row" style={{ justifyContent: 'space-between' }}>
                        <span>{f.name}</span>
                        <span className="quiet">{f.reason}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {job.lastPreview && <img src={job.lastPreview} alt="Última imagem processada" className="job-preview" />}
            </div>
          </section>
        )}

        <div className="batch-head">
          <span className="batch-step-icon big">
            <current.Icon size={22} />
          </span>
          <div>
            <h2 style={{ margin: 0 }}>{current.label}</h2>
            <span className="quiet">
              {targets.length} {targets.length === 1 ? 'foto' : 'fotos'} · {scopes.find((o) => o.id === scope)?.label}
            </span>
          </div>
        </div>

        {step === 'auto' && (
          <section className="batch-card">
            <AutoEditSection api={api} targets={targets} />
          </section>
        )}

        {step === 'preset' && (
          <section className="batch-card" aria-label="Aplicar preset ao lote">
            <p className="quiet" style={{ margin: 0 }}>
              Copia os ajustes de um preset para todas as fotos do lote. Cada foto guarda o passo no histórico, então dá para desfazer uma a uma no editor.
            </p>
            <div className="field">
              <label htmlFor="preset">Preset</label>
              <select id="preset" value={presetId} onChange={(e) => setPresetId(e.target.value)}>
                <option value="">Escolha um preset…</option>
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="row">
              <button className="btn primary" disabled={!presetId || !targets.length || !!running} onClick={applyPreset}>
                <Bookmark size={15} /> Aplicar em {targets.length} fotos
              </button>
              {!presets.length && <span className="quiet">Crie presets no editor.</span>}
            </div>
          </section>
        )}

        {step === 'exportar' && (
          <div className="export-grid">
            <section className="batch-card" aria-label="Opções de exportação">
              <h3>Arquivo</h3>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="fmt">Formato</label>
                  <select id="fmt" value={settings.format} onChange={(e) => set('format', e.target.value as ExportSettings['format'])}>
                    <option value="image/jpeg">JPEG</option>
                    <option value="image/png">PNG</option>
                    <option value="image/webp">WebP</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="cs">Perfil de cor</label>
                  <select id="cs" value={settings.colorSpace ?? 'srgb'} onChange={(e) => set('colorSpace', e.target.value as ExportSettings['colorSpace'])}>
                    <option value="srgb">sRGB (web, redes sociais, laboratórios)</option>
                    <option value="display-p3">Display P3 (cores mais vivas em telas modernas)</option>
                  </select>
                </div>
              </div>
              {settings.format !== 'image/png' && (
                <div className="field">
                  <label htmlFor="q">Qualidade: {settings.quality}</label>
                  <input id="q" type="range" min={50} max={100} value={settings.quality} onChange={(e) => set('quality', Number(e.target.value))} />
                </div>
              )}
              <div className="divider" />
              <h3>Tamanho</h3>
              <div className="field">
                <label htmlFor="edge">Lado maior (px, 0 = original)</label>
                <div className="row">
                  <input id="edge" type="number" min={0} step={100} value={settings.longEdge} onChange={(e) => set('longEdge', Math.max(0, Number(e.target.value)))} style={{ width: 120 }} />
                  {[0, 1080, 2048, 3000].map((n) => (
                    <button key={n} className="chip" aria-label={n ? `Lado maior ${n} px` : "Lado maior original"} aria-pressed={settings.longEdge === n} onClick={() => set('longEdge', n)}>
                      {n ? `${n}` : 'Original'}
                    </button>
                  ))}
                </div>
              </div>
              <div className="divider" />
              <h3>Nome e marca</h3>
              <div className="form-grid">
                <div className="field rename-field">
                  <label htmlFor="rename">Renomear para</label>
                  <select id="rename" value={renameMode} onChange={(e) => set('renameMode', e.target.value as RenameMode)}>
                    {RENAME_MODES.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  {(renameMode === 'texto-original' || renameMode === 'texto-seq') && (
                    <>
                      <label htmlFor="rename-text">Texto personalizado</label>
                      <input id="rename-text" type="text" placeholder="Ex.: DS" value={settings.customText ?? ''} onChange={(e) => set('customText', e.target.value)} />
                    </>
                  )}
                  {renameMode === 'modelo' && (
                    <>
                      <label htmlFor="name">Modelo do nome</label>
                      <input id="name" type="text" value={settings.nameTemplate} onChange={(e) => set('nameTemplate', e.target.value)} />
                      <span className="quiet">Use {'{nome}'}, {'{seq}'}, {'{data}'} e {'{estrelas}'}. Ex.: casamento-{'{seq}'}</span>
                    </>
                  )}
                  <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
                    {renameMode !== 'original' && renameMode !== 'data-nome' && (
                      <label className="inline-field">
                        Número inicial
                        <input type="number" aria-label="Número inicial" min={0} value={settings.startNumber ?? 1} onChange={(e) => set('startNumber', Math.max(0, Math.round(Number(e.target.value) || 0)))} style={{ width: 90 }} />
                      </label>
                    )}
                    <label className="inline-field">
                      Extensões
                      <select aria-label="Extensões" value={settings.extCase ?? 'min'} onChange={(e) => set('extCase', e.target.value as 'min' | 'mai')}>
                        <option value="min">Minúsculas (.jpg)</option>
                        <option value="mai">Maiúsculas (.JPG)</option>
                      </select>
                    </label>
                  </div>
                  <span className="quiet rename-example">
                    Exemplo: <b data-no-tr>{example}</b>
                  </span>
                </div>
                <div className="field">
                  <label htmlFor="wm">Marca d'água (texto)</label>
                  <input id="wm" type="text" placeholder="Sem marca d'água" value={settings.watermark} onChange={(e) => set('watermark', e.target.value)} />
                </div>
              </div>
              {settings.watermark && (
                <div className="field">
                  <label htmlFor="wmo">Opacidade: {settings.watermarkOpacity}%</label>
                  <input id="wmo" type="range" min={10} max={100} value={settings.watermarkOpacity} onChange={(e) => set('watermarkOpacity', Number(e.target.value))} />
                </div>
              )}
            </section>
            <section className="batch-card export-summary" aria-label="Resumo da exportação">
              <h3>Resumo</h3>
              <dl className="summary">
                <dt>Fotos</dt>
                <dd>{targets.length}</dd>
                <dt>Formato</dt>
                <dd>
                  {fmtLabel}
                  {settings.format !== 'image/png' ? ` · ${settings.quality}` : ''}
                </dd>
                <dt>Tamanho</dt>
                <dd>{settings.longEdge ? `${settings.longEdge} px` : 'Original'}</dd>
                <dt>Cor</dt>
                <dd>{settings.colorSpace === 'display-p3' ? 'Display P3' : 'sRGB'}</dd>
                <dt>Marca d'água</dt>
                <dd>{settings.watermark || 'Nenhuma'}</dd>
              </dl>
              {(canWriteToFolder() || isDesktop()) && (
                <button className="btn primary wide" disabled={!targets.length || !!running} onClick={() => start(true)}>
                  <FolderDown size={16} /> Exportar para uma pasta
                </button>
              )}
              <button className={`btn wide ${canWriteToFolder() || isDesktop() ? '' : 'primary'}`} disabled={!targets.length || !!running} onClick={() => start(false)}>
                <FileArchive size={16} /> Exportar em ZIP
              </button>
              <span className="quiet">Lotes grandes em ZIP são divididos em partes de 100 fotos. A exportação aplica todos os ajustes e grava o perfil de cor no arquivo. Na dúvida, use sRGB.</span>
            </section>
          </div>
        )}

        {step === 'galeria' &&
          (running ? (
            <section className="batch-card quiet">Aguarde a exportação atual terminar para criar a galeria.</section>
          ) : (
            <section className="batch-card">
              <GallerySection
                api={api}
                targets={targets}
                download={download}
                onJob={(j, s, label) => {
                  if (j) jobRef.current = j
                  else jobRef.current = null
                  if (s) setJob(s)
                  if (label) setDestination(label)
                }}
              />
            </section>
          ))}
      </main>
    </div>
  )
}
