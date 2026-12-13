import { Bookmark, Check, ChevronRight, Pencil, Download, Folder, FolderInput, FolderPlus, Search, Trash2, Upload, X, Save } from 'lucide-react'
import { strToU8, unzipSync, zipSync } from 'fflate'
import { useCallback, useMemo, useRef, useState } from 'react'
import { ConfirmDialog, ContextMenu } from './Menus'
import { parsePresetFile, presetToXmp } from '../core/lrPreset'
import type { Preset } from '../core/types'
import { saveFile } from './saveFile'

const FOLDERS_KEY = 'lys:preset-pastas'
const NO_FOLDER = ''

function loadFolders(): string[] {
  try {
    return JSON.parse(localStorage.getItem(FOLDERS_KEY) ?? '[]')
  } catch {
    return []
  }
}

const safeName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'preset'

/** Presets "separadores" de pacotes do Lightroom (ex.: "0015.01 ------ Plano de Fundo - Clarear ------"). */
export const isSeparator = (name: string) => /-{3,}|—{2,}|={3,}/.test(name)
const cleanTitle = (name: string) => name.replace(/^[\d.\s]+/, '').replace(/[-—=]{2,}/g, ' ').replace(/\s+/g, ' ').trim()
/** Grupo pelo nome: tira numeração do início, etiquetas como [AI] e as intensidades (+, ++, 1, 2) do fim. */
const stemOf = (name: string) =>
  name
    .replace(/^[\d.\s]+-?\s*/, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/[\s+\-–\d]+$/, '')
    .trim()

type Section = { title: string; key: string; p?: undefined } | { title?: undefined; key?: undefined; p: Preset }

/**
 * Ordena como o Lightroom (pelo nome, com números em ordem) e separa por títulos: os separadores
 * do próprio pacote viram títulos; sem eles, presets com o mesmo começo de nome ganham um título.
 */
export function sectionize(list: Preset[]): Section[] {
  const sorted = [...list].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true, sensitivity: 'base' }))
  if (sorted.some((p) => isSeparator(p.name))) return sorted.map((p) => (isSeparator(p.name) ? { title: cleanTitle(p.name), key: p.id } : { p }))
  const out: Section[] = []
  const stems = sorted.map((p) => stemOf(p.name))
  const distinct = new Set(stems)
  const useTitles = distinct.size > 1 && distinct.size < sorted.length
  sorted.forEach((p, i) => {
    const s = stems[i]
    if (useTitles && s && s !== stems[i - 1] && s === stems[i + 1]) out.push({ title: s, key: `t:${s}:${i}` })
    out.push({ p })
  })
  return out
}

/**
 * Galeria de presets do editor: pastas, salvar, importar (.xmp, .lrtemplate ou .zip com vários),
 * exportar em .xmp (abre no Lightroom) e prévia ao passar o mouse.
 */
