import { FileArchive, FolderDown, Globe } from 'lucide-react'
import { useState } from 'react'
import type { CatalogApi } from '../App'
import { canWriteToFolder, ExportJob, folderSink, zipSink, type ExportSettings, type JobState } from '../core/exporter'
import { desktopFolderSink, isDesktop } from '../core/desktop'
import { DEFAULT_GALLERY, gallerySink, type GalleryOptions } from '../core/gallery'
import type { AssetMeta } from '../core/types'

function loadOpts(): GalleryOptions {
  try {
    return { ...DEFAULT_GALLERY, ...JSON.parse(localStorage.getItem('lys:galeria') ?? '{}'), password: '' }
  } catch {
    return DEFAULT_GALLERY
  }
}

/**
 * Galeria para o cliente escolher as favoritas. Gera uma pasta ou ZIP com as fotos em tamanho de
 * tela e um index.html; o cliente devolve um código de seleção, que se cola em Selecionar.
 */
export function GallerySection({
  api,
  targets,
  watermark,
  onJob,
  download,
}: {
  api: CatalogApi
  targets: AssetMeta[]
  watermark: { text: string; opacity: number }
  onJob: (j: ExportJob | null, s: JobState | undefined, label?: string) => void
  download: (blob: Blob, name: string) => void
}) {
  const [opt, setOptState] = useState<GalleryOptions>(loadOpts)
  const [useWm, setUseWm] = useState(!!watermark.text)
  const [size, setSize] = useState(2048)
  const set = <K extends keyof GalleryOptions>(k: K, v: GalleryOptions[K]) => {
    const next = { ...opt, [k]: v }
    setOptState(next)
    const { password: _omit, ...keep } = next
    void _omit
    localStorage.setItem('lys:galeria', JSON.stringify(keep))
  }

  const create = async (toFolder: boolean) => {
    if (!targets.length) return
    const title = opt.title.trim() || 'Galeria'
    const slug = title.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'galeria'
    let inner
    try {
      inner = toFolder ? (isDesktop() ? await desktopFolderSink() : await folderSink()) : zipSink(`galeria-${slug}`, download, Number.POSITIVE_INFINITY)
    } catch {
      return
    }
    if (!inner) return
    const id = crypto.randomUUID().replace(/-/g, '').slice(0, 12)
    const sink = gallerySink(inner, id, { ...opt, title })
    const settings: ExportSettings = {
      format: 'image/jpeg',
      quality: 85,
      longEdge: size,
      nameTemplate: '{seq}-{nome}',
      watermark: useWm ? watermark.text : '',
      watermarkOpacity: watermark.opacity,
    }
    const j = new ExportJob()
    onJob(j, undefined, sink.label)
    const { files } = await j.run(targets, settings, sink, (s) => onJob(j, s, sink.label))
    onJob(null, undefined)
    if (files) api.notify(`Galeria "${title}" criada com ${files} fotos em ${sink.label}. Abra o index.html ou publique a pasta.`)
  }

  return (
    <section className="gallery-sec" aria-label="Galeria para o cliente">
      <h3>
        <Globe size={13} /> Galeria para o cliente
      </h3>
      <p className="quiet" style={{ margin: 0 }}>
        Uma página com as fotos do lote para o cliente marcar as favoritas e comentar, no celular ou no computador. Funciona sem servidor: abra o index.html, envie o ZIP ou publique a pasta em qualquer hospedagem. O cliente devolve um código, que você cola em Selecionar → Seleção do cliente.
      </p>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="g-title">Título da galeria</label>
          <input id="g-title" type="text" placeholder="Ex.: Casamento Ana e Leo" value={opt.title} onChange={(e) => set('title', e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="g-studio">Nome do estúdio</label>
          <input id="g-studio" type="text" placeholder="Ex.: Studio Luz" value={opt.studio} onChange={(e) => set('studio', e.target.value)} />
        </div>
        <div className="field wide">
          <label htmlFor="g-msg">Mensagem para o cliente</label>
          <input id="g-msg" type="text" value={opt.message} onChange={(e) => set('message', e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="g-pass">Senha (opcional)</label>
          <input id="g-pass" type="text" autoComplete="off" placeholder="Sem senha" value={opt.password} onChange={(e) => set('password', e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="g-exp">Válida até (opcional)</label>
          <input id="g-exp" type="date" value={opt.expires} onChange={(e) => set('expires', e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="g-max">Limite de favoritas (0 = sem limite)</label>
          <input id="g-max" type="number" min={0} step={1} value={opt.maxFavorites} onChange={(e) => set('maxFavorites', Math.max(0, Math.round(Number(e.target.value) || 0)))} />
        </div>
        <div className="field">
          <label htmlFor="g-size">Tamanho das fotos na galeria</label>
          <select id="g-size" value={size} onChange={(e) => setSize(Number(e.target.value))}>
            <option value={1600}>1600 px (mais leve)</option>
            <option value={2048}>2048 px (recomendado)</option>
            <option value={3000}>3000 px (telas grandes)</option>
          </select>
        </div>
      </div>
      <div className="auto-opts">
        <label className="row quiet">
          <input type="checkbox" checked={opt.allowDownload} onChange={(e) => set('allowDownload', e.target.checked)} /> Permitir que o cliente baixe as fotos
        </label>
        <label className="row quiet">
          <input type="checkbox" checked={opt.embed} onChange={(e) => set('embed', e.target.checked)} /> Fotos dentro do arquivo da galeria
        </label>
        <label className="row quiet">
          <input type="checkbox" checked={useWm} disabled={!watermark.text} onChange={(e) => setUseWm(e.target.checked)} /> Usar a marca d'água das opções de saída
        </label>
      </div>
      <div className="row">
        {(canWriteToFolder() || isDesktop()) && (
          <button className="btn primary" disabled={!targets.length} onClick={() => create(true)}>
            <FolderDown size={16} /> Criar galeria numa pasta
          </button>
        )}
        <button className={`btn ${canWriteToFolder() || isDesktop() ? '' : 'primary'}`} disabled={!targets.length} onClick={() => create(false)}>
          <FileArchive size={16} /> Criar galeria em ZIP
        </button>
        <span className="quiet">{targets.length} fotos.{opt.embed ? ' Sai um arquivo só (index.html).' : ''} Sem download, a galeria bloqueia botão direito, arrastar e salvar; para proteger de verdade contra cópia, use também a marca d'água.</span>
      </div>
    </section>
  )
}
