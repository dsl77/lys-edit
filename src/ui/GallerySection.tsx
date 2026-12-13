import { addHosted, HostedGalleries } from './HostedGalleries'
import { FileArchive, FolderDown, Globe, ImagePlus, Stamp, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { CatalogApi } from '../App'
import { canWriteToFolder, drawWatermark, ExportJob, folderSink, zipSink, type ExportSettings, type JobState } from '../core/exporter'
import { getLogo, getThumbnail, removeLogo, saveLogo } from '../core/catalog'
import { Slider } from './controls'
import { desktopFolderSink, isDesktop } from '../core/desktop'
import { DEFAULT_GALLERY, gallerySink, type GalleryOptions } from '../core/gallery'
import type { AssetMeta } from '../core/types'
import { currentLang, LANGS, type Lang } from '../i18n'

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
  onJob,
  download,
}: {
  api: CatalogApi
  targets: AssetMeta[]
  onJob: (j: ExportJob | null, s: JobState | undefined, label?: string) => void
  download: (blob: Blob, name: string) => void
}) {
  const [opt, setOptState] = useState<GalleryOptions>(loadOpts)
  const [size, setSize] = useState(2048)
  const [hostedVer, setHostedVer] = useState(0)
  const [logo, setLogo] = useState<ImageBitmap>()
  const logoInput = useRef<HTMLInputElement>(null)
  const preview = useRef<HTMLCanvasElement>(null)

  // Logotipo guardado no catálogo: decodifica uma vez ao abrir.
  useEffect(() => {
    let alive = true
    getLogo().then(async (b) => {
      if (b && alive) setLogo(await createImageBitmap(b))
    })
    return () => {
      alive = false
    }
  }, [])
  const pickLogo = async (f: File | undefined) => {
    if (!f) return
    try {
      const bmp = await createImageBitmap(f)
      await saveLogo(f)
      setLogo(bmp)
      set('wmLogo', true)
    } catch {
      api.notify('Não foi possível ler esse logotipo. Use PNG, JPEG ou WebP.')
    }
  }
  const wmText = (opt.wmText || opt.studio).trim()
  const wm = {
    watermark: opt.wmOn ? wmText : '',
    watermarkOpacity: opt.wmOpacity,
    watermarkMode: opt.wmMode,
    watermarkSize: opt.wmSize,
    watermarkLogo: opt.wmOn && opt.wmLogo ? logo : undefined,
  }

  // Prévia da marca d'água sobre a primeira foto do lote.
  const firstId = targets[0]?.id
  useEffect(() => {
    let alive = true
    const c = preview.current
    if (!c || !firstId) return
    getThumbnail(firstId).then(async (b) => {
      if (!b || !alive) return
      const bmp = await createImageBitmap(b)
      const off = new OffscreenCanvas(bmp.width, bmp.height)
      const ctx = off.getContext('2d')!
      ctx.drawImage(bmp, 0, 0)
      bmp.close()
      if (wm.watermark || wm.watermarkLogo) drawWatermark(ctx, off.width, off.height, wm)
      if (!alive) return
      c.width = off.width
      c.height = off.height
      c.getContext('2d')!.drawImage(off, 0, 0)
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstId, opt.wmOn, wmText, opt.wmMode, opt.wmOpacity, opt.wmSize, opt.wmLogo, logo])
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
    const sink = gallerySink(inner, id, { ...opt, title, lang: opt.lang ?? currentLang() })
    const settings: ExportSettings = {
      format: 'image/jpeg',
      quality: 85,
      longEdge: size,
      nameTemplate: '{seq}-{nome}',
      ...wm,
    }
    const j = new ExportJob()
    onJob(j, undefined, sink.label)
    const { files } = await j.run(targets, settings, sink, (s) => onJob(j, s, sink.label))
    onJob(null, undefined)
    const dir = (inner as { dir?: string }).dir
    if (files && isDesktop() && dir) {
      addHosted(dir, title)
      setHostedVer((v) => v + 1)
      api.notify(`Galeria "${title}" criada com ${files} fotos em ${sink.label}. Ela já está em "Galeria neste computador": ligue para mandar o link ao cliente.`)
    } else if (files) api.notify(`Galeria "${title}" criada com ${files} fotos em ${sink.label}. Abra o index.html ou publique a pasta.`)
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
        <div className="field">
          <label htmlFor="g-lang">Idioma da galeria</label>
          <select id="g-lang" value={opt.lang ?? currentLang()} onChange={(e) => set('lang', e.target.value as Lang)}>
            {LANGS.map((l) => (
              <option key={l.id} value={l.id} data-no-tr>
                {l.label}
              </option>
            ))}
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
      </div>
      <div className="wm-box">
        <div className="wm-controls">
          <label className="row" style={{ gap: 8 }}>
            <input type="checkbox" checked={opt.wmOn} onChange={(e) => set('wmOn', e.target.checked)} />
            <Stamp size={14} /> <strong>Marca d'água do fotógrafo</strong>
          </label>
          {opt.wmOn && (
            <>
              <div className="field">
                <label htmlFor="g-wm">Texto da marca d'água</label>
                <input id="g-wm" type="text" placeholder={opt.studio || 'Ex.: © Studio Luz'} value={opt.wmText} onChange={(e) => set('wmText', e.target.value)} />
              </div>
              <div className="row" style={{ gap: 6 }} role="radiogroup" aria-label="Posição da marca d'água">
                {(
                  [
                    ['canto', 'Canto'],
                    ['centro', 'Centro'],
                    ['mosaico', 'Mosaico'],
                  ] as const
                ).map(([m, label]) => (
                  <button key={m} className="chip" role="radio" aria-checked={opt.wmMode === m} aria-pressed={opt.wmMode === m} onClick={() => set('wmMode', m)}>
                    {label}
                  </button>
                ))}
              </div>
              <Slider label="Opacidade da marca" value={opt.wmOpacity} min={5} max={100} defaultValue={35} onChange={(v) => set('wmOpacity', v)} format={(v) => `${v}%`} />
              <Slider label="Tamanho da marca" value={opt.wmSize} min={50} max={200} defaultValue={100} onChange={(v) => set('wmSize', v)} format={(v) => `${v}%`} />
              <div className="row">
                <button className="btn small" onClick={() => logoInput.current?.click()}>
                  <ImagePlus size={14} /> {logo ? 'Trocar logotipo' : 'Escolher logotipo'}
                </button>
                {logo && (
                  <>
                    <label className="row quiet">
                      <input type="checkbox" checked={opt.wmLogo} onChange={(e) => set('wmLogo', e.target.checked)} /> Usar logotipo
                    </label>
                    <button
                      className="icon-btn"
                      aria-label="Remover logotipo"
                      onClick={async () => {
                        await removeLogo()
                        setLogo(undefined)
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </>
                )}
                <input ref={logoInput} type="file" accept="image/png,image/webp,image/jpeg,image/svg+xml" hidden aria-label="Logotipo do fotógrafo" onChange={(e) => { pickLogo(e.target.files?.[0]); e.target.value = '' }} />
              </div>
              {!wmText && !logo && <span className="quiet" style={{ color: 'var(--warn)' }}>Escreva um texto ou escolha um logotipo.</span>}
            </>
          )}
        </div>
        {firstId && <canvas ref={preview} className="wm-preview" role="img" aria-label="Prévia da marca d'água" />}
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
      {isDesktop() && <HostedGalleries notify={api.notify} version={hostedVer} />}
    </section>
  )
}
