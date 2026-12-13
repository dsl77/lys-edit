import { createStore, del, delMany, get, set, setMany } from 'idb-keyval'
import { defaultAdjustments } from './adjustments'
import { analyze, applyFaces, groupBursts } from './analysis'
import { copyVerified, readPhoto, type FileEntry } from './desktop'
import { subfolderFor, type IngestSettings } from './ingest'
import { detectFaces, signFaces } from './faces'
import { exifDate, importProbe, isRawName, orientedSize, rawDevelopBitmap, rawInfo, rawPreview, type RawInfo, type RawSrc } from './raw'
import type { AssetMeta, CameraInfo, Preset, Project, Workflow } from './types'

/**
 * Catálogo local no IndexedDB do navegador. Os originais nunca são alterados:
 * ficam guardados como estão e as edições vivem só nos metadados.
 */
const store = createStore('lys-edit', 'catalogo')

const KEY_ASSETS = 'assets'
const KEY_PRESETS = 'presets'
const blobKey = (id: string) => `original:${id}`
const thumbKey = (id: string) => `miniatura:${id}`

export const SUPPORTED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif', 'image/bmp']

/** Fotos do desktop que ficam nas pastas do usuário: id → caminho no disco. */
const linked = new Map<string, string>()
const remember = (list: AssetMeta[]) => {
  linked.clear()
  for (const a of list) if (a.path) linked.set(a.id, a.path)
}

export async function loadAssets(): Promise<AssetMeta[]> {
  const list = (await get<AssetMeta[]>(KEY_ASSETS, store)) ?? []
  remember(list)
  // migração suave: garante campos novos em catálogos antigos
  return list.map((a) => ({ ...a, adjustments: { ...defaultAdjustments(), ...a.adjustments } }))
}

export async function saveAssets(assets: AssetMeta[]) {
  remember(assets)
  await set(KEY_ASSETS, assets, store)
}

export async function loadPresets(): Promise<Preset[]> {
  return (await get<Preset[]>(KEY_PRESETS, store)) ?? []
}

export async function savePresets(presets: Preset[]) {
  await set(KEY_PRESETS, presets, store)
}

export async function loadProjects(): Promise<{ projects: Project[]; workflows: Workflow[] }> {
  const [projects, workflows] = await Promise.all([get<Project[]>('projetos', store), get<Workflow[]>('workflows', store)])
  return { projects: projects ?? [], workflows: workflows ?? [] }
}

export async function saveProjects(projects: Project[]) {
  await set('projetos', projects, store)
}

export async function saveWorkflows(workflows: Workflow[]) {
  await set('workflows', workflows, store)
}

/** Original da foto: lido da pasta do usuário (desktop) ou da cópia guardada no catálogo (navegador). */
export async function getOriginal(id: string): Promise<Blob | undefined> {
  const path = linked.get(id)
  if (path) return readPhoto(path)
  return get<Blob>(blobKey(id), store)
}
/** Original para revelar: no desktop, só o caminho (o núcleo lê do disco); no navegador, o arquivo. */
export async function getRawSource(id: string): Promise<RawSrc | undefined> {
  const path = linked.get(id)
  if (path) return { path }
  return get<Blob>(blobKey(id), store)
}
export const getThumbnail = (id: string) => get<Blob>(thumbKey(id), store)

/** Imagens de fundo para a troca de fundo, guardadas no catálogo (uma vez cada). */
const bgKey = (id: string) => `fundo:${id}`

export async function saveBackground(file: Blob): Promise<string> {
  const buf = await file.arrayBuffer()
  const hash = await crypto.subtle.digest('SHA-256', buf)
  const id = [...new Uint8Array(hash).slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('')
  if (!(await get(bgKey(id), store))) await set(bgKey(id), file, store)
  return id
}

export const getBackground = (id: string) => get<Blob>(bgKey(id), store)

/** Logotipo do fotógrafo para a marca d'água (um só, substituído ao trocar). */
const LOGO_KEY = 'marca-dagua:logo'
export const saveLogo = (file: Blob) => set(LOGO_KEY, file, store)
export const getLogo = () => get<Blob>(LOGO_KEY, store)
export const removeLogo = () => del(LOGO_KEY, store)

export async function removeAssets(ids: string[]) {
  await delMany(ids.flatMap((id) => [blobKey(id), thumbKey(id)]), store)
}

export async function clearCatalog(ids: string[]) {
  await removeAssets(ids)
  await del(KEY_ASSETS, store)
}

async function sha256(file: Blob): Promise<string> {
  const buf = await file.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', buf)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function newId() {
  return crypto.randomUUID()
}

async function scaled(bitmap: ImageBitmap, maxSide: number, type: string, quality = 0.85) {
  const s = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const w = Math.max(1, Math.round(bitmap.width * s))
  const h = Math.max(1, Math.round(bitmap.height * s))
  const c = new OffscreenCanvas(w, h)
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, 0, 0, w, h)
  return { canvas: c, ctx, w, h, blob: () => c.convertToBlob({ type, quality }) }
}

