import { Tooltips } from './ui/Tooltip'
import { CircleHelp, Aperture, CheckCircle2, ImageDown, Images, Layers, LayoutGrid, PackageCheck, SlidersHorizontal, Users } from 'lucide-react'
import { Logo } from './ui/Logo'
import { version as APP_VERSION } from '../package.json'
import { HelpDialog } from './ui/Help'
import { LANGS, applyLang, initialLang, type Lang } from './i18n'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { findMissing, importFiles, loadAssets, loadPresets, mergeImported, saveAssets, savePresets } from './core/catalog'
import { isDesktop, onCameraEvents, onGallerySelection, onWatchEvents, scanPaths, watchFolders } from './core/desktop'
import { getCamera, loadCameraPrefs, setCamera, shootCamera, useCamera } from './core/tether'
import { loadIngest, newInWatch, saveIngest, type IngestSettings } from './core/ingest'
import type { AssetMeta, Preset } from './core/types'
import { applyPartial } from './core/adjustments'
import { pushHistory } from './core/history'
import { BatchView } from './ui/BatchView'
import { CullingView } from './ui/CullingView'
import { EditorView } from './ui/EditorView'
import { setSwapSource } from './core/source'
import { applySelection, decodeSelection } from './core/gallery'
import { ImportView } from './ui/ImportView'
import { PeopleView } from './ui/PeopleView'

export type Workspace = 'importar' | 'selecionar' | 'pessoas' | 'editar' | 'lote'
export type Mode = 'simples' | 'avancado' | 'tecnico'

const WORKSPACES: { id: Workspace; label: string; Icon: typeof ImageDown }[] = [
  { id: 'importar', label: 'Importar', Icon: ImageDown },
  { id: 'selecionar', label: 'Selecionar', Icon: LayoutGrid },
  { id: 'pessoas', label: 'Pessoas', Icon: Users },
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
  ingest: IngestSettings
  setIngest: (s: IngestSettings) => void
}

