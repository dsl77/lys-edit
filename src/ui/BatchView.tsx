import { Bookmark, Download, Images, FileArchive, FolderDown, PackageCheck, Settings2 } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import type { CatalogApi } from '../App'
import { applyPartial } from '../core/adjustments'
import { canWriteToFolder, DEFAULT_EXPORT, ExportJob, folderSink, formatDuration, zipSink, type ExportSettings, type JobState } from '../core/exporter'
import { pushHistory } from '../core/history'
import { useThumb } from './useThumb'
import { AutoEditSection } from './AutoEditSection'
import { GallerySection } from './GallerySection'
import { desktopFolderSink, isDesktop } from '../core/desktop'

function MosaicItem({ id }: { id: string }) {
  const url = useThumb(id)
  return <div>{url && <img src={url} alt="" loading="lazy" />}</div>
}

type Scope = 'escolhidas' | 'selecionadas' | 'estrelas' | 'todas'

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
  const [scope, setScope] = useState<Scope>(assets.some((a) => a.flag === 'pick') ? 'escolhidas' : 'todas')
  const [minStars, setMinStars] = useState(3)
  const [settings, setSettings] = useState<ExportSettings>(() => {
    try {
      return { ...DEFAULT_EXPORT, ...JSON.parse(localStorage.getItem('lys:exportacao') ?? '{}') }
    } catch {
      return DEFAULT_EXPORT
    }
  })
  const [job, setJob] = useState<JobState>()
  const [destination, setDestination] = useState<string>()
  const jobRef = useRef<ExportJob | null>(null)
  const [presetId, setPresetId] = useState<string>('')

  const targets = useMemo(() => {
    const list = assets.filter((a) => {
      if (scope === 'escolhidas') return a.flag === 'pick'
      if (scope === 'selecionadas') return selection.has(a.id)
      if (scope === 'estrelas') return a.rating >= minStars
      return a.flag !== 'reject'
    })
    return list.sort((a, b) => a.capturedAt - b.capturedAt || a.name.localeCompare(b.name))
  }, [assets, scope, selection, minStars])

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
    const j = new ExportJob()
    jobRef.current = j
    const { files } = await j.run(targets, settings, sink, setJob)
    jobRef.current = null
    notify(`${files} ${files === 1 ? 'arquivo exportado' : 'arquivos exportados'} para ${sink.label}.`)
  }

  const running = job && (job.status === 'rodando' || job.status === 'pausado')
  const pct = job ? Math.round((job.done / Math.max(1, job.total)) * 100) : 0

  return (
    <div className="workspace">
      <main className="glass main panel" aria-label="Fila de processamento">
        <h2>
          <PackageCheck size={16} /> Lote
        </h2>
        <div className="row">
          {(
            [
              ['escolhidas', `Escolhidas (${assets.filter((a) => a.flag === 'pick').length})`],
              ['selecionadas', `Selecionadas (${selection.size})`],
              ['estrelas', 'Por estrelas'],
              ['todas', 'Todas, menos rejeitadas'],
            ] as const
          ).map(([id, label]) => (
            <button key={id} className="chip" aria-pressed={scope === id} onClick={() => setScope(id)}>
              {label}
            </button>
          ))}
          {scope === 'estrelas' && (
            <label className="row quiet">
              mínimo
              <select value={minStars} onChange={(e) => setMinStars(Number(e.target.value))} className="btn small">
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {'★'.repeat(n)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <div className="muted">{targets.length} fotos neste lote.</div>

        <div className="divider" />
        <AutoEditSection api={api} targets={targets} />

        <div className="divider" />
        <h3>
          <Bookmark size={13} /> Aplicar preset ao lote
        </h3>
        <div className="row">
          <select className="btn" value={presetId} onChange={(e) => setPresetId(e.target.value)} aria-label="Preset">
            <option value="">Escolha um preset…</option>
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button className="btn" disabled={!presetId || !targets.length || !!running} onClick={applyPreset}>
            Aplicar em {targets.length} fotos
          </button>
          {!presets.length && <span className="quiet">Crie presets no editor.</span>}
        </div>

        <div className="divider" />
        <h3>
          <Download size={13} /> Exportação
        </h3>
        {job ? (
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <div style={{ flex: '1 1 320px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                <div style={{ width: `${pct}%` }} />
              </div>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span>
                  {job.done} de {job.total} · {job.status}
                </span>
                {running && job.done > 0 && <span className="quiet">faltam cerca de {formatDuration(job.etaMs)}</span>}
              </div>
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
            {job.lastPreview && <img src={job.lastPreview} alt="Última imagem processada" style={{ maxWidth: 320, maxHeight: 240, borderRadius: 8, background: 'var(--neutral)' }} />}
          </div>
        ) : (
          <div className="row">
            {(canWriteToFolder() || isDesktop()) && (
              <button className="btn primary" disabled={!targets.length} onClick={() => start(true)}>
                <FolderDown size={16} /> Exportar para uma pasta
              </button>
            )}
            <button className={`btn ${(canWriteToFolder() || isDesktop()) ? '' : 'primary'}`} disabled={!targets.length} onClick={() => start(false)}>
              <FileArchive size={16} /> Exportar em ZIP
            </button>
            <span className="quiet">Lotes grandes em ZIP são divididos em partes de 100 fotos.</span>
          </div>
        )}
        {!running && (
          <>
            <div className="divider" />
            <GallerySection
              api={api}
              targets={targets}
              watermark={{ text: settings.watermark, opacity: settings.watermarkOpacity }}
              download={download}
              onJob={(j, s, label) => {
                if (j) jobRef.current = j
                else jobRef.current = null
                if (s) setJob(s)
                if (label) setDestination(label)
              }}
            />
          </>
        )}
        <div className="divider" />
        <h3>
          <Images size={13} /> Fotos neste lote
        </h3>
        {targets.length ? (
          <div className="mosaic">
            {targets.slice(0, 47).map((t) => (
              <MosaicItem key={t.id} id={t.id} />
            ))}
            {targets.length > 47 && <div className="more">+{targets.length - 47}</div>}
          </div>
        ) : (
          <div className="quiet">Nenhuma foto neste lote.</div>
        )}
      </main>

      <aside className="glass panel side-r" aria-label="Opções de exportação">
        <h2>
          <Settings2 size={16} /> Opções de saída
        </h2>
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
        {settings.format !== 'image/png' && (
          <div className="field">
            <label htmlFor="q">Qualidade: {settings.quality}</label>
            <input id="q" type="range" min={50} max={100} value={settings.quality} onChange={(e) => set('quality', Number(e.target.value))} />
          </div>
        )}
        <div className="field">
          <label htmlFor="edge">Lado maior (px, 0 = original)</label>
          <input id="edge" type="number" min={0} step={100} value={settings.longEdge} onChange={(e) => set('longEdge', Math.max(0, Number(e.target.value)))} />
          <div className="row">
            {[0, 1080, 2048, 3000].map((n) => (
              <button key={n} className="chip" aria-pressed={settings.longEdge === n} onClick={() => set('longEdge', n)}>
                {n ? `${n}` : 'Original'}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <label htmlFor="name">Nome dos arquivos</label>
          <input id="name" type="text" value={settings.nameTemplate} onChange={(e) => set('nameTemplate', e.target.value)} />
          <span className="quiet">Use {'{nome}'}, {'{seq}'}, {'{data}'} e {'{estrelas}'}. Ex.: casamento-{'{seq}'}</span>
        </div>
        <div className="field">
          <label htmlFor="wm">Marca d'água (texto)</label>
          <input id="wm" type="text" placeholder="Sem marca d'água" value={settings.watermark} onChange={(e) => set('watermark', e.target.value)} />
        </div>
        {settings.watermark && (
          <div className="field">
            <label htmlFor="wmo">Opacidade: {settings.watermarkOpacity}%</label>
            <input id="wmo" type="range" min={10} max={100} value={settings.watermarkOpacity} onChange={(e) => set('watermarkOpacity', Number(e.target.value))} />
          </div>
        )}
        <div className="quiet">A exportação aplica todos os ajustes na resolução escolhida e grava o perfil de cor no arquivo. Na dúvida, use sRGB.</div>
      </aside>
    </div>
  )
}