export interface ImportProgress {
  total: number
  done: number
  skipped: { name: string; reason: string; path?: string }[]
  current?: string
}

/**
 * Importa arquivos: confere tipo, calcula SHA-256 (integridade e duplicatas),
 * gera miniatura, analisa nitidez e exposição e reagrupa rajadas.
 */
/** Um arquivo escolhido no navegador (copiado para o catálogo) ou um caminho no disco (desktop, sem cópia). */
export type ImportItem = File | { entry: FileEntry }

const MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif', bmp: 'image/bmp' }

// Uma importação por vez (a do usuário e a das pastas observadas não disputam o disco).
let queue: Promise<unknown> = Promise.resolve()

export function importFiles(
  items: ImportItem[],
  existing: AssetMeta[],
  onProgress: (p: ImportProgress) => void,
  ingest?: IngestSettings,
): Promise<AssetMeta[]> {
  const run = queue.then(() => importNow(items, existing, onProgress, ingest))
  queue = run.catch(() => {})
  return run
}

// Fotos processadas ao mesmo tempo: o disco e o núcleo nativo trabalham enquanto a IA analisa a anterior.
const PARALLEL = 3

async function importNow(
  items: ImportItem[],
  existing: AssetMeta[],
  onProgress: (p: ImportProgress) => void,
  ingest?: IngestSettings,
): Promise<AssetMeta[]> {
  const progress: ImportProgress = { total: items.length, done: 0, skipped: [] }
  const knownPaths = new Set(existing.flatMap((a) => [a.path, a.sourcePath]).filter(Boolean))
  const known = new Set(existing.map((a) => a.sha256))
  const results: (AssetMeta | undefined)[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      const item = items[i]
      const name = item instanceof File ? item.name : item.entry.name
      progress.current = name
      onProgress({ ...progress })
      try {
        results[i] = await importOne(item, knownPaths, known, progress, ingest)
      } catch (err) {
        progress.skipped.push({ name, reason: err instanceof Error ? err.message : String(err || 'erro ao ler'), path: item instanceof File ? undefined : item.entry.path })
      } finally {
        progress.done++
        onProgress({ ...progress })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, worker))
  const added = results.filter((a): a is AssetMeta => !!a)
  return regroup([...existing, ...added])
}

