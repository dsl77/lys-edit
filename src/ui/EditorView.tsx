import { Columns2, Expand, ImagePlus, Moon, Scan, Shrink, SquareSplitHorizontal, ZoomIn, ZoomOut, Aperture, ChevronLeft, ChevronRight, Copy, GitBranch, History, Info, Loader2, Palette, ScanFace, Smile, SplitSquareHorizontal, Sun, TriangleAlert, Wand2, Image as ImageIcon, Printer, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CatalogApi } from '../App'
import { ADJUSTMENT_GROUPS, applyPartial, baseWithGeometry, defaultAdjustments, GEOMETRY_KEYS, GROUP_LABELS, pickGroups, type AdjustmentGroup } from '../core/adjustments'
import { AiRetouchSection, BodySection, MaskEditSection, CalibrationSection, CropOverlay, CropSection, CurvesSection, DetailSection, FiltersSection, GradingSection, LensSection } from './AdjustSections'
import { canRedo, canUndo, jumpHistory, pushHistory, redo, undo } from '../core/history'
import { Renderer } from '../core/renderer'
import { autoAdjust, faceLuma } from '../core/auto'
import { mainFaces } from '../core/faces'
import { loadBackground, loadExtras, loadIntoRenderer, refreshMasks } from '../core/source'
import { MASK_TARGETS } from '../core/faceMask'
import { LIQUIFY_MODES } from '../core/liquify'
import { pickObject } from '../core/objectSelect'
import { BoxOverlay } from './BoxOverlay'
import { Splitter } from './Splitter'
import { useAccordionLimit } from './useAccordion'
import { FamilySection } from './FamilySection'
import { updateSwaps } from '../core/family'
import { saveBackground } from '../core/catalog'
import { buildLocalMask } from '../core/localMask'
import { AREA_KINDS, buildAreaMask, updateFill } from '../core/areas'
import type { AreaKind, LiquifyMode, MaskTarget } from '../core/types'
import { LocalOverlay } from './LocalOverlay'
import { LocalsSection } from './LocalsSection'
import { SpotOverlay, SpotsSection } from './SpotOverlay'
import { newSpot, pickSource } from '../core/spots'
import type { Preset, Spot } from '../core/types'
import { HSL_BANDS, type Adjustments, type AssetMeta, type LocalAdjustment } from '../core/types'
import { Slider } from './controls'
import { Scopes } from './Scopes'
import { CameraProfileField } from './CameraProfile'
import { iccProofLut, PROOFS, proofById } from '../core/proof'
import { parseIcc } from '../core/icc'
import { addIcc, listIcc, removeIcc, type StoredIcc } from '../core/catalog'
import type { ScopeData, ScopeKind } from '../core/scopes'
import { useThumb } from './useThumb'
import { PresetsPanel } from './PresetsPanel'
import { fitScale, place, stepZoom, zoomAt, type Area, type Box, type Pan, type Size } from './viewport'
import { viewableBlob } from '../core/source'
import { importFiles, mergeImported } from '../core/catalog'
import { isDesktop, onDropPaths, scanPaths } from '../core/desktop'

const PREVIEW_MAX = 2560

function StripItem({ asset, active, selected, onClick }: { asset: AssetMeta; active: boolean; selected: boolean; onClick: (e: React.MouseEvent) => void }) {
  const url = useThumb(asset.id)
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [active])
  return (
    <button ref={ref} className={`${active ? 'active' : ''} ${selected ? 'selected' : ''}`} onClick={onClick} aria-label={asset.name} aria-pressed={selected}>
      {url && <img src={url} alt="" />}
    </button>
  )
}