export default function App() {
  const [assets, setAssetsState] = useState<AssetMeta[]>([])
  const [presets, setPresetsState] = useState<Preset[]>([])
  // A troca de olhos (fotografia de família) busca a outra foto no catálogo aberto.
  // Seleção que o cliente mandou direto da galeria servida por este computador.
  useEffect(() => {
    if (!isDesktop()) return
    let off: (() => void) | undefined
    let alive = true
    void onGallerySelection((e) => {
      const sel = decodeSelection(e.body)
      if (!sel) return
      const r = applySelection(assetsRef.current, sel, true)
      setAssetsState(r.assets)
      notify(`Seleção do cliente recebida: ${r.found} ${r.found === 1 ? 'foto marcada' : 'fotos marcadas'}. Veja em Selecionar, filtro Cliente.`)
    }).then((f) => (alive ? (off = f) : f()))
    return () => {
      alive = false
      off?.()
    }
  }, [])
  useEffect(() => setSwapSource((id) => assetsRef.current.find((a) => a.id === id)), [])
  const presetsRef = useRef(presets)
  presetsRef.current = presets
  const [loaded, setLoaded] = useState(false)
  const [workspace, setWorkspace] = useState<Workspace>('importar')
  const [mode, setMode] = useState<Mode>('avancado')
  const [help, setHelp] = useState(false)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === '?' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) setHelp(true)
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [])
  const [lang, setLang] = useState<Lang>(initialLang)
  useEffect(() => {
    void applyLang(lang)
  }, [lang])
  const [activeId, setActiveId] = useState<string>()
  const [selection, setSelection] = useState<Set<string>>(new Set())
  const [toast, setToast] = useState<string>()
  const [reduceTransparency, setReduceTransparency] = useState(() => localStorage.getItem('lys:reduzir') === '1')
  const toastTimer = useRef<number>(undefined)
  const [missing, setMissing] = useState<Set<string>>(new Set())
  const [ingest, setIngestState] = useState<IngestSettings>(loadIngest)
  const setIngest = useCallback((s: IngestSettings) => {
    setIngestState(s)
    saveIngest(s)
  }, [])
  const assetsRef = useRef(assets)
  assetsRef.current = assets
  const ingestRef = useRef(ingest)
  ingestRef.current = ingest
  const ignoredRef = useRef(new Set<string>())

  useEffect(() => {
    Promise.all([loadAssets(), loadPresets()]).then(([a, p]) => {
      setAssetsState(a)
      setPresetsState(p)
      setActiveId(a[0]?.id)
      if (a.length) setWorkspace('selecionar')
      setLoaded(true)
    })
  }, [])

  // Desktop: pastas observadas. O sistema operacional avisa quando surge um arquivo;
  // só então o NORVA Pro lê a foto. Nada roda enquanto as pastas estão paradas.
  const watchKey = ingest.watch.join('|')
  useEffect(() => {
    if (!loaded || !isDesktop()) return
    let off: (() => void) | undefined
    let dead = false
    const take = async (paths: string[]) => {
      const entries = newInWatch(await scanPaths(paths), assetsRef.current, ignoredRef.current)
      if (!entries.length) return
      let skipped: { path?: string }[] = []
      const next = await importFiles(entries.map((entry) => ({ entry })), assetsRef.current, (p) => (skipped = p.skipped), ingestRef.current)
      for (const sk of skipped) if (sk.path) ignoredRef.current.add(sk.path)
      const added = next.length - assetsRef.current.length
      setAssetsState((prev) => mergeImported(prev, next))
      if (added > 0) notify(`${added} ${added === 1 ? 'foto nova chegou' : 'fotos novas chegaram'} da pasta observada.`)
    }
    const watch = ingest.watch
    watchFolders(watch).catch(() => {})
    if (watch.length) take(watch) // o que chegou com o app fechado
    onWatchEvents(take, () => take(ingestRef.current.watch)).then((f) => (dead ? f() : (off = f)))
    return () => {
      dead = true
      off?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, watchKey])

  // Desktop: câmera ligada por USB. Cada foto que chega já está gravada na pasta escolhida;
  // entra no catálogo no lugar (sem nova cópia), uma de cada vez.
  useEffect(() => {
    if (!loaded || !isDesktop()) return
    let off: (() => void) | undefined
    let dead = false
    let chain = Promise.resolve()
    const take = async (path: string) => {
      const entries = await scanPaths([path])
      if (!entries.length) return
      let next = await importFiles(entries.map((entry) => ({ entry })), assetsRef.current, () => {}, { ...ingestRef.current, copyTo: undefined, backupTo: undefined })
      // Preset escolhido para a sessão de câmera: entra na foto antes dela aparecer.
      const preset = presetsRef.current.find((p) => p.id === loadCameraPrefs().presetId)
      if (preset) {
        next = next.map((a) => (a.path === path ? pushHistory(a, `Preset na captura: ${preset.name}`, applyPartial(a.adjustments, preset.adjustments)) : a))
      }
      assetsRef.current = mergeImported(assetsRef.current, next)
      setAssetsState((prev) => mergeImported(prev, next))
      const added = next.find((a) => a.path === path)
      if (added && loadCameraPrefs().openNew) {
        setActiveId(added.id)
        setSelection(new Set([added.id]))
        // Na tela de importação a foto não aparece: leva para a grade.
        setWorkspace((w) => (w === 'importar' ? 'selecionar' : w))
      }
    }
    onCameraEvents((ev) => {
      if (ev.kind === 'conectada') {
        setCamera({ status: 'conectada', model: ev.model, received: 0, error: undefined })
        notify('Câmera conectada.')
      } else if (ev.kind === 'foto') {
        setCamera({ received: getCamera().received + 1, lastName: ev.name })
        chain = chain.then(() => take(ev.path)).catch(() => {})
      } else if (ev.kind === 'aviso') notify(ev.message)
      else {
        setCamera({ status: 'desligada', error: ev.error ?? undefined })
        notify(ev.error ? 'A câmera desconectou.' : 'Câmera desconectada.')
      }
    }).then((f) => (dead ? f() : (off = f)))
    return () => {
      dead = true
      off?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded])
  const camera = useCamera()

  // Desktop: confere se as fotos ainda estão nas pastas.
  const pathKey = assets.map((a) => a.path ?? '').join('|')
  useEffect(() => {
    if (!loaded) return
    // Sem timer: confere ao abrir e quando a janela volta ao foco (ex.: depois de plugar o HD).
    const check = () => findMissing(assetsRef.current).then(setMissing).catch(() => {})
    check()
    window.addEventListener('focus', check)
    return () => window.removeEventListener('focus', check)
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
      ingest,
      setIngest,
    }),
    [assets, update, updateMany, activeId, selection, presets, setPresets, notify, mode, missing, ingest, setIngest],
  )

  const picked = assets.filter((a) => a.flag === 'pick').length

  return (
    <div className={`app ${reduceTransparency ? 'reduce-transparency' : ''}`}>
      <Tooltips />
      <header className="glass topbar">
        <div className="brand" role="img" aria-label={`NORVA Pro, versão ${APP_VERSION}`}>
          <Logo full height={24} />
          <span className="brand-ver" data-no-tr>
            v{APP_VERSION}
          </span>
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
        <select className="lang" aria-label="Idioma" value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
          {LANGS.map((l) => (
            <option key={l.id} value={l.id} data-no-tr>
              {l.label}
            </option>
          ))}
        </select>
        {camera.status === 'conectada' && (
          <button
            className="btn small camera-chip"
            aria-label="Disparar a câmera"
            onClick={async () => {
              const err = await shootCamera()
              if (err) notify(err)
            }}
          >
            <span className="live-dot" />
            <Aperture size={14} />
            {camera.received}
          </button>
        )}
        <div className="stat" title="Fotos no catálogo e escolhidas">
          <Images size={14} />
          <b>{assets.length}</b> fotos
          <span className="dot" style={{ marginLeft: 4 }} />
          <b>{picked}</b> escolhidas
        </div>
        <button className="btn small" aria-label="Ajuda" onClick={() => setHelp(true)}>
          <CircleHelp size={15} /> Ajuda
        </button>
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
      {help && <HelpDialog onClose={() => setHelp(false)} />}

      {!loaded ? (
        <div className="empty">Abrindo o catálogo…</div>
      ) : workspace === 'importar' ? (
        <ImportView api={api} />
      ) : workspace === 'selecionar' ? (
        <CullingView api={api} />
      ) : workspace === 'pessoas' ? (
        <PeopleView api={api} />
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