async function importOne(
  item: ImportItem,
  knownPaths: Set<string | undefined>,
  known: Set<string>,
  progress: ImportProgress,
  ingest?: IngestSettings,
): Promise<AssetMeta | undefined> {
  const source = item instanceof File ? undefined : item.entry.path
  let path = source
  let backupPath: string | undefined
  const name = item instanceof File ? item.name : item.entry.name
  if (path && knownPaths.has(path)) {
    progress.skipped.push({ name, reason: 'já está no catálogo', path: source })
    return
  }
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  const isRaw = isRawName(name)
  const type = item instanceof File ? item.type : MIME[ext] ?? ''
  if (!isRaw && !SUPPORTED_TYPES.includes(type)) {
    progress.skipped.push({ name, reason: 'formato não suportado', path: source })
    return
  }
  let file: File | undefined
  let hash: string
  let raw: CameraInfo | undefined
  let width: number
  let height: number
  let capturedAt = item instanceof File ? item.lastModified : item.entry.modified
  let bitmap: ImageBitmap
  let info: RawInfo | undefined
  let preview: Blob | undefined
  if (source && isRaw) {
    // Desktop + RAW: o núcleo nativo lê o arquivo uma vez (hash, metadados e prévia embutida);
    // o RAW inteiro nem passa pela interface.
    const probe = await importProbe(source, 1024)
    hash = probe.sha256
    info = probe.info
    preview = probe.preview
  } else {
    file = item instanceof File ? item : new File([await readPhoto(item.entry.path)], name, { lastModified: item.entry.modified, type })
    hash = await sha256(file)
  }
  if (known.has(hash)) {
    progress.skipped.push({ name, reason: 'já está no catálogo', path: source })
    return
  }
  known.add(hash)
  try {
    if (isRaw) {
      info ??= await rawInfo(file!)
      ;({ width, height } = orientedSize(info))
      capturedAt = exifDate(info.captured_at) ?? capturedAt
      raw = { make: info.make, model: info.model, lens: info.lens, iso: info.iso, exposureTime: info.exposure_time, fnumber: info.fnumber, focalLength: info.focal_length }
      bitmap = await createImageBitmap(preview ?? (await rawPreview(file!, 1024)))
      // Algumas câmeras embutem só uma prévia minúscula: aí a nitidez seria subestimada.
      if (Math.max(bitmap.width, bitmap.height) < 800) {
        bitmap.close()
        bitmap = await rawDevelopBitmap(file ?? { path: source! }, 1280)
      }
    } else {
      bitmap = await createImageBitmap(file!, { imageOrientation: 'from-image' })
      width = bitmap.width
      height = bitmap.height
    }
    const thumb = await scaled(bitmap, 480, 'image/jpeg', 0.82)
    const thumbBlob = await thumb.blob()
    const sample = await scaled(bitmap, 640, 'image/jpeg')
    // IA de rostos na máquina: piscadas, foco no rosto e contornos para o retoque.
    const faces = await detectFaces(bitmap)
    const analysis = applyFaces(analyze(sample.ctx.getImageData(0, 0, sample.w, sample.h)), faces)
    bitmap.close()
    // Ingestão: cópia conferida (SHA-256) para a pasta de trabalho e para o backup.
    // Se qualquer cópia falhar, a foto não entra no catálogo e o cartão continua intacto.
    if (source && ingest?.copyTo) {
      const sub = subfolderFor(ingest.subfolder, capturedAt, ingest.shoot)
      path = await copyVerified(source, ingest.copyTo, sub, hash)
      if (ingest.backupTo) backupPath = await copyVerified(source, ingest.backupTo, sub, hash)
    }
    const id = newId()
    if (path) {
      // Desktop: o original fica onde está; o catálogo guarda só o caminho e a miniatura.
      await set(thumbKey(id), thumbBlob, store)
    } else {
      // Verificação de integridade: relê o que foi gravado e compara o hash.
      await setMany([[blobKey(id), file!], [thumbKey(id), thumbBlob]], store)
      const stored = await get<Blob>(blobKey(id), store)
      if (!stored || (await sha256(stored)) !== hash) throw new Error('falha na verificação de integridade')
    }
    const adjustments = defaultAdjustments()
    if (path) {
      knownPaths.add(path)
      linked.set(id, path)
    }
    return {
      id,
      name,
      size: item instanceof File ? item.size : item.entry.size,
      type: type || 'image/x-raw',
      width,
      height,
      capturedAt,
      importedAt: Date.now(),
      sha256: hash,
      path,
      sourcePath: path !== source ? source : undefined,
      backupPath,
      raw,
      rating: 0,
      flag: 'none',
      analysis,
      faces,
      adjustments,
      history: [{ label: 'Importada', adjustments, at: Date.now() }],
      historyIndex: 0,
      versions: [],
    }
  } catch (err) {
    known.delete(hash)
    throw err
  }
}

/**
 * Analisa rostos de fotos importadas antes da IA existir (ou quando ela falhou).
 * Usa a miniatura guardada; não toca nos originais.
 */
export async function analyzeMissingFaces(
  assets: AssetMeta[],
  onResult: (id: string, patch: (a: AssetMeta) => AssetMeta) => void,
  onProgress: (done: number, total: number) => void,
  shouldStop: () => boolean = () => false,
): Promise<number> {
  const todo = assets.filter((a) => a.faces === undefined)
  let done = 0
  for (const a of todo) {
    if (shouldStop()) break
    onProgress(done, todo.length)
    const blob = a.raw ? await rawPreviewFor(a) : await getOriginal(a.id)
    const faces = blob ? await detectFaces(blob) : undefined
    if (faces) onResult(a.id, (cur) => ({ ...cur, faces, analysis: cur.analysis && applyFaces(cur.analysis, faces) }))
    done++
  }
  onProgress(done, todo.length)
  return done
}

/** Fotos que ainda precisam passar pela identificação de pessoas. */
export const needsPeople = (a: AssetMeta) => a.faces === undefined || a.faces.some((f) => f.sig === undefined)

/**
 * Calcula a assinatura de cada rosto para separar as fotos por pessoa. Lê a foto uma vez,
 * detecta rostos se ainda faltar e não grava nada em disco além do próprio catálogo.
 */