export function EditorView({ api }: { api: CatalogApi }) {
  const { assets, activeId, setActiveId, update, updateMany, selection, setSelection, notify, mode, presets, setPresets } = api
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const rendererRef = useRef<Renderer | null>(null)
  const [ready, setReady] = useState(false)
  const [developing, setDeveloping] = useState(false)
  // Prévia do preset sob o mouse (não muda a foto até clicar).
  const [hoverPreset, setHoverPreset] = useState<Preset>()
  // Visualização: zoom/arraste, comparação antes/depois, referência, tela cheia e luzes apagadas.
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null)
  const [stageSize, setStageSize] = useState<Size>()
  const [imgSize, setImgSize] = useState<Size>()
  const [srcSize, setSrcSize] = useState<Size>()
  const [cropTool, setCropTool] = useState(false)
  const [areaTool, setAreaToolState] = useState<AreaKind>()
  const [areaBrush, setAreaBrush] = useState({ size: 20, erase: false })
  const [maskTool, setMaskToolState] = useState<MaskTarget>()
  const [bodyTool, setBodyToolState] = useState<LiquifyMode>()
  const [objectPick, setObjectPick] = useState(false)
  const rightPanel = useRef<HTMLElement>(null)
  const [bodyBrush, setBodyBrush] = useState({ size: 60, strength: 50 })
  const [maskBrush, setMaskBrush] = useState({ size: 24, erase: false })
  const [filling, setFilling] = useState(false)
  const [zoom, setZoom] = useState<number | null>(null)
  const [pan, setPan] = useState<Pan>({ x: 0, y: 0 })
  const [compare, setCompare] = useState<'off' | 'split' | 'lado' | 'ref'>('off')
  const [split, setSplit] = useState(0.5)
  const [refId, setRefId] = useState<string>()
  const [refImg, setRefImg] = useState<{ url: string; w: number; h: number }>()
  const [full, setFull] = useState(false)
  const [lights, setLights] = useState<0 | 1 | 2>(0)
  const [dropOver, setDropOver] = useState(false)
  const beforeRef = useRef<HTMLCanvasElement>(null)
  const beforeStale = useRef(true)
  const [error, setError] = useState<string>()
  const [before, setBefore] = useState(false)
  const [showMask, setShowMask] = useState(false)
  const [scope, setScope] = useState<ScopeData>()
  const [scopeKind, setScopeKindState] = useState<ScopeKind>(() => (localStorage.getItem('lys:escopo') as ScopeKind) || 'histograma')
  const setScopeKind = (k: ScopeKind) => {
    setScopeKindState(k)
    localStorage.setItem('lys:escopo', k)
  }
  const [clip, setClip] = useState(false)
  const [proofOn, setProofOn] = useState(false)
  const [proofId, setProofIdState] = useState<string>(() => localStorage.getItem('lys:prova') ?? 'brilhante')
  const setProofId = (v: string) => {
    setProofIdState(v)
    localStorage.setItem('lys:prova', v)
  }
  const [proofWarn, setProofWarn] = useState(false)
  const [iccList, setIccList] = useState<StoredIcc[]>([])
  const [proofIntent, setProofIntent] = useState(() => (localStorage.getItem('lys:prova-intencao') === '0' ? 0 : 1))
  const [proofPaper, setProofPaper] = useState(() => localStorage.getItem('lys:prova-papel') === '1')
  const [lutKey, setLutKey] = useState('')
  const iccInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (proofOn) void listIcc().then(setIccList)
  }, [proofOn])
  const icc = proofId.startsWith('icc:') ? iccList.find((x) => `icc:${x.id}` === proofId) : undefined
  const wantKey = icc ? `${icc.id}|${proofIntent}|${proofPaper}` : ''
  // A tabela do perfil é montada uma vez por perfil, intenção e papel, e fica só na memória.
  useEffect(() => {
    const r = rendererRef.current
    if (!proofOn || !icc || !r || !ready || wantKey === lutKey) return
    try {
      r.setProofLut(iccProofLut(icc, proofIntent, proofPaper), 33)
      setLutKey(wantKey)
    } catch (e) {
      notify(`Não foi possível usar este perfil: ${(e as Error).message}`)
      setProofId('brilhante')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proofOn, icc, wantKey, lutKey, ready])
  const proof = useMemo(() => {
    if (!proofOn) return undefined
    if (proofId.startsWith('icc:')) {
      if (!icc || lutKey !== wantKey) return undefined
      return { white: [1, 1, 1] as [number, number, number], black: 0, sat: 1, warn: proofWarn, icc: true }
    }
    const c = proofById(proofId)
    return { white: c.white, black: c.black, sat: c.sat, warn: proofWarn }
  }, [proofOn, proofId, proofWarn, icc, lutKey, wantKey])
  const loadIcc = async (file: File) => {
    try {
      const data = await file.arrayBuffer()
      const p = parseIcc(data, file.name.replace(/\.(icc|icm)$/i, ''))
      p.toLab(1)
      p.fromLab(1)
      const item = { id: `${Date.now().toString(36)}-${data.byteLength}`, name: p.name, data }
      await addIcc(item)
      setIccList(await listIcc())
      setProofId(`icc:${item.id}`)
      notify(`Perfil "${p.name}" carregado.`)
    } catch (e) {
      notify(`Não foi possível ler o perfil: ${(e as Error).message}`)
    }
  }
  const [hslTab, setHslTab] = useState<'hslHue' | 'hslSat' | 'hslLum'>('hslHue')
  const [onlyPicks, setOnlyPicks] = useState(() => assets.some((a) => a.flag === 'pick'))
  const [clipboard, setClipboard] = useState<Partial<Adjustments>>()
  // O corte fica de fora por padrão: cada foto tem o seu enquadramento.
  const [syncGroups, setSyncGroups] = useState<AdjustmentGroup[]>((Object.keys(ADJUSTMENT_GROUPS) as AdjustmentGroup[]).filter((g) => g !== 'corte' && g !== 'areas' && g !== 'mascaras' && g !== 'corpo' && g !== 'familia'))
  const [renderMs, setRenderMs] = useState<number>()
  const [maskTick, setMaskTick] = useState(0)
  const [localId, setLocalId] = useState<string>()
  const [spotTool, setSpotTool] = useState(false)
  const [spotSize, setSpotSize] = useState(0.015)
  const [spotMode, setSpotMode] = useState<Spot['mode']>('heal')
  const [spotId, setSpotId] = useState<string>()
  const [brush, setBrush] = useState({ size: 30, erase: false })
  const [showLocal, setShowLocal] = useState(false)
  const [cutting, setCutting] = useState(false)
  const personFor = useRef<string | undefined>(undefined)
  const bgFileRef = useRef<HTMLInputElement>(null)

  const strip = useMemo(
    () => [...assets].filter((a) => !onlyPicks || a.flag === 'pick' || a.id === activeId).sort((a, b) => a.capturedAt - b.capturedAt || a.name.localeCompare(b.name)),
    [assets, onlyPicks, activeId],
  )
  const asset = assets.find((a) => a.id === activeId) ?? strip[0]
  const adj = asset?.adjustments
  useAccordionLimit(rightPanel, 2, !!adj)

  // Máscaras dos ajustes locais: só são redesenhadas quando a geometria muda
  // (mexer na exposição de um ajuste local não refaz a máscara).
  const localKey = JSON.stringify((adj?.locals ?? []).map((l) => [l.kind, l.x1, l.y1, l.x2, l.y2, l.rx, l.ry, l.feather, l.invert, l.strokes, l.objects?.length ?? 0]))
  const localsRef = useRef(adj?.locals)
  localsRef.current = adj?.locals
  useEffect(() => {
    const r = rendererRef.current
    if (!ready || !r) return
    const ls = localsRef.current ?? []
    r.setLocalMask(buildLocalMask(ls, r.width, r.height), ls.length)
  }, [ready, localKey])


  // Retoque por área: máscara na hora; o preenchimento (remover/tatuagem) roda em segundo plano.
  const areaKey = JSON.stringify((adj?.areas ?? []).map((a) => [a.kind, a.amount, a.strokes, a.objects?.length ?? 0, a.objects?.[a.objects.length - 1]?.rle.length]))
  const areasRef = useRef(adj?.areas)
  areasRef.current = adj?.areas
  useEffect(() => {
    const r = rendererRef.current
    if (!ready || !r || developing) return
    r.setAreaMask(buildAreaMask(areasRef.current, r.width, r.height))
    setMaskTick((t) => t + 1)
    let alive = true
    setFilling(true)
    updateFill(r, areasRef.current, () => alive)
      .then((changed) => alive && changed && setMaskTick((t) => t + 1))
      .catch((e) => notify(`Não foi possível preencher a área: ${(e as Error).message}`))
      .finally(() => alive && setFilling(false))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, developing, areaKey])
  const setAreaTool = (k?: AreaKind) => {
    setAreaToolState(k)
    if (k) {
      setMaskToolState(undefined)
      setBodyToolState(undefined)
      setSpotTool(false)
      setSpotId(undefined)
      setLocalId(undefined)
      setCropTool(false)
    }
  }
  // Máscaras ajustadas à mão: refaz só as máscaras da IA quando as pinceladas mudam.
  const maskKey = JSON.stringify([(adj?.maskEdits ?? []).map((m) => [m.target, m.strokes]), adj?.faceSkip ?? []])
  const maskSeen = useRef({ id: '', key: '' })
  useEffect(() => {
    const r = rendererRef.current
    if (!asset) return
    const seen = maskSeen.current
    maskSeen.current = { id: asset.id, key: maskKey }
    // Ao trocar de foto, a carga já monta as máscaras com as correções.
    if (seen.id !== asset.id || seen.key === maskKey || !ready || !r || developing) return
    let alive = true
    const id = asset.id
    void refreshMasks(r, asset, personFor.current === id, () => alive).then(() => alive && setMaskTick((t) => t + 1))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maskKey, asset?.id])
  const setBodyTool = (k?: LiquifyMode) => {
    setBodyToolState(k)
    if (k) {
      setAreaToolState(undefined)
      setMaskToolState(undefined)
      setSpotTool(false)
      setSpotId(undefined)
      setLocalId(undefined)
      setCropTool(false)
    }
  }
  const addBodyStroke = (st: import('../core/types').Stroke) => {
    if (!adj || !bodyTool) return
    const label = LIQUIFY_MODES.find((m) => m.mode === bodyTool)?.label ?? ''
    change(`Corpo: ${label.toLowerCase()}`, { liquify: [...(adj.liquify ?? []), { mode: bodyTool, pts: st.pts, size: st.size, strength: bodyBrush.strength }] })
  }
  // Fotografia de família: olhos trocados de outra foto, montados quando a escolha muda.
  const swapKey = JSON.stringify(adj?.faceSwaps ?? [])
  const swapSeen = useRef({ id: '', key: '' })
  useEffect(() => {
    const r = rendererRef.current
    if (!asset) return
    const seen = swapSeen.current
    swapSeen.current = { id: asset.id, key: swapKey }
    if (seen.id !== asset.id || seen.key === swapKey || !ready || !r || developing) return
    let alive = true
    updateSwaps(r, asset, (id) => assets.find((a) => a.id === id), () => alive)
      .then((ch) => alive && ch && setMaskTick((t) => t + 1))
      .catch((e) => notify(`Não foi possível trocar os olhos: ${(e as Error).message}`))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [swapKey, asset?.id])
  const setMaskTool = (k?: MaskTarget) => {
    setMaskToolState(k)
    if (k) {
      setBodyToolState(undefined)
      setAreaToolState(undefined)
      setSpotTool(false)
      setSpotId(undefined)
      setLocalId(undefined)
      setCropTool(false)
    }
  }
  const addMaskStroke = (st: import('../core/types').Stroke) => {
    if (!adj || !maskTool) return
    const list = adj.maskEdits ?? []
    const label = MASK_TARGETS.find((m) => m.target === maskTool)?.label ?? ''
    const next = list.some((m) => m.target === maskTool) ? list.map((m) => (m.target === maskTool ? { ...m, strokes: [...m.strokes, st] } : m)) : [...list, { target: maskTool, strokes: [st] }]
    change(`Máscara ${label.toLowerCase()}: ${st.erase ? 'tirar' : 'somar'}`, { maskEdits: next })
  }
  const addAreaStroke = (st: import('../core/types').Stroke) => {
    if (!adj || !areaTool) return
    const list = adj.areas ?? []
    const info = AREA_KINDS.find((k) => k.kind === areaTool)!
    const cur = list.find((a) => a.kind === areaTool)
    const next = cur ? list.map((a) => (a.kind === areaTool ? { ...a, strokes: [...a.strokes, st] } : a)) : [...list, { id: crypto.randomUUID(), kind: areaTool, strokes: [st], amount: info.amount }]
    change(info.label, { areas: next })
  }

  // Cria o renderizador uma vez.
  useEffect(() => {
    if (!canvasRef.current) return
    try {
      rendererRef.current = new Renderer(canvasRef.current, { p3: window.matchMedia?.('(color-gamut: p3)').matches })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
    return () => {
      rendererRef.current?.dispose()
      rendererRef.current = null
    }
  }, [])

  // Carrega o original da foto ativa.
  useEffect(() => {
    if (!asset) return
    let alive = true
    setReady(false)
    setError(undefined)
    const r = rendererRef.current
    if (!r) return
    personFor.current = (asset.adjustments.bgBlur ?? 0) > 0 || (asset.adjustments.bgMode ?? 'none') !== 'none' ? asset.id : undefined
    setDeveloping(false)
    setPan({ x: 0, y: 0 })
    loadIntoRenderer(r, asset, PREVIEW_MAX, () => alive, () => {
      // Prévia embutida já na tela: dá para olhar e ajustar enquanto o RAW revela.
      setImgSize({ w: r.width, h: r.height })
      setSrcSize({ w: r.width, h: r.height })
      beforeStale.current = true
      setDeveloping(true)
      setReady(true)
    })
      .then(() => {
        if (!alive) return
        setImgSize({ w: r.width, h: r.height })
        setSrcSize({ w: r.width, h: r.height })
        beforeStale.current = true
        setDeveloping(false)
        setReady(true)
        setMaskTick((t) => t + 1)
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asset?.id, asset?.adjustments.cameraProfile])

  // Geometria da prévia: cortando, a foto aparece inteira (já endireitada); com pincéis,
  // manchas ou ajustes locais, aparece a original inteira, onde eles são desenhados.
  const geometry: 'on' | 'tool' | 'off' = cropTool ? 'tool' : spotTool || spotId || localId || areaTool || maskTool || bodyTool ? 'off' : 'on'
  const geoKey = adj ? JSON.stringify([geometry, ...GEOMETRY_KEYS.map((k) => adj[k]), adj.lensDistortion]) : ''
  useEffect(() => {
    beforeStale.current = true
  }, [geoKey])

  // Renderiza a cada mudança, no máximo uma vez por quadro.
  useEffect(() => {
    const r = rendererRef.current
    if (!ready || !r || !adj) return
    const id = requestAnimationFrame(() => {
      // Comparação: o "antes" é desenhado uma vez por foto numa tela 2D ao lado, com o mesmo corte.
      const bc = beforeRef.current
      if (bc && beforeStale.current && canvasRef.current) {
        r.render(baseWithGeometry(adj), { geometry })
        bc.width = canvasRef.current.width
        bc.height = canvasRef.current.height
        bc.getContext('2d')?.drawImage(canvasRef.current, 0, 0)
        beforeStale.current = false
      }
      const t0 = performance.now()
      r.render(before ? baseWithGeometry(adj) : hoverPreset ? applyPartial(adj, hoverPreset.adjustments) : adj, { showMask, maskFocus: maskTool ? MASK_TARGETS.findIndex((m) => m.target === maskTool) + 1 : 0, showLocal: showLocal && !!localId, clip, proof, geometry })
      setRenderMs(performance.now() - t0)
      setImgSize((s) => (s && s.w === r.outW && s.h === r.outH ? s : { w: r.outW, h: r.outH }))
    })
    // Os escopos leem a imagem de volta da GPU: só depois que o controle para de mexer,
    // e sem o aviso de recorte pintado por cima (renderiza limpo, lê e volta).
    const h = mode === 'simples'
      ? 0
      : window.setTimeout(() => {
          const opts = { showMask, maskFocus: maskTool ? MASK_TARGETS.findIndex((m) => m.target === maskTool) + 1 : 0, showLocal: showLocal && !!localId, proof: proof && { ...proof, warn: false }, geometry }
          if (clip || proof?.warn) r.render(before ? baseWithGeometry(adj) : adj, opts)
          setScope(r.scope(scopeKind, 8))
          if (clip || proof?.warn) r.render(before ? baseWithGeometry(adj) : adj, { ...opts, clip, proof })
        }, 160)
    return () => {
      cancelAnimationFrame(id)
      window.clearTimeout(h)
    }
  }, [ready, adj, before, showMask, maskTick, showLocal, localId, localKey, clip, proof, scopeKind, mode, compare, hoverPreset, geometry, maskTool])

  // Recorte de pessoa sob demanda: só quando o desfoque de fundo sai do zero.
  const wantsPerson = (adj?.bgBlur ?? 0) > 0 || (adj?.bgMode ?? 'none') !== 'none' || maskTool === 'pessoa' || (adj?.maskEdits ?? []).some((m) => m.target === 'pessoa' && m.strokes.length > 0)
  // Imagem da troca de fundo: carrega quando muda (decodifica uma vez só).
  const bgImageId = adj?.bgMode === 'imagem' ? adj.bgImage : undefined
  useEffect(() => {
    const r = rendererRef.current
    if (!ready || !r) return
    let alive = true
    loadBackground(r, bgImageId, () => alive).then(() => alive && setMaskTick((t) => t + 1))
    return () => {
      alive = false
    }
  }, [ready, bgImageId])
  const pickBackground = async (file: File | undefined) => {
    if (!file) return
    try {
      const id = await saveBackground(file)
      change('Fundo: imagem', { bgMode: 'imagem', bgImage: id })
    } catch {
      notify('Não foi possível ler essa imagem.')
    }
  }
  useEffect(() => {
    const r = rendererRef.current
    if (!ready || !r || !asset || !wantsPerson || personFor.current === asset.id) return
    personFor.current = asset.id
    let alive = true
    setCutting(true)
    loadExtras(r, asset, () => alive, true).finally(() => {
      if (!alive) return
      setCutting(false)
      setMaskTick((t) => t + 1)
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, wantsPerson, asset?.id])

  const change = useCallback(
    (label: string, patch: Partial<Adjustments>) => {
      if (!asset) return
      update(asset.id, (a) => pushHistory(a, label, applyPartial(a.adjustments, patch)))
    },
    [asset, update],
  )

  const faces = mainFaces(asset?.faces)
  const hasFaces = faces.length > 0

  // Ajuste automático calculado sobre a imagem revelada, sem ajustes, e expondo pela pele quando há rosto.
  const runAuto = () => {
    const r = rendererRef.current
    if (!r || !ready || !asset) return
    r.render(defaultAdjustments(), { geometry: 'off' })
    const px = r.pixels()
    const main = faces.reduce<(typeof faces)[number] | undefined>((a, b) => (!a || b.box[2] * b.box[3] > a.box[2] * a.box[3] ? b : a), undefined)
    const fl = main ? faceLuma(px, main.box, true) : undefined
    change('Automático', autoAdjust(px, fl))
    notify(main ? 'Ajuste automático feito com base na pele do rosto.' : 'Ajuste automático aplicado.')
  }

  const selectedLocal = adj?.locals?.find((l) => l.id === localId)
  // Seleção de objeto por caixa: vale para o pincel de área ligado ou para o ajuste local de pincel.
  const pickTarget = areaTool ? 'area' : selectedLocal?.kind === 'brush' ? 'local' : undefined
  useEffect(() => {
    if (!pickTarget) setObjectPick(false)
  }, [pickTarget, localId, areaTool])
  const onObjectBox = (box: { x: number; y: number; w: number; h: number }) => {
    const r = rendererRef.current
    setObjectPick(false)
    if (!r || !adj) return
    const ob = pickObject(r, box)
    if (!ob) return notify('Não encontrei um objeto nessa caixa. Tente uma caixa mais justa em volta dele.')
    if (areaTool) {
      const list = adj.areas ?? []
      const info = AREA_KINDS.find((k) => k.kind === areaTool)!
      const cur = list.find((a) => a.kind === areaTool)
      const next = cur ? list.map((a) => (a.kind === areaTool ? { ...a, objects: [...(a.objects ?? []), ob] } : a)) : [...list, { id: crypto.randomUUID(), kind: areaTool, strokes: [], objects: [ob], amount: info.amount }]
      change(`${info.label}: objeto selecionado`, { areas: next })
    } else if (selectedLocal) {
      changeLocal(selectedLocal.id, { objects: [...(selectedLocal.objects ?? []), ob] }, 'Objeto selecionado')
      setShowLocal(true)
    }
  }
  const changeLocal = (id: string, patch: Partial<LocalAdjustment>, label: string) => {
    if (!adj) return
    change(label, { locals: adj.locals.map((l) => (l.id === id ? { ...l, ...patch } : l)) })
  }

  const spots = adj?.spots ?? []
  const selectedSpot = spots.find((p) => p.id === spotId)
  const changeSpot = (id: string, patch: Partial<Spot>, label = 'Mancha: posição') => change(label, { spots: spots.map((p) => (p.id === id ? { ...p, ...patch } : p)) })
  const removeSpot = (id: string) => {
    change('Mancha apagada', { spots: spots.filter((p) => p.id !== id) })
    setSpotId(undefined)
  }
  const addSpot = (x: number, y: number) => {
    const r = rendererRef.current
    const sp = newSpot(x, y, spotSize, spotMode)
    if (r) Object.assign(sp, pickSource({ data: r.readback(), width: r.outW, height: r.outH, flipY: true }, x, y, spotSize))
    change(spotMode === 'heal' ? 'Mancha corrigida' : 'Mancha clonada', { spots: [...spots, sp] })
    setSpotId(sp.id)
  }
  const toggleSpotTool = (v: boolean) => {
    setSpotTool(v)
    if (v) {
      setLocalId(undefined)
      setCropTool(false)
      setAreaToolState(undefined)
      setMaskToolState(undefined)
      setBodyToolState(undefined)
    } else setSpotId(undefined)
  }
  const toggleCropTool = (v: boolean) => {
    setCropTool(v)
    if (v) {
      setSpotTool(false)
      setSpotId(undefined)
      setLocalId(undefined)
      setAreaToolState(undefined)
      setMaskToolState(undefined)
      setBodyToolState(undefined)
      setZoom(null)
      setPan({ x: 0, y: 0 })
    }
  }

  const setArr = (key: 'hslHue' | 'hslSat' | 'hslLum', i: number, v: number) => {
    if (!adj) return
    const arr = [...adj[key]]
    arr[i] = v
    change(`HSL ${HSL_BANDS[i]}`, { [key]: arr })
  }

  const syncTargets = [...selection].filter((id) => id !== asset?.id)
  const syncToSelection = () => {
    if (!asset || !syncTargets.length) return
    const patch = pickGroups(asset.adjustments, syncGroups)
    updateMany(syncTargets, (a) => pushHistory(a, 'Sincronizado', applyPartial(a.adjustments, patch)))
    notify(`Ajustes sincronizados em ${syncTargets.length} fotos.`)
  }


  const saveVersion = () => {
    if (!asset) return
    const name = window.prompt('Nome da versão:', `Versão ${asset.versions.length + 1}`)
    if (!name) return
    update(asset.id, (a) => ({ ...a, versions: [...a.versions, { id: crypto.randomUUID(), name, adjustments: a.adjustments, createdAt: Date.now() }] }))
  }

  const step = (d: number) => {
    const i = strip.findIndex((a) => a.id === asset?.id)
    const next = strip[Math.max(0, Math.min(strip.length - 1, i + d))]
    if (next) {
      setActiveId(next.id)
      setSelection(new Set([next.id]))
    }
  }

  // Enquadramento: área da foto (inteira, ou metade direita no lado a lado / referência).
  const sideBySide = compare === 'lado' || compare === 'ref'
  const area: Area = sideBySide ? 'right' : 'all'
  const box = stageSize && imgSize ? place(stageSize, imgSize, zoom, pan, area) : undefined
  const leftBox = sideBySide && stageSize && imgSize ? (compare === 'ref' && refImg ? place(stageSize, { w: refImg.w, h: refImg.h }, null, pan, 'left') : place(stageSize, imgSize, zoom, pan, 'left')) : undefined
  const boxStyle = (b?: Box): React.CSSProperties | undefined => (b ? { position: 'absolute', left: b.left, top: b.top, width: b.width, height: b.height, maxWidth: 'none', maxHeight: 'none' } : undefined)
  const layoutKey = box ? `${Math.round(box.left)},${Math.round(box.top)},${Math.round(box.width)}` : ''
  const view = useRef({ zoom, pan, stageSize, imgSize, area })
  view.current = { zoom, pan, stageSize, imgSize, area }

  const zoomTo = (next: number, at?: [number, number]) => {
    const v = view.current
    if (!v.stageSize || !v.imgSize) return
    const [mx, my] = at ?? [v.stageSize.w / 2, v.stageSize.h / 2]
    const z = zoomAt(v.stageSize, v.imgSize, v.zoom, v.pan, next, mx, my, v.area)
    setZoom(z.zoom)
    setPan(z.pan)
  }
  const fitView = () => {
    setZoom(null)
    setPan({ x: 0, y: 0 })
  }
  const zoomBy = (dir: 1 | -1) => {
    const v = view.current
    if (!v.stageSize || !v.imgSize) return
    zoomTo(stepZoom(v.zoom ?? fitScale(v.stageSize, v.imgSize, v.area), dir))
  }
  const toggleFull = (on: boolean) => {
    setFull(on)
    // Desktop: a janela inteira vai para tela cheia; no navegador, a página.
    if (isDesktop()) {
      void import('@tauri-apps/api/window').then((m) => m.getCurrentWindow().setFullscreen(on)).catch(() => {})
    } else if (on && !document.fullscreenElement) {
      void document.documentElement.requestFullscreen?.().catch(() => {})
    } else if (!on && document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {})
    }
  }
  useEffect(() => {
    // No navegador o ESC sai da tela cheia sozinho: acompanha.
    const ch = () => {
      if (!document.fullscreenElement) setFull(false)
    }
    document.addEventListener('fullscreenchange', ch)
    return () => document.removeEventListener('fullscreenchange', ch)
  }, [])

  // Tamanho do palco e zoom pela rodinha do mouse (em volta do cursor).
  useEffect(() => {
    if (!stageEl) return
    const measure = () => setStageSize({ w: stageEl.clientWidth, h: stageEl.clientHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(stageEl)
    const wheel = (e: WheelEvent) => {
      const v = view.current
      if (!v.stageSize || !v.imgSize) return
      e.preventDefault()
      const r = stageEl.getBoundingClientRect()
      const cur = v.zoom ?? fitScale(v.stageSize, v.imgSize, v.area)
      zoomTo(cur * Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.0025), [e.clientX - r.left, e.clientY - r.top])
    }
    stageEl.addEventListener('wheel', wheel, { passive: false })
    return () => {
      ro.disconnect()
      stageEl.removeEventListener('wheel', wheel)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageEl])

  // Arrastar a foto ampliada (fora das ferramentas de pincel, que usam o mesmo clique).
  const panDrag = useRef<{ x: number; y: number; px: number; py: number }>(undefined)
  const onStageDown = (e: React.PointerEvent) => {
    const t = e.target as HTMLElement
    if (zoom === null || (t !== canvasRef.current && t !== stageEl && t !== beforeRef.current)) return
    panDrag.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  const onStageMove = (e: React.PointerEvent) => {
    const d = panDrag.current
    if (d) setPan({ x: d.px + e.clientX - d.x, y: d.py + e.clientY - d.y })
  }
  const onStageUp = () => {
    panDrag.current = undefined
  }

  // Barra do antes/depois: arrasta para os lados.
  const splitDrag = useRef(false)
  const moveSplit = (e: React.PointerEvent) => {
    if (!splitDrag.current || !box || !stageEl) return
    const r = stageEl.getBoundingClientRect()
    setSplit(Math.min(1, Math.max(0, (e.clientX - r.left - box.left) / box.width)))
  }

  // Visualização de referência: outra foto do ensaio à esquerda, para igualar o estilo.
  const refAsset = assets.find((a) => a.id === refId && a.id !== asset?.id) ?? assets.find((a) => a.id !== asset?.id)
  useEffect(() => {
    if (compare !== 'ref' || !refAsset) return
    let alive = true
    let url: string | undefined
    viewableBlob(refAsset, 2048)
      .then(async (b) => {
        if (!b || !alive) return
        const bmp = await createImageBitmap(b, { imageOrientation: 'from-image' })
        url = URL.createObjectURL(b)
        if (alive) setRefImg({ url, w: bmp.width, h: bmp.height })
        bmp.close()
      })
      .catch(() => {})
    return () => {
      alive = false
      if (url) URL.revokeObjectURL(url)
      setRefImg(undefined)
    }
  }, [compare, refAsset?.id])

  // Arrastar fotos para a área de edição: entram no catálogo e abrem aqui.
  const addDropped = async (items: ({ entry: import('../core/desktop').FileEntry } | File)[]) => {
    if (!items.length) return
    const before = new Set(assets.map((a) => a.id))
    const next = await importFiles(items, assets, () => {}, undefined)
    api.setAssets((prev) => mergeImported(prev, next))
    const added = next.filter((a) => !before.has(a.id))
    if (added[0]) {
      setActiveId(added[0].id)
      setSelection(new Set([added[0].id]))
    }
    notify(added.length ? `${added.length} ${added.length === 1 ? 'foto adicionada' : 'fotos adicionadas'} ao catálogo.` : 'Essas fotos já estão no catálogo.')
  }
  const addDroppedRef = useRef(addDropped)
  addDroppedRef.current = addDropped
  useEffect(() => {
    if (!isDesktop()) return
    let off: (() => void) | undefined
    let dead = false
    onDropPaths(async (paths) => addDroppedRef.current((await scanPaths(paths)).map((entry) => ({ entry }))), setDropOver).then((f) => (dead ? f() : (off = f)))
    return () => {
      dead = true
      off?.()
    }
  }, [])

  // Atalhos do editor.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (!asset) return
      // ESC sempre desliga o pincel, mesmo com o foco num controle deslizante ou num botão.
      const typing = e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLInputElement && !['range', 'checkbox', 'radio', 'button'].includes(e.target.type))
      if (e.key !== 'Escape' && (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) return
      if (e.key === 'Escape' && typing) return
      if (e.key === 'Escape' && e.target instanceof HTMLElement && e.target !== document.body) e.target.blur()
      const k = e.key.toLowerCase()
      const mod = e.ctrlKey || e.metaKey
      if (mod && k === 'z' && !e.shiftKey) update(asset.id, undo)
      else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) update(asset.id, redo)
      else if (mod && e.shiftKey && k === 'c') {
        setClipboard(pickGroups(asset.adjustments, syncGroups))
        notify('Ajustes copiados.')
      } else if (mod && e.shiftKey && k === 'v' && clipboard) change('Ajustes colados', clipboard)
      else if (!mod && k === 'y') setBefore(true)
      else if (!mod && k === 'arrowright') step(1)
      else if (!mod && k === 'arrowleft') step(-1)
      else if (!mod && k === 'm') setShowMask((v) => !v)
      else if (!mod && k === 'j') setClip((v) => !v)
      else if (!mod && k === 's') setProofOn((v) => !v)
      else if (!mod && k === 'h') toggleSpotTool(!spotTool)
      else if (!mod && k === 'r') toggleCropTool(!cropTool)
      else if ((k === 'escape' || k === 'enter') && cropTool) toggleCropTool(false)
      else if (k === 'escape' && objectPick) setObjectPick(false)
      else if (k === 'escape' && areaTool) setAreaTool(undefined)
      else if (k === 'escape' && maskTool) setMaskTool(undefined)
      else if (k === 'escape' && bodyTool) setBodyTool(undefined)
      else if (!mod && k === 'x' && maskTool) setMaskBrush((b) => ({ ...b, erase: !b.erase }))
      else if (k === 'escape' && (spotTool || spotId)) {
        // ESC desliga o pincel de manchas e solta a mancha selecionada.
        toggleSpotTool(false)
        setSpotId(undefined)
      } else if (k === 'escape' && localId) setLocalId(undefined)
      else if (k === 'escape' && full) toggleFull(false)
      else if (k === 'escape' && lights) setLights(0)
      else if (k === 'escape' && compare !== 'off') setCompare('off')
      else if (k === '+' || k === '=') zoomBy(1)
      else if (k === '-' || k === '_') zoomBy(-1)
      else if (k === '0' && mod) fitView()
      else if (!mod && k === 'z') (zoom === null ? zoomTo(1) : fitView())
      else if (!mod && k === 'f') toggleFull(!full)
      else if (!mod && k === 'l') setLights((l) => ((l + 1) % 3) as 0 | 1 | 2)
      else if (!mod && k === 'b') setCompare((c) => (c === 'off' ? 'split' : c === 'split' ? 'lado' : 'off'))
      else if (!mod && k === 'a') runAuto()
      else return
      e.preventDefault()
    }
    const up = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'y') setBefore(false)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  })

  const clickStrip = (a: AssetMeta, e: React.MouseEvent) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      const next = new Set(selection)
      if (asset) next.add(asset.id)
      if (next.has(a.id) && a.id !== asset?.id) next.delete(a.id)
      else next.add(a.id)
      setSelection(next)
    } else {
      setActiveId(a.id)
      setSelection(new Set([a.id]))
    }
  }

  if (!asset || !adj)
    return (
      <div className="glass empty">
        <h2>Nenhuma foto para editar</h2>
        <button className="btn primary" onClick={() => api.go('importar')}>
          Importar fotos
        </button>
      </div>
    )

  const simple = mode === 'simples'
  const tech = mode === 'tecnico'
  const fmtEv = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(2)} EV`

  return (
    <div className="workspace">
      <aside className="glass panel side" aria-label="Histórico, versões e presets">
        <PresetsPanel
          presets={presets}
          setPresets={setPresets}
          current={() => asset && pickGroups(asset.adjustments, syncGroups)}
          onApply={(p) => {
            setHoverPreset(undefined)
            change(`Preset: ${p.name}`, p.adjustments)
          }}
          onHover={setHoverPreset}
          notify={notify}
        />
        <div className="divider" />
        <h3>
          <History size={13} /> Histórico
        </h3>
        <div className="row">
          <button className="btn small" disabled={!canUndo(asset)} onClick={() => update(asset.id, undo)} title="Ctrl+Z">
            Desfazer
          </button>
          <button className="btn small" disabled={!canRedo(asset)} onClick={() => update(asset.id, redo)} title="Ctrl+Shift+Z">
            Refazer
          </button>
        </div>
        <div className="list" style={{ maxHeight: 260, overflowY: 'auto' }}>
          {asset.history
            .map((h, i) => ({ h, i }))
            .reverse()
            .map(({ h, i }) => (
              <button key={i} className={i === asset.historyIndex ? 'current' : i > asset.historyIndex ? 'future' : ''} onClick={() => update(asset.id, (a) => jumpHistory(a, i))}>
                <span>{h.label}</span>
                <span className="quiet">{new Date(h.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
              </button>
            ))}
        </div>
        <button className="btn small" onClick={() => change('Redefinir tudo', defaultAdjustments())}>
          Redefinir ajustes
        </button>
        <div className="divider" />
        <h3>
          <GitBranch size={13} /> Versões
        </h3>
        <div className="list">
          {asset.versions.map((v) => (
            <button key={v.id} onClick={() => change(`Versão: ${v.name}`, v.adjustments)}>
              <span>{v.name}</span>
              <span className="quiet">{new Date(v.createdAt).toLocaleDateString('pt-BR')}</span>
            </button>
          ))}
          {!asset.versions.length && <span className="quiet">Nenhuma versão salva.</span>}
        </div>
        <button className="btn small" onClick={saveVersion}>
          Salvar versão
        </button>
        <div className="divider" />
      </aside>
      <Splitter side="left" />

      {lights > 0 && <div className={`lights-out level-${lights}`} onClick={() => setLights(0)} aria-hidden="true" />}
      <main className={`main${full ? ' full-view' : ''}${lights ? ` lit lit-${lights}` : ''}`}>
        <div
          ref={setStageEl}
          className={`stage${zoom !== null ? ' zoomed' : ''}${dropOver ? ' drop-over' : ''}`}
          onPointerDown={onStageDown}
          onPointerMove={onStageMove}
          onPointerUp={onStageUp}
          onDragOver={(e) => {
            if (isDesktop()) return
            e.preventDefault()
            setDropOver(true)
          }}
          onDragLeave={() => setDropOver(false)}
          onDrop={(e) => {
            if (isDesktop()) return
            e.preventDefault()
            setDropOver(false)
            void addDropped([...e.dataTransfer.files])
          }}
        >
          <canvas ref={canvasRef} aria-label={`Prévia de ${asset.name}`} style={{ opacity: ready ? 1 : 0.3, ...boxStyle(box) }} />
          {(compare === 'split' || compare === 'lado') && (
            <canvas
              ref={beforeRef}
              className="before-canvas"
              aria-hidden="true"
              style={{ ...boxStyle(compare === 'split' ? box : leftBox), clipPath: compare === 'split' ? `inset(0 ${(1 - split) * 100}% 0 0)` : undefined }}
            />
          )}
          {compare === 'ref' && refImg && <img className="ref-img" src={refImg.url} alt="" style={boxStyle(leftBox)} />}
          {compare === 'split' && box && (
            <div
              className="split-bar"
              role="slider"
              aria-label="Barra do antes e depois"
              aria-valuenow={Math.round(split * 100)}
              tabIndex={0}
              style={{ left: box.left + box.width * split, top: Math.max(0, box.top), height: Math.min(box.height, stageSize?.h ?? box.height) }}
              onPointerDown={(e) => {
                splitDrag.current = true
                e.currentTarget.setPointerCapture(e.pointerId)
                e.stopPropagation()
              }}
              onPointerMove={moveSplit}
              onPointerUp={() => (splitDrag.current = false)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') setSplit((v) => Math.max(0, v - 0.05))
                if (e.key === 'ArrowRight') setSplit((v) => Math.min(1, v + 0.05))
              }}
            >
              <span />
            </div>
          )}
          {compare !== 'off' && box && (
            <>
              <div className="glass float compare-tag" style={{ top: 12, left: compare === 'split' ? Math.max(12, box.left + 8) : leftBox ? leftBox.left + 8 : 12 }}>
                {compare === 'ref' ? 'Referência' : 'Antes'}
              </div>
              <div className="glass float compare-tag" style={{ top: 12, right: compare === 'split' ? Math.max(12, (stageSize?.w ?? 0) - box.left - box.width + 8) : 12 }}>
                Depois
              </div>
            </>
          )}
          {compare === 'ref' && (
            <div className="glass float ref-pick" style={{ bottom: 66, left: 12 }}>
              <select aria-label="Foto de referência" value={refAsset?.id ?? ''} onChange={(e) => setRefId(e.target.value)}>
                {assets
                  .filter((a) => a.id !== asset.id)
                  .map((a) => (
                    <option key={a.id} value={a.id} data-no-tr>
                      {a.name}
                    </option>
                  ))}
              </select>
            </div>
          )}
          {full && (
            <div className="glass float quiet" style={{ top: 12, right: 12 }}>
              ESC para sair da tela cheia
            </div>
          )}
          {dropOver && (
            <div className="drop-hint">
              <ImagePlus size={28} /> Solte as fotos para abrir no editor
            </div>
          )}
          {error && (
            <div className="glass float" style={{ top: 12, left: 12, color: 'var(--warn)' }}>
              {error}
            </div>
          )}
          <div className="glass float" style={{ top: 12, left: 12, display: error || compare !== 'off' || full ? 'none' : undefined }}>
            {ready && !developing ? <span className="status-dot" data-before={before || undefined} /> : <Loader2 size={13} className="spin" />}
            {developing ? 'Prévia rápida, revelando RAW…' : ready ? (before ? 'Antes' : 'Depois') : asset.raw ? 'Revelando RAW…' : 'Carregando…'} · <span data-no-tr>{asset.name}</span>
          </div>
          {tech && renderMs !== undefined && (
            <div className="glass float quiet" style={{ top: 12, right: 12 }}>
              prévia em {renderMs.toFixed(1)} ms
            </div>
          )}
          {ready && cropTool && box && srcSize && <CropOverlay box={box} adj={adj} src={srcSize} change={change} />}
          {ready && !before && objectPick && pickTarget && <BoxOverlay canvas={canvasRef.current} layout={layoutKey} onBox={onObjectBox} />}
          {ready && !before && areaTool && !objectPick && (
            <LocalOverlay
              canvas={canvasRef.current}
              layout={layoutKey}
              local={{ id: 'area', kind: 'brush', x1: 0, y1: 0, x2: 0, y2: 0, rx: 0, ry: 0, feather: 0, invert: false, strokes: [], exposure: 0, contrast: 0, temperature: 0, tint: 0, saturation: 0, sharpen: 0 }}
              brush={areaBrush}
              onChange={() => {}}
              onStroke={addAreaStroke}
            />
          )}
          {ready && !before && bodyTool && (
            <LocalOverlay
              canvas={canvasRef.current}
              layout={layoutKey}
              local={{ id: 'corpo', kind: 'brush', x1: 0, y1: 0, x2: 0, y2: 0, rx: 0, ry: 0, feather: 0, invert: false, strokes: [], exposure: 0, contrast: 0, temperature: 0, tint: 0, saturation: 0, sharpen: 0 }}
              brush={{ size: bodyBrush.size, erase: false }}
              onChange={() => {}}
              onStroke={addBodyStroke}
            />
          )}
          {ready && !before && maskTool && (
            <LocalOverlay
              canvas={canvasRef.current}
              layout={layoutKey}
              local={{ id: 'mascara', kind: 'brush', x1: 0, y1: 0, x2: 0, y2: 0, rx: 0, ry: 0, feather: 0, invert: false, strokes: [], exposure: 0, contrast: 0, temperature: 0, tint: 0, saturation: 0, sharpen: 0 }}
              brush={maskBrush}
              onChange={() => {}}
              onStroke={addMaskStroke}
            />
          )}
          {ready && !before && (spotTool || selectedSpot) && (
            <SpotOverlay
              canvas={canvasRef.current}
              layout={layoutKey}
              spots={spots}
              size={spotSize}
              selectedId={spotId}
              onSelect={setSpotId}
              onAdd={addSpot}
              onChange={(id, patch) => changeSpot(id, patch)}
              onRemove={removeSpot}
            />
          )}
          {ready && !before && !spotTool && selectedLocal && !(objectPick && pickTarget === 'local') && (
            <LocalOverlay
              canvas={canvasRef.current}
              layout={layoutKey}
              local={selectedLocal}
              brush={brush}
              onChange={(patch) => changeLocal(selectedLocal.id, patch, 'Ajuste local: posição')}
              onStroke={(st) => changeLocal(selectedLocal.id, { strokes: [...selectedLocal.strokes, st] }, 'Pincel')}
            />
          )}
          {proofOn && (
            <div className="glass float dock proof-dock" role="group" aria-label="Opções da prova de impressão" style={{ bottom: 66, left: '50%', transform: 'translateX(-50%)' }}>
                <select
                  className="proof-select"
                  aria-label="Papel da prova"
                  value={proofId}
                  onChange={(e) => {
                    if (e.target.value === '__carregar') iccInput.current?.click()
                    else setProofId(e.target.value)
                  }}
                >
                  <optgroup label="Simulação aproximada">
                    {PROOFS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Perfis ICC">
                    {iccList.map((p) => (
                      <option key={p.id} value={`icc:${p.id}`} data-no-tr>
                        {p.name}
                      </option>
                    ))}
                    <option value="__carregar">Carregar perfil ICC…</option>
                  </optgroup>
                </select>
                <input
                  ref={iccInput}
                  type="file"
                  accept=".icc,.icm,application/vnd.iccprofile"
                  hidden
                  aria-label="Arquivo do perfil ICC"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) void loadIcc(f)
                    e.target.value = ''
                  }}
                />
                {icc && (
                  <>
                    <select
                      className="proof-select narrow"
                      aria-label="Intenção da prova"
                      value={proofIntent}
                      onChange={(e) => {
                        setProofIntent(Number(e.target.value))
                        localStorage.setItem('lys:prova-intencao', e.target.value)
                      }}
                    >
                      <option value={0}>Perceptual</option>
                      <option value={1}>Colorimétrico relativo</option>
                    </select>
                    <button
                      className="btn small"
                      aria-pressed={proofPaper}
                      onClick={() => {
                        setProofPaper((v) => !v)
                        localStorage.setItem('lys:prova-papel', proofPaper ? '0' : '1')
                      }}
                    >
                      Simular papel
                    </button>
                    <button
                      className="btn small"
                      aria-label="Remover perfil"
                      onClick={async () => {
                        await removeIcc(icc.id)
                        setIccList(await listIcc())
                        setProofId('brilhante')
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </>
                )}
                <button className="btn small" aria-pressed={proofWarn} onClick={() => setProofWarn((v) => !v)}>
                  Fora do papel
                </button>
              </div>
          )}
          <div className="glass float dock view-dock" role="group" aria-label="Visualização">
            <button className="btn small" aria-label="Diminuir zoom" onClick={() => zoomBy(-1)} disabled={!ready}>
              <ZoomOut size={15} />
            </button>
            <button className="btn small zoom-level" aria-label="Ajustar à tela" aria-pressed={zoom === null} onClick={() => (zoom === null ? zoomTo(1) : fitView())} disabled={!ready}>
              {zoom === null ? <Scan size={15} /> : `${Math.round(zoom * 100)}%`}
            </button>
            <button className="btn small" aria-label="Aumentar zoom" onClick={() => zoomBy(1)} disabled={!ready}>
              <ZoomIn size={15} />
            </button>
            <span className="sep h" />
            <button className="btn small" aria-label="Antes e depois com barra" aria-pressed={compare === 'split'} onClick={() => setCompare((c) => (c === 'split' ? 'off' : 'split'))} disabled={!ready}>
              <SquareSplitHorizontal size={15} />
            </button>
            <button className="btn small" aria-label="Antes e depois lado a lado" aria-pressed={compare === 'lado'} onClick={() => setCompare((c) => (c === 'lado' ? 'off' : 'lado'))} disabled={!ready}>
              <Columns2 size={15} />
            </button>
            <button className="btn small" aria-label="Visualização de referência" aria-pressed={compare === 'ref'} onClick={() => setCompare((c) => (c === 'ref' ? 'off' : 'ref'))} disabled={!ready || assets.length < 2}>
              VR
            </button>
            <button className="btn small" aria-label="Luzes apagadas" aria-pressed={lights > 0} onClick={() => setLights((l) => ((l + 1) % 3) as 0 | 1 | 2)}>
              <Moon size={15} />
            </button>
            <button className="btn small" aria-label={full ? 'Sair da tela cheia' : 'Tela cheia'} aria-pressed={full} onClick={() => toggleFull(!full)}>
              {full ? <Shrink size={15} /> : <Expand size={15} />}
            </button>
          </div>
          <div className="glass float dock" style={{ bottom: 14, left: '50%', transform: 'translateX(-50%)' }}>
            <button className="btn small" onClick={() => step(-1)} aria-label="Foto anterior" title="Seta esquerda">
              <ChevronLeft size={16} />
            </button>
            <button className="btn small" aria-pressed={before} onMouseDown={() => setBefore(true)} onMouseUp={() => setBefore(false)} onMouseLeave={() => setBefore(false)} title="Segure Y">
              <SplitSquareHorizontal size={15} /> Antes
            </button>
            <button className="btn small" aria-pressed={showMask} onClick={() => setShowMask((v) => !v)} title="M">
              <ScanFace size={15} /> Máscaras
            </button>
            <button className="btn small" aria-pressed={clip} onClick={() => setClip((v) => !v)} title="J: altas luzes estouradas em vermelho, sombras empastadas em azul">
              <TriangleAlert size={15} /> Recortes
            </button>
            <button className="btn small" aria-pressed={proofOn} onClick={() => setProofOn((v) => !v)} title="S">
              <Printer size={15} /> Prova de impressão
            </button>
            <button className="btn small" onClick={runAuto} disabled={!ready} title="A">
              <Wand2 size={15} /> Auto
            </button>
            <span className="sep" />
            <button className="btn small" onClick={() => step(1)} aria-label="Próxima foto" title="Seta direita">
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
        <div className="glass row" style={{ padding: '0 8px', flexWrap: 'nowrap' }}>
          <label className="row quiet" style={{ whiteSpace: 'nowrap', padding: '0 4px' }}>
            <input type="checkbox" checked={onlyPicks} onChange={(e) => setOnlyPicks(e.target.checked)} /> Só escolhidas
          </label>
          <div
            className="strip"
            aria-label="Tira do ensaio (Ctrl+clique para selecionar várias)"
            onWheel={(e) => {
              // A roda do mouse (para cima e para baixo) corre a tira para os lados.
              if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY
            }}
          >
            {strip.map((a) => (
              <StripItem key={a.id} asset={a} active={a.id === asset.id} selected={selection.has(a.id)} onClick={(e) => clickStrip(a, e)} />
            ))}
          </div>
        </div>
      </main>

      <Splitter side="right" />
      <aside ref={rightPanel} className="glass panel side-r" aria-label="Ajustes">
        {!simple && <Scopes data={scope} kind={scopeKind} onKind={setScopeKind} clip={clip} onClip={() => setClip((v) => !v)} />}

        <details className="section" open>
          <summary>
            <h2>
              <Sun size={16} /> Luz e cor
            </h2>
          </summary>
          {asset.raw && (
            <CameraProfileField camera={asset.raw} value={adj.cameraProfile} notify={notify} onChange={(id) => change(id ? 'Perfil de câmera' : 'Perfil de câmera: padrão', { cameraProfile: id || undefined })} />
          )}
          <button className="btn magic wide" style={{ marginBottom: 4 }} onClick={runAuto} disabled={!ready} title="A">
            <Wand2 size={16} /> Ajuste automático
          </button>
          <Slider label="Temperatura" track="temp" value={adj.temperature} min={-100} max={100} onChange={(v) => change('Temperatura', { temperature: v })} />
          <Slider label="Matiz (tint)" track="tint" value={adj.tint} min={-100} max={100} onChange={(v) => change('Matiz', { tint: v })} />
          <Slider label="Exposição" value={adj.exposure} min={-4} max={4} step={0.05} format={fmtEv} onChange={(v) => change('Exposição', { exposure: v })} />
          <Slider label="Contraste" value={adj.contrast} min={-100} max={100} onChange={(v) => change('Contraste', { contrast: v })} />
          <Slider label="Altas luzes" value={adj.highlights} min={-100} max={100} onChange={(v) => change('Altas luzes', { highlights: v })} />
          <Slider label="Sombras" value={adj.shadows} min={-100} max={100} onChange={(v) => change('Sombras', { shadows: v })} />
          {!simple && <Slider label="Brancos" value={adj.whites} min={-100} max={100} onChange={(v) => change('Brancos', { whites: v })} />}
          {!simple && <Slider label="Pretos" value={adj.blacks} min={-100} max={100} onChange={(v) => change('Pretos', { blacks: v })} />}
          <Slider label="Vibração" value={adj.vibrance} min={-100} max={100} onChange={(v) => change('Vibração', { vibrance: v })} />
          <Slider label="Saturação" value={adj.saturation} min={-100} max={100} onChange={(v) => change('Saturação', { saturation: v })} />
        </details>

        <div className="divider" />
        <FiltersSection
          onHover={setHoverPreset}
          onApply={(p) => {
            setHoverPreset(undefined)
            change(`Filtro: ${p.name}`, p.adjustments)
          }}
        />
        <div className="divider" />
        <CropSection adj={adj} change={change} active={cropTool} setActive={toggleCropTool} src={srcSize} />
        <div className="divider" />
        <details className="section" open>
          <summary>
            <h2>
              <Smile size={16} /> Retrato
            </h2>
          </summary>
          <div className={`pill ${hasFaces ? '' : 'off'}`} style={{ alignSelf: 'flex-start' }}>
            <ScanFace size={13} />
            {asset.faces === undefined
              ? 'Rostos ainda não analisados'
              : hasFaces
                ? `${faces.length} ${faces.length === 1 ? 'rosto detectado' : 'rostos detectados'} pela IA.`
                : 'Nenhum rosto detectado'}
          </div>
          <Slider label="Suavizar pele" value={adj.skinSmooth} min={0} max={100} onChange={(v) => change('Suavizar pele', { skinSmooth: v })} />
          <Slider label="Realçar olhos" value={adj.eyes} min={0} max={100} disabled={!hasFaces} onChange={(v) => change('Realçar olhos', { eyes: v })} />
          <Slider label="Clarear dentes" value={adj.teeth} min={0} max={100} disabled={!hasFaces} onChange={(v) => change('Clarear dentes', { teeth: v })} />
          <Slider label="Suavizar olheiras" value={adj.undereye} min={0} max={100} disabled={!hasFaces} onChange={(v) => change('Olheiras', { undereye: v })} />
          <Slider label="Remover imperfeições" value={adj.blemish} min={0} max={100} onChange={(v) => change('Imperfeições', { blemish: v })} />
          <div className="hint">
            <Info size={14} />
            <span>A pele é suavizada sem tocar olhos, sobrancelhas e lábios. Em Máscaras (M): pele em rosa, olhos em azul, dentes em amarelo.</span>
          </div>
          <Slider label="Nitidez" value={adj.sharpen} min={0} max={100} onChange={(v) => change('Nitidez', { sharpen: v })} />
        </details>
        <FamilySection adj={adj} asset={asset} assets={assets} change={change} />

        {!simple && (
          <>
            <div className="divider" />
            <CurvesSection adj={adj} change={change} />
            <div className="divider" />
            <details className="section">
              <summary>
                <h2>
                  <Palette size={16} /> HSL por cor
                </h2>
              </summary>
              <div className="seg" role="tablist">
                {(
                  [
                    ['hslHue', 'Matiz'],
                    ['hslSat', 'Saturação'],
                    ['hslLum', 'Luminância'],
                  ] as const
                ).map(([k, l]) => (
                  <button key={k} role="tab" aria-selected={hslTab === k} aria-pressed={hslTab === k} onClick={() => setHslTab(k)}>
                    {l}
                  </button>
                ))}
              </div>
              {HSL_BANDS.map((band, i) => (
                <Slider key={band} label={band} value={adj[hslTab][i]} min={-100} max={100} onChange={(v) => setArr(hslTab, i, v)} />
              ))}
            </details>
            <div className="divider" />
            <GradingSection adj={adj} change={change} />
            <div className="divider" />
            <DetailSection adj={adj} change={change} />
            <div className="divider" />
            <LensSection adj={adj} change={change} />
            <div className="divider" />
            <CalibrationSection adj={adj} change={change} />
            <div className="divider" />
            <details className="section">
              <summary>
                <h2>
                  <Aperture size={16} /> Efeitos
                </h2>
              </summary>
              <Slider label="Vinheta" value={adj.vignette} min={-100} max={100} onChange={(v) => change('Vinheta', { vignette: v })} />
              <Slider label={cutting ? 'Desfocar fundo (recortando…)' : 'Desfocar fundo'} value={adj.bgBlur} min={0} max={100} onChange={(v) => change('Desfocar fundo', { bgBlur: v })} />
              <div className="quiet">A IA recorta a pessoa do fundo na hora. Funciona melhor em retratos; confira as bordas em Máscaras (M).</div>
            </details>
            <div className="divider" />
            <details className="section" open={adj.bgMode !== 'none' || undefined}>
              <summary>
                <h2>
                  <ImageIcon size={16} /> Trocar fundo
                </h2>
              </summary>
              <div className="row" style={{ gap: 6 }} role="radiogroup" aria-label="Tipo de fundo">
                {(
                  [
                    ['none', 'Original'],
                    ['cor', 'Cor lisa'],
                    ['estudio', 'Estúdio'],
                    ['imagem', 'Imagem'],
                  ] as const
                ).map(([m, label]) => (
                  <button key={m} className="chip" role="radio" aria-checked={adj.bgMode === m} aria-pressed={adj.bgMode === m} onClick={() => (m === 'imagem' && !adj.bgImage ? bgFileRef.current?.click() : change('Fundo: tipo', { bgMode: m }))}>
                    {label}
                  </button>
                ))}
              </div>
              <input ref={bgFileRef} type="file" accept="image/*" hidden aria-label="Imagem de fundo" onChange={(e) => { pickBackground(e.target.files?.[0]); e.target.value = '' }} />
              {(adj.bgMode === 'cor' || adj.bgMode === 'estudio') && (
                <div className="row" style={{ gap: 14 }}>
                  <label className="row quiet color-field">
                    <input type="color" value={adj.bgColor} onChange={(e) => change('Fundo: cor', { bgColor: e.target.value })} />
                    {adj.bgMode === 'estudio' ? 'Cor do centro' : 'Cor do fundo'}
                  </label>
                  {adj.bgMode === 'estudio' && (
                    <label className="row quiet color-field">
                      <input type="color" value={adj.bgColor2} onChange={(e) => change('Fundo: cor das bordas', { bgColor2: e.target.value })} />
                      Cor das bordas
                    </label>
                  )}
                </div>
              )}
              {adj.bgMode === 'imagem' && (
                <>
                  <button className="btn small" onClick={() => bgFileRef.current?.click()}>
                    <ImageIcon size={14} /> Trocar imagem de fundo
                  </button>
                  <Slider label="Desfocar imagem de fundo" value={adj.bgImageBlur} min={0} max={100} defaultValue={15} onChange={(v) => change('Fundo: desfoque', { bgImageBlur: v })} />
                </>
              )}
              {adj.bgMode !== 'none' && <Slider label={cutting ? 'Borda do recorte (recortando…)' : 'Borda do recorte'} value={adj.bgEdge} min={-100} max={100} onChange={(v) => change('Fundo: borda', { bgEdge: v })} />}
              {adj.bgMode !== 'none' && <Slider label="Limpar halo da borda" value={adj.bgDefringe ?? 50} min={0} max={100} defaultValue={50} onChange={(v) => change('Fundo: halo', { bgDefringe: v })} />}
              <div className="quiet">O novo fundo recebe os mesmos ajustes de luz e cor da foto. Confira os fios de cabelo em Máscaras (M).</div>
            </details>
          </>
        )}

        <div className="divider" />
        <AiRetouchSection adj={adj} change={change} hasFaces={hasFaces} tool={areaTool} setTool={setAreaTool} brush={areaBrush} setBrush={setAreaBrush} filling={filling} objectPick={objectPick} setObjectPick={setObjectPick} />
        <BodySection adj={adj} change={change} tool={bodyTool} setTool={setBodyTool} brush={bodyBrush} setBrush={setBodyBrush} />
        <MaskEditSection adj={adj} change={change} tool={maskTool} setTool={setMaskTool} brush={maskBrush} setBrush={setMaskBrush} />
        <div className="divider" />
        <SpotsSection
          active={spotTool}
          setActive={toggleSpotTool}
          spots={spots}
          size={spotSize}
          setSize={setSpotSize}
          mode={spotMode}
          setMode={setSpotMode}
          selected={selectedSpot}
          onChange={changeSpot}
          onRemove={removeSpot}
          onClear={() => change('Manchas apagadas', { spots: [] })}
        />
        <div className="divider" />
        <LocalsSection
          adj={adj}
          selectedId={localId}
          onSelect={(id) => {
            setLocalId(id)
            if (id) {
              toggleSpotTool(false)
              setAreaToolState(undefined)
              setMaskToolState(undefined)
              setBodyToolState(undefined)
            }
          }}
          brush={brush}
          setBrush={setBrush}
          showMask={showLocal}
          setShowMask={setShowLocal}
          change={change}
          changeLocal={changeLocal}
          objectPick={objectPick}
          setObjectPick={setObjectPick}
        />
        <div className="divider" />
        <h3>
          <Copy size={13} /> Copiar e sincronizar
        </h3>
        <div className="row" style={{ gap: 4 }}>
          {(Object.keys(ADJUSTMENT_GROUPS) as AdjustmentGroup[]).map((g) => (
            <button key={g} className="chip mini" aria-pressed={syncGroups.includes(g)} onClick={() => setSyncGroups((s) => (s.includes(g) ? s.filter((x) => x !== g) : [...s, g]))}>
              {GROUP_LABELS[g]}
            </button>
          ))}
        </div>
        <div className="row">
          <button className="btn small" onClick={() => { setClipboard(pickGroups(adj, syncGroups)); notify('Ajustes copiados.') }} title="Ctrl+Shift+C">
            Copiar
          </button>
          <button className="btn small" disabled={!clipboard} onClick={() => clipboard && change('Ajustes colados', clipboard)} title="Ctrl+Shift+V">
            Colar
          </button>
          <button className="btn small primary" disabled={!syncTargets.length} onClick={syncToSelection}>
            Sincronizar ({syncTargets.length})
          </button>
        </div>
        <div className="quiet">Para sincronizar, selecione outras fotos na tira com Ctrl+clique.</div>
      </aside>
    </div>
  )
}
