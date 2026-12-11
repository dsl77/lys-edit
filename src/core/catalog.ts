import { createStore, del, delMany, get, set, setMany } from 'idb-keyval'
import { defaultAdjustments } from './adjustments'
import { analyze, applyFaces, groupBursts } from './analysis'
import { detectFaces } from './faces'
import { exifDate, isRawName, orientedSize, rawDevelopBitmap, rawInfo, rawPreview } from './raw'
import type { AssetMeta, CameraInfo, Preset } from './types'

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

export async function loadAssets(): Promise<AssetMeta[]> {
  const list = (await get<AssetMeta[]>(KEY_ASSETS, store)) ?? []
  // migração suave: garante campos novos em catálogos antigos
  return list.map((a) => ({ ...a, adjustments: { ...defaultAdjustments(), ...a.adjustments } }))
}

export async function saveAssets(assets: AssetMeta[]) {
  await set(KEY_ASSETS, assets, store)
}

export async function loadPresets(): Promise<Preset[]> {
  return (await get<Preset[]>(KEY_PRESETS, store)) ?? []
}

export async function savePresets(presets: Preset[]) {
  await set(KEY_PRESETS, presets, store)
}

export const getOriginal = (id: string) => get<Blob>(blobKey(id), store)
export const getThumbnail = (id: string) => get<Blob>(thumbKey(id), store)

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
  skipped: { name: string; reason: string }[]
  current?: string
}

/**
 * Importa arquivos: confere tipo, calcula SHA-256 (integridade e duplicatas),
 * gera miniatura, analisa nitidez e exposição e reagrupa rajadas.
 */
export async function importFiles(
  files: File[],
  existing: AssetMeta[],
  onProgress: (p: ImportProgress) => void,
): Promise<AssetMeta[]> {
  const progress: ImportProgress = { total: files.length, done: 0, skipped: [] }
  const known = new Set(existing.map((a) => a.sha256))
  const added: AssetMeta[] = []
  for (const file of files) {
    progress.current = file.name
    onProgress({ ...progress })
    try {
      const isRaw = isRawName(file.name)
      if (!isRaw && !SUPPORTED_TYPES.includes(file.type)) {
        progress.skipped.push({ name: file.name, reason: 'formato não suportado' })
        continue
      }
      const hash = await sha256(file)
      if (known.has(hash)) {
        progress.skipped.push({ name: file.name, reason: 'já está no catálogo' })
        continue
      }
      let raw: CameraInfo | undefined
      let width: number
      let height: number
      let capturedAt = file.lastModified
      let bitmap: ImageBitmap
      if (isRaw) {
        // RAW: metadados e prévia embutida pelo núcleo Rust (rápido, sem revelar).
        const info = await rawInfo(file)
        ;({ width, height } = orientedSize(info))
        capturedAt = exifDate(info.captured_at) ?? capturedAt
        raw = { make: info.make, model: info.model, lens: info.lens, iso: info.iso, exposureTime: info.exposure_time, fnumber: info.fnumber, focalLength: info.focal_length }
        bitmap = await createImageBitmap(await rawPreview(file, 1024))
        // Algumas câmeras embutem só uma prévia minúscula: aí a nitidez seria subestimada.
        if (Math.max(bitmap.width, bitmap.height) < 800) {
          bitmap.close()
          bitmap = await rawDevelopBitmap(file, 1280)
        }
      } else {
        bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
        width = bitmap.width
        height = bitmap.height
      }
      const thumb = await scaled(bitmap, 480, 'image/jpeg', 0.82)
      const thumbBlob = await thumb.blob()
      const sample = await scaled(bitmap, 640, 'image/jpeg')
      // IA de rostos na máquina: piscadas, foco no rosto e contornos para o retoque.
      const faces = await detectFaces(bitmap)
      const analysis = applyFaces(analyze(sample.ctx.getImageData(0, 0, sample.w, sample.h)), faces)
      const id = newId()
      // Verificação de integridade: relê o que foi gravado e compara o hash.
      await setMany([[blobKey(id), file], [thumbKey(id), thumbBlob]], store)
      const stored = await get<Blob>(blobKey(id), store)
      if (!stored || (await sha256(stored)) !== hash) throw new Error('falha na verificação de integridade')
      const adjustments = defaultAdjustments()
      added.push({
        id,
        name: file.name,
        size: file.size,
        type: file.type || 'image/x-raw',
        width,
        height,
        capturedAt,
        importedAt: Date.now(),
        sha256: hash,
        raw,
        rating: 0,
        flag: 'none',
        analysis,
        faces,
        adjustments,
        history: [{ label: 'Importada', adjustments, at: Date.now() }],
        historyIndex: 0,
        versions: [],
      })
      known.add(hash)
      bitmap.close()
    } catch (err) {
      progress.skipped.push({ name: file.name, reason: err instanceof Error ? err.message : 'erro ao ler' })
    } finally {
      progress.done++
      onProgress({ ...progress })
    }
  }
  return regroup([...existing, ...added])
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

async function rawPreviewFor(a: AssetMeta): Promise<Blob | undefined> {
  const blob = await getOriginal(a.id)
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
