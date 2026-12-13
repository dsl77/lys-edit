import { Aperture, ArrowRight, Camera, FolderOpen, FolderPlus, HardDriveDownload, ImagePlus, Library, Loader2, Plug, Radar, RefreshCw, ShieldCheck, Trash2, Unplug, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { CatalogApi } from '../App'
import { clearCatalog, importFiles, mergeImported, SUPPORTED_TYPES, type ImportItem, type ImportProgress } from '../core/catalog'
import { cameraList, isDesktop, onDropPaths, pickFolder, pickFolders, pickLrcat, pickPhotos, scanPaths, type CameraItem } from '../core/desktop'
import { importLrcat, lrcatName, type LrTarget } from '../core/lrcatImport'
import { loadProjects } from '../core/catalog'
import type { Project } from '../core/types'
import { createPortal } from 'react-dom'
import { connectCamera, disconnectCamera, loadCameraPrefs, saveCameraPrefs, shootCamera, useCamera, type CameraPrefs } from '../core/tether'
import { subfolderFor } from '../core/ingest'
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
      // A cópia para pasta de trabalho/backup só vale para caminhos do disco (desktop).
      const next = await importFiles(files, api.assets, setProgress, desktop ? api.ingest : undefined)
      api.setAssets((prev) => mergeImported(prev, next))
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

  // Catálogo do Lightroom Classic: fotos no lugar, com estrelas, marcações, ajustes e coleções.
  // Antes de importar, o fotógrafo escolhe o projeto de destino (novo com o nome do catálogo, o atual ou outro).
  const [lrAsk, setLrAsk] = useState<{ path: string; projects: Project[]; current?: Project }>()
  const runLrcat = async () => {
    if (!desktop) return api.notify('A importação do catálogo do Lightroom (.lrcat) funciona no app de computador do NORVA Pro, que lê as fotos direto das suas pastas.')
    const path = await pickLrcat()
    if (!path || busy) return
    const { projects } = await loadProjects()
    let current: Project | undefined
    try {
      const sc = JSON.parse(localStorage.getItem('lys:biblioteca-escopo') ?? '') as { kind: string; id?: string }
      if (sc.kind === 'projeto') current = projects.find((p) => p.id === sc.id)
    } catch {
      /* sem projeto aberto */
    }
    setLrAsk({ path, projects, current })
  }
  const doLrcat = async (path: string, target: LrTarget) => {
    setLrAsk(undefined)
    setBusy(true)
    try {
      const r = await importLrcat(path, api.assets, setProgress, target)
      api.setAssets((prev) => mergeImported(prev, r.assets))
      const first = r.assets.find((a) => a.path)
      if (first) api.setActiveId(first.id)
      const parts = [`Catálogo ${lrcatName(path)}: ${r.added} de ${r.total} fotos importadas no projeto ${r.projectName}, com estrelas, marcações e ajustes`]
      if (r.missing) parts.push(`${r.missing} ${r.missing === 1 ? 'não está' : 'não estão'} mais no disco`)
      if (r.projects) parts.push(`${r.projects} ${r.projects === 1 ? 'coleção virou projeto' : 'coleções viraram projetos'}`)
      api.notify(parts.join('; ') + '.')
      // Abre a Biblioteca só com as fotos desse catálogo.
      localStorage.setItem('lys:biblioteca-escopo', JSON.stringify({ kind: 'projeto', id: r.projectId }))
      api.go('selecionar')
    } catch (e) {
      api.notify(`Não foi possível ler o catálogo: ${e instanceof Error ? e.message : String(e)}. Se o Lightroom estiver aberto, feche-o e tente de novo.`)
    } finally {
      setBusy(false)
      setProgress(undefined)
    }
  }

  const pct = progress ? Math.round((progress.done / Math.max(1, progress.total)) * 100) : 0

  return (
    <div className="workspace">
      {lrAsk && <LrcatTargetDialog {...lrAsk} onCancel={() => setLrAsk(undefined)} onConfirm={(t) => void doLrcat(lrAsk.path, t)} />}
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
        <button className="btn small" disabled={busy} onClick={() => void runLrcat()}>
          <Library size={15} /> Importar catálogo do Lightroom (.lrcat)
        </button>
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
        {desktop && <CameraPanel api={api} />}
        {desktop && <IngestPanel api={api} />}
        <div className="spacer" />
        <button className="btn warn" disabled={!api.assets.length || busy} onClick={clearAll}>
          <Trash2 size={15} /> Esvaziar catálogo
        </button>
      </aside>
    </div>
  )
}

