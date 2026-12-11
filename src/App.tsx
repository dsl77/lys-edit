import { CheckCircle2, ImageDown, Images, Layers, LayoutGrid, PackageCheck, SlidersHorizontal } from 'lucide-react'
import { Logo } from './ui/Logo'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { findMissing, loadAssets, loadPresets, saveAssets, savePresets } from './core/catalog'
import type { AssetMeta, Preset } from './core/types'
import { BatchView } from './ui/BatchView'
import { CullingView } from './ui/CullingView'
import { EditorView } from './ui/EditorView'
import { ImportView } from './ui/ImportView'

export type Workspace = 'importar' | 'selecionar' | 'editar' | 'lote'
export type Mode = 'simples' | 'avancado' | 'tecnico'

const WORKSPACES: { id: Workspace; label: string; Icon: typeof ImageDown }[] = [
  { id: 'importar', label: 'Importar', Icon: ImageDown },
  { id: 'selecionar', label: 'Selecionar', Icon: LayoutGrid },
  { id: 'editar', label: 'Editar', Icon: SlidersHorizontal },
  { id: 'lote', label: 'Lote', Icon: PackageCheck },
]

export interface CatalogApi {
  assets: AssetMeta[]
  setAssets: (next: AssetMeta[] | ((prev: AssetMeta[]) => AssetMeta[])) => void
  update: (id: string, fn: (a: AssetMeta) => AssetMeta) => void
  updateMany: (ids: Iterable<string>, fn: (a: AssetMeta) => AssetMeta) => void
  activeId?: string
  setActiveId: (id: string | undefined) => void
  selection: Set<string>
  setSelection: (s: Set<string>) => void
  presets: Preset[]
  setPresets: (p: Preset[]) => void
  notify: (msg: string) => void
  mode: Mode
  go: (w: Workspace) => void
  /** Desktop: fotos cujo arquivo não está mais na pasta. */
  missing: Set<string>
}

export default function App() {
  const [assets, setAssetsState] = useState<AssetMeta[]>([])
  const [presets, setPresetsState] = useState<Preset[]>([])
  const [loaded, setLoaded] = useState(false)
  const [workspace, setWorkspace] = useState<Workspace>('importar')
  const [mode, setMode] = useState<Mode>('avancado')
  const [activeId, setActiveId] = useState<string>()
  const [selection, setSelection] = useState<Set<string>>(new Set())
  const [toast, setToast] = useState<string>()
  const [reduceTransparency, setReduceTransparency] = useState(() => localStorage.getItem('lys:reduzir') === '1')
  const toastTimer = useRef<number>(undefined)
  const [missing, setMissing] = useState<Set<string>>(new Set())

  useEffect(() => {
    Promise.all([loadAssets(), loadPresets()]).then(([a, p]) => {
      setAssetsState(a)
      setPresetsState(p)
      setActiveId(a[0]?.id)
      if (a.length) setWorkspace('selecionar')
      setLoaded(true)
    })
  }, [])

  // Desktop: confere se as fotos ainda estão nas pastas (ao abrir e a cada minuto).
  const pathKey = assets.map((a) => a.path ?? '').join('|')
  useEffect(() => {
    if (!loaded) return
    const check = () => findMissing(assets).then(setMissing).catch(() => {})
    check()
    const t = window.setInterval(check, 60000)
    return () => window.clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, pathKey])

  // Grava o catálogo com atraso curto para não gravar a cada movimento de controle.
  useEffect(() => {
    if (!loaded) return
    const t = window.setTimeout(() => saveAssets(assets), 400)
    return () => window.clearTimeout(t)
  }, [assets, loaded])

  useEffect(() => {
    localStorage.setItem('lys:reduzir', reduceTransparency ? '1' : '0')
  }, [reduceTransparency])

  const notify = useCallback((msg: string) => {
    setToast(msg)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(undefined), 3200)
  }, [])

  const update = useCallback((id: string, fn: (a: AssetMeta) => AssetMeta) => {
    setAssetsState((prev) => prev.map((a) => (a.id === id ? fn(a) : a)))
  }, [])
  const updateMany = useCallback((ids: Iterable<string>, fn: (a: AssetMeta) => AssetMeta) => {
    const set = new Set(ids)
    setAssetsState((prev) => prev.map((a) => (set.has(a.id) ? fn(a) : a)))
  }, [])
  const setPresets = useCallback((p: Preset[]) => {
    setPresetsState(p)
    savePresets(p)
  }, [])

  const api: CatalogApi = useMemo(
    () => ({
      assets,
      setAssets: setAssetsState,
      update,
      updateMany,
      activeId,
      setActiveId,
      selection,
      setSelection,
      presets,
      setPresets,
      notify,
      mode,
      go: setWorkspace,
      missing,
    }),
    [assets, update, updateMany, activeId, selection, presets, setPresets, notify, mode, missing],
  )

  const picked = assets.filter((a) => a.flag === 'pick').length

  return (
    <div className={`app ${reduceTransparency ? 'reduce-transparency' : ''}`}>
      <header className="glass topbar">
        <div className="brand" aria-label="LYS EDIT">
          <Logo />
          <div>
            LYS<span> EDIT</span>
          </div>
        </div>
        <nav className="tabs" aria-label="Áreas de trabalho">
          {WORKSPACES.map((w) => (
            <button
              key={w.id}
              className="tab"
              aria-current={workspace === w.id ? 'page' : undefined}
              onClick={() => setWorkspace(w.id)}
            >
              <w.Icon size={16} strokeWidth={2} />
              {w.label}
            </button>
          ))}
        </nav>
        <div className="spacer" />
        <div className="seg" role="group" aria-label="Nível de complexidade">
          {(
            [
              ['simples', 'Simples'],
              ['avancado', 'Avançado'],
              ['tecnico', 'Técnico'],
            ] as const
          ).map(([id, label]) => (
            <button key={id} aria-pressed={mode === id} onClick={() => setMode(id)}>
              {label}
            </button>
          ))}
        </div>
        <div className="stat" title="Fotos no catálogo e escolhidas">
          <Images size={14} />
          <b>{assets.length}</b> fotos
          <span className="dot" style={{ marginLeft: 4 }} />
          <b>{picked}</b> escolhidas
        </div>
        <button
          className="icon-toggle"
          aria-pressed={reduceTransparency}
          onClick={() => setReduceTransparency(!reduceTransparency)}
          title="Reduzir transparência (painéis opacos)"
          aria-label="Reduzir transparência"
        >
          <Layers size={16} />
        </button>
      </header>

      {!loaded ? (
        <div className="empty">Abrindo o catálogo…</div>
      ) : workspace === 'importar' ? (
        <ImportView api={api} />
      ) : workspace === 'selecionar' ? (
        <CullingView api={api} />
      ) : workspace === 'editar' ? (
        <EditorView api={api} />
      ) : (
        <BatchView api={api} />
      )}

      {toast && (
        <div className="glass toast" role="status">
          <CheckCircle2 size={18} />
          {toast}
        </div>
      )}
    </div>
  )
}
