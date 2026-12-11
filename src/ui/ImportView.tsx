import { useRef, useState } from 'react'
import type { CatalogApi } from '../App'
import { clearCatalog, importFiles, SUPPORTED_TYPES, type ImportProgress } from '../core/catalog'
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

  const run = async (files: File[]) => {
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
          await run(await collectFiles(e.dataTransfer.items))
        }}
      >
        <h1 style={{ fontSize: 24 }}>Traga as fotos do ensaio</h1>
        <p className="muted" style={{ maxWidth: 520, margin: 0 }}>
          Arraste arquivos ou pastas para cá. Cada arquivo é verificado por SHA-256 ao ser gravado no catálogo, duplicatas
          são ignoradas e a análise de nitidez e exposição roda na hora, no seu computador. Nada é enviado para a internet.
        </p>
        <div className="row" style={{ justifyContent: 'center' }}>
          <button className="btn primary" disabled={busy} onClick={() => fileInput.current?.click()}>
            Escolher fotos
          </button>
          <button className="btn" disabled={busy} onClick={() => folderInput.current?.click()}>
            Escolher pasta
          </button>
        </div>
        <p className="quiet" style={{ margin: 0 }}>
          RAW de Canon, Nikon, Sony, Fujifilm, Panasonic, Olympus, Pentax, Leica, Hasselblad, Phase One e DNG; também JPEG, PNG, WebP e AVIF.
        </p>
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
        <h2>Catálogo</h2>
        <div className="muted">
          {api.assets.length} fotos no catálogo deste navegador.
        </div>
        <button className="btn" disabled={!api.assets.length} onClick={() => api.go('selecionar')}>
          Ir para a seleção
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
          Esvaziar catálogo
        </button>
      </aside>
    </div>
  )
}