export function PresetsPanel({
  presets,
  setPresets,
  current,
  onApply,
  onHover,
  notify,
}: {
  presets: Preset[]
  setPresets: (p: Preset[]) => void
  /** Ajustes da foto atual (o que o "Salvar preset" guarda). */
  current: () => Preset['adjustments'] | undefined
  onApply: (p: Preset) => void
  onHover: (p: Preset | undefined) => void
  notify: (msg: string) => void
}) {
  const [extraFolders, setExtraFolders] = useState<string[]>(loadFolders)
  const [selected, setSelected] = useState<string>()
  const [query, setQuery] = useState('')
  const [saving, setSaving] = useState<{ name: string; folder: string }>()
  const [newFolder, setNewFolder] = useState<string>()
  const [closed, setClosed] = useState<Set<string>>(new Set())
  const [dragOver, setDragOver] = useState<string>()
  const fileInput = useRef<HTMLInputElement>(null)
  const dirInput = useRef<HTMLInputElement>(null)
  const [dropping, setDropping] = useState(false)
  // Botão direito: renomear, exportar e apagar (com confirmação).
  const [menu, setMenu] = useState<{ x: number; y: number; preset?: Preset; folder?: string }>()
  const [renaming, setRenaming] = useState<{ preset?: string; folder?: string; value: string }>()
  const [asking, setAsking] = useState<{ text: string; confirm: string; run: () => void }>()

  const folders = useMemo(() => {
    const all = new Set<string>(extraFolders)
    for (const p of presets) if (p.folder) all.add(p.folder)
    return [...all].sort((a, b) => a.localeCompare(b, 'pt-BR'))
  }, [presets, extraFolders])

  const keepFolders = (f: string[]) => {
    setExtraFolders(f)
    localStorage.setItem(FOLDERS_KEY, JSON.stringify(f))
  }

  const q = query.trim().toLowerCase()
  const visible = presets.filter((p) => !q || p.name.toLowerCase().includes(q) || (p.folder ?? '').toLowerCase().includes(q))
  const groups: [string, Preset[]][] = [...folders.map((f) => [f, visible.filter((p) => p.folder === f)] as [string, Preset[]]), [NO_FOLDER, visible.filter((p) => !p.folder || !folders.includes(p.folder))]]

  const save = () => {
    const adj = current()
    if (!saving || !adj) return
    const name = saving.name.trim() || `Preset ${presets.length + 1}`
    const p: Preset = { id: crypto.randomUUID(), name, folder: saving.folder || undefined, adjustments: adj, source: 'norva' }
    setPresets([...presets, p])
    setSelected(p.id)
    setSaving(undefined)
    notify(`Preset "${name}" salvo.`)
  }

  // Importa vários presets de uma vez: arquivos soltos, ZIPs, pastas inteiras (com subpastas)
  // ou arquivos arrastados para o painel. A subpasta de origem vira a pasta do preset.
  const importFiles = async (files: FileList | File[] | null) => {
    const list = Array.from(files ?? []).filter((f) => /\.(xmp|lrtemplate|zip)$/i.test(f.name))
    if (!list.length) {
      if (files?.length) notify('Nenhum preset reconhecido nesses arquivos (use .xmp, .lrtemplate ou .zip).')
      return
    }
    const found: Preset[] = []
    const failed: string[] = []
    const parentOf = (path: string) => {
      const parts = path.split('/').filter(Boolean)
      return parts.length > 1 ? parts[parts.length - 2] : undefined
    }
    const take = (name: string, text: string, folder?: string) => {
      try {
        const p = { id: crypto.randomUUID(), ...parsePresetFile(name, text) }
        found.push(folder ? { ...p, folder } : p)
      } catch {
        failed.push(name)
      }
    }
    for (const f of list) {
      const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || ''
      if (f.name.toLowerCase().endsWith('.zip')) {
        // Pacotes de presets costumam vir em ZIP: lê os .xmp e .lrtemplate de dentro.
        const pack = f.name.replace(/\.zip$/i, '')
        const entries = unzipSync(new Uint8Array(await f.arrayBuffer()), { filter: (e) => /\.(xmp|lrtemplate)$/i.test(e.name) && !e.name.startsWith('__MACOSX') })
        for (const [name, data] of Object.entries(entries)) take(name.split('/').pop() ?? name, new TextDecoder().decode(data), parentOf(name) ?? pack)
      } else take(f.name, await f.text(), parentOf(rel))
    }
    if (found.length) {
      setPresets([...presets, ...found])
      const fresh = [...new Set(found.map((p) => p.folder).filter((f): f is string => !!f && !folders.includes(f)))]
      if (fresh.length) keepFolders([...extraFolders, ...fresh])
    }
    notify(
      found.length
        ? `${found.length} ${found.length === 1 ? 'preset importado' : 'presets importados'}${failed.length ? `; ${failed.length} sem ajustes reconhecidos` : ''}.`
        : 'Nenhum preset reconhecido nesses arquivos (use .xmp, .lrtemplate ou .zip).',
    )
    if (fileInput.current) fileInput.current.value = ''
    if (dirInput.current) dirInput.current.value = ''
  }

  const exportPresets = async (list: Preset[], zipName?: string) => {
    if (!list.length) return
    let where: string | undefined
    if (list.length === 1) {
      where = await saveFile(new Blob([presetToXmp(list[0])], { type: 'application/rdf+xml' }), `${safeName(list[0].name)}.xmp`, 'Pasta para salvar o preset')
    } else {
      const files: Record<string, Uint8Array> = {}
      for (const p of list) {
        let n = `${safeName(p.name)}.xmp`
        for (let i = 2; files[n]; i++) n = `${safeName(p.name)}-${i}.xmp`
        files[n] = strToU8(presetToXmp(p))
      }
      where = await saveFile(new Blob([zipSync(files) as BlobPart], { type: 'application/zip' }), `${safeName(zipName ?? 'presets')}.zip`, 'Pasta para salvar os presets')
    }
    if (where) notify(list.length === 1 ? 'Preset exportado em .xmp (abre no Lightroom e no Camera Raw).' : `${list.length} presets exportados em .xmp, num arquivo ZIP.`)
  }

  const createFolder = () => {
    const name = (newFolder ?? '').trim()
    if (!name) return setNewFolder(undefined)
    if (!folders.includes(name)) keepFolders([...extraFolders, name])
    setNewFolder(undefined)
  }

  const removeFolder = (f: string) => {
    const inside = presets.filter((p) => p.folder === f)
    setAsking({
      text: inside.length ? `Apagar a pasta "${f}"? Os ${inside.length} presets dela vão para "Sem pasta".` : `Apagar a pasta "${f}"?`,
      confirm: 'Apagar pasta',
      run: () => {
        setPresets(presets.map((p) => (p.folder === f ? { ...p, folder: undefined } : p)))
        keepFolders(extraFolders.filter((x) => x !== f))
      },
    })
  }
  const removePreset = (p: Preset) =>
    setAsking({ text: `Apagar o preset "${p.name}"? Isso não pode ser desfeito.`, confirm: 'Apagar preset', run: () => setPresets(presets.filter((x) => x.id !== p.id)) })
  const finishRename = () => {
    const r = renaming
    setRenaming(undefined)
    const name = r?.value.trim()
    if (!r || !name) return
    if (r.preset) setPresets(presets.map((p) => (p.id === r.preset ? { ...p, name } : p)))
    else if (r.folder && name !== r.folder) {
      if (folders.includes(name)) return notify(`Já existe uma pasta chamada "${name}".`)
      setPresets(presets.map((p) => (p.folder === r.folder ? { ...p, folder: name } : p)))
      keepFolders([...extraFolders.filter((x) => x !== r.folder), name])
      if (closed.has(r.folder)) setClosed(new Set([...closed].filter((x) => x !== r.folder).concat(name)))
    }
  }
  const renameInput = (
    <input
      className="preset-rename"
      autoFocus
      aria-label="Novo nome"
      value={renaming?.value ?? ''}
      onChange={(e) => setRenaming(renaming && { ...renaming, value: e.target.value })}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finishRename()
        else if (e.key === 'Escape') {
          e.stopPropagation()
          setRenaming(undefined)
        }
      }}
      onBlur={finishRename}
    />
  )

  const closeMenu = useCallback(() => setMenu(undefined), [])

  const moveTo = (id: string, folder: string) => setPresets(presets.map((p) => (p.id === id ? { ...p, folder: folder || undefined } : p)))
  const sel = presets.find((p) => p.id === selected)

  return (
    <div
      className={`presets${dropping ? ' drop-on' : ''}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setDropping(true)
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        setDropping(false)
        void importFiles(e.dataTransfer.files)
      }}
    >
      <h3>
        <Bookmark size={13} /> Presets
      </h3>
      <div className="preset-tools">
        <button className="btn small" aria-label="Salvar preset" onClick={() => setSaving({ name: '', folder: sel?.folder ?? '' })}>
          <Save size={13} /> Salvar
        </button>
        <button className="btn small" aria-label="Importar preset" onClick={() => fileInput.current?.click()}>
          <Upload size={13} /> Importar
        </button>
        <button className="btn small" aria-label="Exportar preset" disabled={!sel} onClick={() => sel && void exportPresets([sel])}>
          <Download size={13} /> Exportar
        </button>
        <button className="btn small" aria-label="Criar pasta" onClick={() => setNewFolder('')}>
          <FolderPlus size={13} /> Pasta
        </button>
      </div>
      <button className="btn small wide" aria-label="Importar pasta de presets" onClick={() => dirInput.current?.click()}>
        <FolderInput size={13} /> Importar pasta inteira
      </button>
      <input ref={fileInput} type="file" accept=".xmp,.lrtemplate,.zip" multiple hidden onChange={(e) => void importFiles(e.target.files)} />
      <input ref={dirInput} type="file" multiple hidden {...{ webkitdirectory: '' }} onChange={(e) => void importFiles(e.target.files)} />
      {saving && (
        <div className="preset-form">
          <input autoFocus aria-label="Nome do preset" placeholder="Nome do preset" value={saving.name} onChange={(e) => setSaving({ ...saving, name: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && save()} />
          <select aria-label="Pasta do preset" value={saving.folder} onChange={(e) => setSaving({ ...saving, folder: e.target.value })}>
            <option value="">Sem pasta</option>
            {folders.map((f) => (
              <option key={f} value={f} data-no-tr>
                {f}
              </option>
            ))}
          </select>
          <div className="row">
            <button className="btn small primary" onClick={save}>
              Salvar preset
            </button>
            <button className="btn small" aria-label="Cancelar sem salvar" onClick={() => setSaving(undefined)}>
              Cancelar
            </button>
          </div>
        </div>
      )}
      {newFolder !== undefined && (
        <div className="preset-form">
          <input autoFocus aria-label="Nome da pasta" placeholder="Nome da pasta" value={newFolder} onChange={(e) => setNewFolder(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && createFolder()} />
          <div className="row">
            <button className="btn small primary" onClick={createFolder}>
              Criar pasta
            </button>
            <button className="btn small" aria-label="Cancelar sem criar" onClick={() => setNewFolder(undefined)}>
              Cancelar
            </button>
          </div>
        </div>
      )}
      {presets.length > 6 && (
        <label className="preset-search">
          <Search size={13} />
          <input aria-label="Buscar preset" placeholder="Buscar preset" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      )}
      <div className="preset-list" onMouseLeave={() => onHover(undefined)}>
        {groups.map(([folder, list]) => {
          if (folder === NO_FOLDER && !list.length) return null
          const open = !closed.has(folder) || !!q
          return (
            <div
              key={folder || '__sem'}
              className={`preset-folder${dragOver === folder ? ' over' : ''}`}
              onDragOver={(e) => {
                e.preventDefault()
                setDragOver(folder)
              }}
              onDragLeave={() => setDragOver(undefined)}
              onDrop={(e) => {
                e.preventDefault()
                setDragOver(undefined)
                const id = e.dataTransfer.getData('text/x-preset')
                if (id) moveTo(id, folder)
              }}
            >
              <div
                className="preset-folder-head"
                onContextMenu={(e) => {
                  if (!folder) return
                  e.preventDefault()
                  setMenu({ x: e.clientX, y: e.clientY, folder })
                }}
              >
                {renaming?.folder === folder && folder ? renameInput : <button
                  className="folder-toggle"
                  aria-label={folder ? 'Abrir ou fechar pasta' : 'Abrir ou fechar presets sem pasta'}
                  aria-expanded={open}
                  onClick={() => {
                    const n = new Set(closed)
                    if (n.has(folder)) n.delete(folder)
                    else n.add(folder)
                    setClosed(n)
                  }}
                >
                  <ChevronRight size={13} className={open ? 'turn' : ''} />
                  <Folder size={13} />
                  {folder ? <span data-no-tr>{folder}</span> : <span>Sem pasta</span>}
                  <span className="quiet">{list.filter((p) => !isSeparator(p.name)).length}</span>
                </button>}
                {folder && (
                  <>
                    <button className="btn small icon" aria-label="Exportar pasta de presets" disabled={!list.length} onClick={() => void exportPresets(list, folder)}>
                      <Download size={12} />
                    </button>
                    <button className="btn small icon" aria-label="Apagar pasta" onClick={() => removeFolder(folder)}>
                      <Trash2 size={12} />
                    </button>
                  </>
                )}
              </div>
              {open && (
                <div className="preset-tiles">
                  {sectionize(list).map((it) =>
                    it.title !== undefined ? (
                      <div key={it.key} className="preset-title" data-no-tr>
                        {it.title}
                      </div>
                    ) : (
                    <div
                      key={it.p.id}
                      className={`preset-tile${it.p.id === selected ? ' sel' : ''}`}
                      draggable
                      onDragStart={(e) => e.dataTransfer.setData('text/x-preset', it.p.id)}
                      onContextMenu={(e) => {
                        e.preventDefault()
                        setMenu({ x: e.clientX, y: e.clientY, preset: it.p })
                      }}
                    >
                      {renaming?.preset === it.p.id ? renameInput : <button
                        className="preset-apply"
                        aria-label="Aplicar o preset"
                        onMouseEnter={() => onHover(it.p)}
                        onFocus={() => onHover(it.p)}
                        onBlur={() => onHover(undefined)}
                        onClick={() => {
                          setSelected(it.p.id)
                          onApply(it.p)
                        }}
                      >
                        <span data-no-tr>{it.p.name}</span>
                        {it.p.source === 'lightroom' && <span className="lr-tag">LR</span>}
                      </button>}
                      <button className="btn small icon" aria-label="Excluir preset" onClick={() => removePreset(it.p)}>
                        <X size={12} />
                      </button>
                    </div>
                    ),
                  )}
                  {!list.length && <span className="quiet small-note">Arraste presets para esta pasta.</span>}
                </div>
              )}
            </div>
          )
        })}
        {menu && (
          <ContextMenu
            x={menu.x}
            y={menu.y}
            label={menu.preset ? 'Opções do preset' : 'Opções da pasta'}
            onClose={closeMenu}
            items={
              menu.preset
                ? [
                    { label: 'Aplicar', icon: <Check size={14} />, onClick: () => { setSelected(menu.preset!.id); onApply(menu.preset!) } },
                    { label: 'Renomear', icon: <Pencil size={14} />, onClick: () => setRenaming({ preset: menu.preset!.id, value: menu.preset!.name }) },
                    { label: 'Exportar (.xmp)', icon: <Download size={14} />, onClick: () => void exportPresets([menu.preset!]) },
                    { label: 'Apagar', icon: <Trash2 size={14} />, danger: true, onClick: () => removePreset(menu.preset!) },
                  ]
                : [
                    { label: 'Renomear pasta', icon: <Pencil size={14} />, onClick: () => setRenaming({ folder: menu.folder, value: menu.folder! }) },
                    { label: 'Exportar pasta', icon: <Download size={14} />, onClick: () => void exportPresets(presets.filter((p) => p.folder === menu.folder), menu.folder) },
                    { label: 'Apagar pasta', icon: <Trash2 size={14} />, danger: true, onClick: () => removeFolder(menu.folder!) },
                  ]
            }
          />
        )}
        {asking && (
          <ConfirmDialog
            text={asking.text}
            confirm={asking.confirm}
            onCancel={() => setAsking(undefined)}
            onConfirm={() => {
              asking.run()
              setAsking(undefined)
            }}
          />
        )}
        {!presets.length && <span className="quiet">Nenhum preset ainda. Salve os ajustes desta foto, importe presets do Lightroom (vários de uma vez, ZIP ou pasta inteira) ou arraste os arquivos para cá.</span>}
      </div>
    </div>
  )
}
