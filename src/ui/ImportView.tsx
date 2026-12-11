import { Aperture, ArrowRight, FolderOpen, ImagePlus, Library, ShieldCheck, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { CatalogApi } from '../App'
import { clearCatalog, importFiles, SUPPORTED_TYPES, type ImportItem, type ImportProgress } from '../core/catalog'
import { isDesktop, onDropPaths, pickFolders, pickPhotos, scanPaths } from '../core/desktop'
import { RAW_EXTENSIONS } from '../core/raw'
import { forgetThumbs } from './useThumb'

async function collectFiles(items: DataTransferItemList): Promise<File[]> {
  const out: File[] = []
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) {
      out.push(await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej)))
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader()
      let batch: FileSystemEntry[]
      do {
        batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej))
        for (const e of batch) await walk(e)
      } while (batch.length)
    }
  }
  const entries = [...items].map((i) => i.webkitGetAsEntry()).filter((e): e is FileSystemEntry => !!e)
  for (const e of entries) await walk(e)
  return out
}

export function ImportView({ api }: { api: CatalogApi }) {
  const [over, setOver] = useState(false)
  const [progress, setProgress] = useState<ImportProgress>()
  const [busy, setBusy] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const folderInput = useRef<HTMLInputElement>(null)

  const desktop = isDesktop()
  const run = async (files: ImportItem[]) => {
    if (!files.length || busy) return
    setBusy(true)
    const before = api.assets.length
    try {
      const next = await importFiles(files, api.assets, setProgress)
      api.setAssets(next)
      const added = next.length - before
      if (!api.activeId && next[0]) api.setActiveId(next[0].id)
      api.notify(`${added} ${added === 1 ? 'foto importada' : 'fotos importadas'} e verificadas.`)
    } finally {
      setBusy(false)
    }
  }

  // Desktop: caminhos (de diálogo ou arrastados) viram uma lista de fotos, sem copiar nada.
  const runPaths = async (paths: string[]) => {
    if (!paths.length) return
    const entries = await scanPaths(paths)
    if (!entries.length) return api.notify('Nenhuma foto encontrada nesses locais.')
    await run(entries.map((entry) => ({ entry })))
  }
  const runPathsRef = useRef(runPaths)
  useEffect(() => {
    runPathsRef.current = runPaths
  })
  useEffect(() => {
    if (!desktop) return
    let off: (() => void) | undefined
    let dead = false
    onDropPaths((p) => runPathsRef.current(p), setOver).then((f) => (dead ? f() : (off = f)))
    return () => {
      dead = true
      off?.()
    }
  }, [desktop])

  const clearAll = async () => {
    if (!api.assets.length) return
    if (!window.confirm(`Remover as ${api.assets.length} fotos do catálogo deste navegador? Os arquivos no seu computador não são afetados.`)) return
    const ids = api.assets.map((a) => a.id)
    await clearCatalog(ids)
    forgetThumbs(ids)
    api.setAssets([])
    api.setActiveId(undefined)
    api.setSelection(new Set())
    setProgress(undefined)
  }

  const pct = progress ? Math.round((progress.done / Math.max(1, progress.total)) * 100) : 0

  return (
    <div className="workspace">
      <section
        className={`glass main panel drop ${over ? 'over' : ''}`}
        aria-label="Importar fotos"
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={async (e) => {
          e.preventDefault()
          setOver(false)
          if (desktop) return // no desktop o arrasto chega como caminhos (onDropPaths)
          await run(await collectFiles(e.dataTransfer.items))
        }}
      >
        <div className="hero-icon">
          <Aperture size={44} strokeWidth={1.5} />
        </div>
        <h1>Traga as fotos do ensaio</h1>
        <p className="muted" style={{ maxWidth: 540, margin: 0, fontSize: 14, lineHeight: 1.55 }}>
          {desktop
            ? 'Arraste pastas ou fotos para cá. As fotos continuam nas suas pastas: o catálogo guarda só o endereço, a miniatura e as edições. Duplicatas são ignoradas e a IA analisa foco, exposição e rostos na hora.'
            : 'Arraste arquivos ou pastas para cá. Cada arquivo é verificado ao ser gravado, duplicatas são ignoradas e a IA analisa foco, exposição e rostos na hora.'}
        </p>
        <div className="row" style={{ justifyContent: 'center' }}>
          {desktop ? (
            <>
              <button className="btn primary big" disabled={busy} onClick={async () => runPaths(await pickFolders())}>
                <FolderOpen size={18} />
                Adicionar pastas
              </button>
              <button className="btn big" disabled={busy} onClick={async () => runPaths(await pickPhotos())}>
                <ImagePlus size={18} />
                Adicionar fotos
              </button>
            </>
          ) : (
            <>
              <button className="btn primary big" disabled={busy} onClick={() => fileInput.current?.click()}>
                <ImagePlus size={18} />
                Escolher fotos
              </button>
              <button className="btn big" disabled={busy} onClick={() => folderInput.current?.click()}>
                <FolderOpen size={18} />
                Escolher pasta
              </button>
            </>
          )}
        </div>
        <div className="formats" aria-label="Formatos aceitos">
          {['Canon CR2/CR3', 'Nikon NEF', 'Sony ARW', 'Fujifilm RAF', 'Panasonic RW2', 'Olympus ORF', 'Pentax PEF', 'Leica', 'Hasselblad', 'Phase One', 'DNG', 'JPEG', 'PNG', 'WebP', 'AVIF'].map((f) => (
            <span key={f}>{f}</span>
          ))}
        </div>
        <span className="privacy">
          <ShieldCheck size={14} /> Tudo é processado no seu computador. Nada é enviado para a internet.
        </span>
        <input
          ref={fileInput}
          type="file"
          multiple
          accept={[...SUPPORTED_TYPES, ...RAW_EXTENSIONS.map((e) => `.${e}`)].join(',')}
          className="sr-only"
          onChange={(e) => {
            run([...(e.target.files ?? [])])
            e.target.value = ''
          }}
        />
        <input
          ref={folderInput}
          type="file"
          multiple
          className="sr-only"
          {...({ webkitdirectory: '' } as object)}
          onChange={(e) => {
            run([...(e.target.files ?? [])])
            e.target.value = ''
          }}
        />
        {progress && (
          <div style={{ width: 'min(520px, 100%)', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
              <div style={{ width: `${pct}%` }} />
            </div>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span>
                {progress.done} de {progress.total}
              </span>
              <span className="quiet">{busy ? progress.current : 'Concluído'}</span>
            </div>
          </div>
        )}
      </section>

      <aside className="glass panel side-r" aria-label="Resumo da importação">
        <h2>
          <Library size={16} /> Catálogo
        </h2>
        <div className="catalog-count">
          <b>{api.assets.length}</b>
          <span className="muted">{api.assets.length === 1 ? 'foto no catálogo' : 'fotos no catálogo'}</span>
        </div>
        <button className="btn primary" disabled={!api.assets.length} onClick={() => api.go('selecionar')}>
          Ir para a seleção <ArrowRight size={16} />
        </button>
        {progress && progress.skipped.length > 0 && (
          <>
            <div className="divider" />
            <h3>Não importadas ({progress.skipped.length})</h3>
            <div className="list">
              {progress.skipped.slice(0, 200).map((s, i) => (
                <div key={i} className="row" style={{ justifyContent: 'space-between' }}>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 170 }}>{s.name}</span>
                  <span className="quiet">{s.reason}</span>
                </div>
              ))}
            </div>
          </>
        )}
        <div className="spacer" />
        <button className="btn warn" disabled={!api.assets.length || busy} onClick={clearAll}>
          <Trash2 size={15} /> Esvaziar catálogo
        </button>
      </aside>
    </div>
  )
}