const short = (p: string) => {
  const parts = p.split(/[\\/]/).filter(Boolean)
  return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : p
}

/** Desktop: cópia conferida para pasta de trabalho e backup, e pastas observadas. */
function IngestPanel({ api }: { api: CatalogApi }) {
  const { ingest, setIngest } = api
  const pick = async (key: 'copyTo' | 'backupTo') => {
    const dir = await pickFolder(key === 'copyTo' ? 'Pasta de trabalho' : 'Pasta de backup')
    if (dir) setIngest({ ...ingest, [key]: dir })
  }
  const example = subfolderFor(ingest.subfolder, Date.now(), ingest.shoot || 'Ensaio')
  return (
    <>
      <div className="divider" />
      <h3>
        <HardDriveDownload size={13} /> Ao importar do cartão
      </h3>
      <div className="folder-row">
        <span>Copiar para</span>
        {ingest.copyTo ? (
          <code title={ingest.copyTo}>{short(ingest.copyTo)}</code>
        ) : (
          <span className="quiet">não copiar (usar no lugar)</span>
        )}
        <button className="btn small" onClick={() => pick('copyTo')}>
          Escolher
        </button>
        {ingest.copyTo && (
          <button className="btn small" aria-label="Não copiar" onClick={() => setIngest({ ...ingest, copyTo: undefined, backupTo: undefined })}>
            <X size={13} />
          </button>
        )}
      </div>
      {ingest.copyTo && (
        <>
          <div className="folder-row">
            <span>Backup em</span>
            {ingest.backupTo ? <code title={ingest.backupTo}>{short(ingest.backupTo)}</code> : <span className="quiet">sem backup</span>}
            <button className="btn small" onClick={() => pick('backupTo')}>
              Escolher
            </button>
            {ingest.backupTo && (
              <button className="btn small" aria-label="Sem backup" onClick={() => setIngest({ ...ingest, backupTo: undefined })}>
                <X size={13} />
              </button>
            )}
          </div>
          <label className="field">
            <span className="quiet">Nome do ensaio</span>
            <input type="text" value={ingest.shoot} placeholder="Ex.: Casamento Ana e Leo" onChange={(e) => setIngest({ ...ingest, shoot: e.target.value })} />
          </label>
          <label className="field">
            <span className="quiet">Subpasta ({'{data}'}, {'{ensaio}'})</span>
            <input type="text" value={ingest.subfolder} onChange={(e) => setIngest({ ...ingest, subfolder: e.target.value })} />
          </label>
          <div className="hint">
            <ShieldCheck size={14} />
            <span>
              Cada cópia é conferida byte a byte (SHA-256). Se falhar, a foto não entra e o cartão fica intacto. Ex.: <b>{example || '(direto na pasta)'}</b>
            </span>
          </div>
        </>
      )}
      <div className="divider" />
      <h3>
        <Radar size={13} /> Pastas observadas
      </h3>
      {ingest.watch.map((w) => (
        <div key={w} className="folder-row">
          <code title={w}>{short(w)}</code>
          <button className="btn small" aria-label="Parar de observar" onClick={() => setIngest({ ...ingest, watch: ingest.watch.filter((x) => x !== w) })}>
            <X size={13} />
          </button>
        </div>
      ))}
      <button
        className="btn small"
        onClick={async () => {
          const dir = await pickFolder('Pasta a observar')
          if (dir && !ingest.watch.includes(dir)) setIngest({ ...ingest, watch: [...ingest.watch, dir] })
        }}
      >
        <FolderPlus size={14} /> Observar uma pasta
      </button>
      <div className="quiet">
        Fotos que chegarem nessas pastas (do software da câmera, por exemplo) entram sozinhas. O NORVA Pro usa os avisos do próprio sistema: não fica varrendo o disco.
      </div>
    </>
  )
}