export async function findPeopleSignatures(
  assets: AssetMeta[],
  onResult: (id: string, patch: (a: AssetMeta) => AssetMeta) => void,
  onProgress: (done: number, total: number) => void,
  shouldStop: () => boolean = () => false,
): Promise<{ done: number; failed: boolean }> {
  const todo = assets.filter(needsPeople)
  let done = 0
  let failed = false
  for (const a of todo) {
    if (shouldStop()) break
    onProgress(done, todo.length)
    const blob = a.raw ? await rawPreviewFor(a) : await getOriginal(a.id)
    if (blob) {
      const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' }).catch(() => undefined)
      if (bitmap) {
        const faces = a.faces ?? (await detectFaces(bitmap))
        const sigs = faces && (await signFaces(bitmap, faces))
        bitmap.close()
        if (faces && sigs) {
          const signed = faces.map((f, i) => ({ ...f, sig: sigs[i] ?? '' }))
          onResult(a.id, (cur) => ({ ...cur, faces: signed, analysis: cur.faces ? cur.analysis : cur.analysis && applyFaces(cur.analysis, signed) }))
        } else if (!sigs) {
          failed = true
          break
        }
      }
    }
    done++
  }
  onProgress(done, todo.length)
  return { done, failed }
}

async function rawPreviewFor(a: AssetMeta): Promise<Blob | undefined> {
  const blob = await getRawSource(a.id)
  if (!blob) return undefined
  try {
    return await rawPreview(blob, 1280)
  } catch {
    return getThumbnail(a.id)
  }
}

/** Recalcula grupos de rajada e a melhor foto de cada grupo. */
export function regroup(assets: AssetMeta[]): AssetMeta[] {
  const { groups, best } = groupBursts(
    assets.map((a) => ({ id: a.id, capturedAt: a.capturedAt, hash: a.analysis?.hash, score: a.analysis?.score })),
  )
  const groupOf = new Map<string, string>()
  for (const [gid, ids] of groups) for (const id of ids) groupOf.set(id, gid)
  return assets.map((a) => ({ ...a, groupId: groupOf.get(a.id), bestInGroup: best.has(a.id) }))
}

/** Desktop: ids das fotos cujo arquivo não está mais no lugar (movido, renomeado, HD desconectado). */
export async function findMissing(assets: AssetMeta[]): Promise<Set<string>> {
  const withPath = assets.filter((a) => a.path)
  if (!withPath.length) return new Set()
  const { pathsExist } = await import('./desktop')
  const ok = await pathsExist(withPath.map((a) => a.path!))
  return new Set(withPath.filter((_, i) => !ok[i]).map((a) => a.id))
}

/** Junta fotos recém-importadas ao estado atual sem perder edições feitas durante a importação. */
export function mergeImported(prev: AssetMeta[], next: AssetMeta[]): AssetMeta[] {
  const ids = new Set(prev.map((a) => a.id))
  const added = next.filter((a) => !ids.has(a.id))
  return added.length ? regroup([...prev, ...added]) : prev
}

/** Perfis ICC de impressora ou laboratório para a prova de impressão (guardados no catálogo). */
export interface StoredIcc {
  id: string
  name: string
  data: ArrayBuffer
}
const ICC_KEY = 'prova:perfis-icc'
export const listIcc = async () => (await get<StoredIcc[]>(ICC_KEY, store)) ?? []
export async function addIcc(item: StoredIcc) {
  const list = (await listIcc()).filter((x) => x.id !== item.id)
  await set(ICC_KEY, [...list, item], store)
}
export async function removeIcc(id: string) {
  await set(ICC_KEY, (await listIcc()).filter((x) => x.id !== id), store)
}

/** Perfis de câmera DCP (guardados no catálogo, lidos só quando uma foto usa). */
export interface StoredDcp {
  id: string
  name: string
  camera: string
  data: ArrayBuffer
}
const DCP_KEY = 'perfis-camera-dcp'
export const listDcp = async () => (await get<StoredDcp[]>(DCP_KEY, store)) ?? []
export async function addDcp(item: StoredDcp) {
  await set(DCP_KEY, [...(await listDcp()).filter((x) => x.id !== item.id), item], store)
}
export async function removeDcp(id: string) {
  await set(DCP_KEY, (await listDcp()).filter((x) => x.id !== id), store)
}
export async function getDcp(id: string) {
  return (await listDcp()).find((x) => x.id === id)
}