/** Desktop: câmera Canon ou Sony ligada por USB; cada foto feita entra sozinha no catálogo. */
/** Preset aplicado em cada foto assim que chega da câmera (pode trocar no meio da sessão). */
function CapturePreset({ api, prefs, setPrefs }: { api: CatalogApi; prefs: CameraPrefs; setPrefs: (p: CameraPrefs) => void }) {
  const value = api.presets.some((p) => p.id === prefs.presetId) ? prefs.presetId : ''
  return (
    <div className="field">
      <label htmlFor="camera-preset">Preset ao capturar</label>
      <select id="camera-preset" value={value} onChange={(e) => setPrefs({ ...prefs, presetId: e.target.value || undefined })}>
        <option value="">Nenhum (foto sem ajustes)</option>
        {api.presets.map((p) => (
          <option key={p.id} value={p.id} data-no-tr>
            {p.name}
          </option>
        ))}
      </select>
    </div>
  )
}

function CameraPanel({ api }: { api: CatalogApi }) {
  const cam = useCamera()
  const [prefs, setPrefsState] = useState<CameraPrefs>(loadCameraPrefs)
  const [list, setList] = useState<CameraItem[]>()
  const [looking, setLooking] = useState(false)
  const setPrefs = (p: CameraPrefs) => {
    setPrefsState(p)
    saveCameraPrefs(p)
  }
  const look = async () => {
    setLooking(true)
    const l = await cameraList().catch(() => [] as CameraItem[])
    setList(l)
    setLooking(false)
    if (l.length && !l.some((c) => c.id === prefs.id)) setPrefs({ ...prefs, id: l[0].id })
  }
  useEffect(() => {
    if (cam.status === 'desligada') void look()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // Pasta sugerida: a pasta de trabalho da ingestão, na subpasta do ensaio de hoje.
  const suggested = api.ingest.copyTo ? `${api.ingest.copyTo}/${subfolderFor(api.ingest.subfolder, Date.now(), api.ingest.shoot || 'Tethering')}`.replace(/\/$/, '') : undefined
  const dir = prefs.dir ?? suggested
  return (
    <>
      <div className="divider" />
      <h3>
        <Camera size={13} /> Câmera conectada
      </h3>
      {cam.status === 'conectada' ? (
        <div className="camera-live">
          <div className="row">
            <span className="live-dot" />
            <strong>{cam.model}</strong>
          </div>
          <div className="quiet">
            {cam.received === 1 ? '1 foto recebida.' : `${cam.received} fotos recebidas.`} {cam.lastName && <span data-no-tr>{cam.lastName}</span>}
          </div>
          <CapturePreset api={api} prefs={prefs} setPrefs={setPrefs} />
          <div className="row">
            <button
              className="btn primary small"
              onClick={async () => {
                const err = await shootCamera()
                if (err) api.notify(err)
              }}
            >
              <Aperture size={14} /> Disparar
            </button>
            <button className="btn small" onClick={() => void disconnectCamera()}>
              <Unplug size={14} /> Desconectar
            </button>
          </div>
        </div>
      ) : cam.status === 'conectando' ? (
        <div className="row quiet">
          <Loader2 size={14} className="spin" /> Conectando à câmera…
        </div>
      ) : (
        <>
          <div className="field">
            <label htmlFor="camera-id">Câmera</label>
            <div className="row">
              <select id="camera-id" value={prefs.id ?? ''} onChange={(e) => setPrefs({ ...prefs, id: e.target.value })} style={{ flex: 1, minWidth: 0 }}>
                {!list?.length && <option value="">{looking ? 'Procurando…' : 'Nenhuma câmera encontrada'}</option>}
                {list?.map((c) => (
                  <option key={c.id} value={c.id} data-no-tr>
                    {c.name}
                  </option>
                ))}
              </select>
              <button className="btn small" aria-label="Procurar câmeras" onClick={() => void look()} disabled={looking}>
                <RefreshCw size={13} className={looking ? 'spin' : ''} />
              </button>
            </div>
          </div>
          <div className="folder-row">
            <span>Gravar em</span>
            {dir ? <code title={dir}>{short(dir)}</code> : <span className="quiet">escolha uma pasta</span>}
            <button
              className="btn small"
              aria-label="Escolher pasta da câmera"
              onClick={async () => {
                const d = await pickFolder('Pasta das fotos da câmera')
                if (d) setPrefs({ ...prefs, dir: d })
              }}
            >
              Escolher
            </button>
          </div>
          <label className="row quiet">
            <input type="checkbox" checked={prefs.pcOnly} onChange={(e) => setPrefs({ ...prefs, pcOnly: e.target.checked })} /> Só no computador (não gravar no cartão)
          </label>
          <label className="row quiet">
            <input type="checkbox" checked={prefs.openNew} onChange={(e) => setPrefs({ ...prefs, openNew: e.target.checked })} /> Mostrar cada foto nova assim que chega
          </label>
          <CapturePreset api={api} prefs={prefs} setPrefs={setPrefs} />
          <button className="btn primary small" disabled={!prefs.id || !dir || !list?.some((c) => c.id === prefs.id)} onClick={() => prefs.id && dir && void connectCamera(prefs.id, dir, prefs.pcOnly)}>
            <Plug size={14} /> Conectar câmera
          </button>
          {cam.error && <div className="hint warn-text" data-no-tr>{cam.error}</div>}
          <div className="quiet">
            Canon EOS e Sony pelo cabo USB. Na Sony, escolha no menu a conexão USB "Controle remoto do PC". Feche o EOS Utility e o Imaging Edge; no Mac, também os apps Fotos e Captura de Imagem.
          </div>
        </>
      )}
    </>
  )
}

/** Pergunta para onde vão as fotos do catálogo do Lightroom antes de importar. */
function LrcatTargetDialog({ path, projects, current, onCancel, onConfirm }: { path: string; projects: Project[]; current?: Project; onCancel: () => void; onConfirm: (t: LrTarget) => void }) {
  const [mode, setMode] = useState<'novo' | 'atual' | 'existente'>('novo')
  const [name, setName] = useState(() => lrcatName(path))
  const [other, setOther] = useState(() => projects.find((p) => p.id !== current?.id)?.id ?? '')
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onCancel()
      }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [onCancel])
  const others = projects.filter((p) => p.id !== current?.id)
  const ok = mode === 'novo' ? !!name.trim() : mode === 'atual' ? !!current : !!other
  const go = () => {
    if (!ok) return
    onConfirm(mode === 'novo' ? { kind: 'novo', name: name.trim() } : { kind: 'existente', id: mode === 'atual' ? current!.id : other })
  }
  return createPortal(
    <div className="confirm-back" onPointerDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="confirm glass lr-target" role="dialog" aria-modal="true" aria-label="Destino do catálogo do Lightroom">
        <b className="lr-name" data-no-tr>
          {lrcatName(path)}
        </b>
        <p>Para onde vão as fotos deste catálogo? Elas ficam separadas das de outros catálogos.</p>
        <label className="row">
          <input type="radio" name="lr-dest" checked={mode === 'novo'} onChange={() => setMode('novo')} aria-label="Novo projeto" /> Novo projeto
        </label>
        {mode === 'novo' && <input className="preset-rename" style={{ width: "100%" }} value={name} onChange={(e) => setName(e.target.value)} aria-label="Nome do novo projeto" autoFocus onKeyDown={(e) => e.key === 'Enter' && go()} />}
        <label className={`row${current ? '' : ' quiet'}`}>
          <input type="radio" name="lr-dest" disabled={!current} checked={mode === 'atual'} onChange={() => setMode('atual')} aria-label="Projeto atual" /> Projeto atual
          {current ? <span className="quiet" data-no-tr>({current.name})</span> : <span className="quiet">(nenhum projeto aberto na Biblioteca)</span>}
        </label>
        <label className={`row${others.length ? '' : ' quiet'}`}>
          <input type="radio" name="lr-dest" disabled={!others.length} checked={mode === 'existente'} onChange={() => setMode('existente')} aria-label="Projeto existente" /> Projeto existente
        </label>
        {mode === 'existente' && (
          <select value={other} onChange={(e) => setOther(e.target.value)} aria-label="Escolher projeto existente">
            {others.map((p) => (
              <option key={p.id} value={p.id} data-no-tr>
                {p.name}
              </option>
            ))}
          </select>
        )}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn" aria-label="Cancelar importação do catálogo" onClick={onCancel}>
            Cancelar
          </button>
          <button className="btn primary" aria-label="Importar catálogo" disabled={!ok} onClick={go}>
            Importar
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
