import RawWorker from './raw.worker.ts?worker&inline'
import wasmUrl from './wasm/lys_core_bg.wasm?url'

/** Extensões de arquivos RAW reconhecidas na importação. */
export const RAW_EXTENSIONS = ['cr2', 'cr3', 'crw', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'raf', 'dng', 'orf', 'rw2', 'pef', 'iiq', '3fr', 'fff', 'erf', 'kdc', 'mef', 'mos', 'mrw', 'nksc', 'raw', 'rwl', 'srw', 'x3f']

export const isRawName = (name: string) => RAW_EXTENSIONS.includes(name.split('.').pop()?.toLowerCase() ?? '')

export interface RawInfo {
  make: string
  model: string
  lens?: string | null
  iso?: number | null
  exposure_time?: string | null
  fnumber?: number | null
  focal_length?: number | null
  captured_at?: string | null
  orientation: number
  width: number
  height: number
}

export interface DevelopedRaw {
  width: number
  height: number
  data: Uint16Array // RGBA half float
}

// Até 2 workers: um para a interface (editor) e outro para importação/lote.
const workers: { w: Worker; busy: number }[] = []
let seq = 0
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()

function pick() {
  if (workers.length < Math.min(2, navigator.hardwareConcurrency || 2)) {
    const w = new RawWorker()
    w.onmessage = (e) => {
      const { id, ok, result, error } = e.data
      const p = pending.get(id)
      pending.delete(id)
      const slot = workers.find((s) => s.w === w)
      if (slot) slot.busy--
      if (p) (ok ? p.resolve(result) : p.reject(new Error(error)))
    }
    w.postMessage({ op: 'init', url: new URL(wasmUrl, location.href).href })
    workers.push({ w, busy: 0 })
  }
  return workers.reduce((a, b) => (b.busy < a.busy ? b : a))
}

function call<T>(msg: Record<string, unknown>): Promise<T> {
  const id = ++seq
  const slot = pick()
  slot.busy++
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
    slot.w.postMessage({ ...msg, id })
  })
}

async function bytesOf(b: Blob) {
  return new Uint8Array(await b.arrayBuffer())
}

/** No app desktop (Tauri) o núcleo roda nativo; no navegador, em WebAssembly num worker. */
export const isDesktop = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

/** Onde está o RAW: um arquivo já lido, ou (desktop) o caminho no disco, lido direto pelo núcleo. */
export type RawSrc = Blob | { path: string }

async function bytesFor(src: RawSrc) {
  if (src instanceof Blob) return bytesOf(src)
  const { readPhoto } = await import('./desktop')
  return bytesOf(await readPhoto(src.path))
}

async function native<T>(cmd: string, src: RawSrc, max = 0, dcp?: Uint8Array): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core')
  const headers: Record<string, string> = { 'x-max-side': String(max) }
  if (!(src instanceof Blob)) {
    // O núcleo lê o arquivo do disco: o RAW não atravessa a ponte (ida e volta) à toa.
    headers['x-path'] = encodeURIComponent(src.path)
    if (dcp?.length) headers['x-dcp-len'] = String(dcp.length)
    return invoke<T>(cmd, dcp?.length ? dcp : new Uint8Array(0), { headers })
  }
  let body = await bytesOf(src)
  if (dcp?.length) {
    // O perfil vai na frente do RAW, no mesmo corpo binário.
    const all = new Uint8Array(dcp.length + body.length)
    all.set(dcp)
    all.set(body, dcp.length)
    body = all
    headers['x-dcp-len'] = String(dcp.length)
  }
  return invoke<T>(cmd, body, { headers })
}

export async function rawInfo(b: RawSrc): Promise<RawInfo> {
  if (isDesktop()) return JSON.parse(await native<string>('raw_info', b))
  return call<RawInfo>({ op: 'info', bytes: await bytesFor(b) })
}

export async function rawPreview(b: RawSrc, max: number): Promise<Blob> {
  const bytes = isDesktop() ? await native<ArrayBuffer>('raw_preview', b, max) : await call<Uint8Array<ArrayBuffer>>({ op: 'preview', bytes: await bytesFor(b), max })
  return new Blob([bytes], { type: 'image/jpeg' })
}

export async function rawDevelop(b: RawSrc, max: number, dcp?: Uint8Array): Promise<DevelopedRaw> {
  const m = Number.isFinite(max) ? max : 0
  if (isDesktop()) {
    const buf = await native<ArrayBuffer>('raw_develop', b, m, dcp)
    const head = new DataView(buf, 0, 8)
    return { width: head.getUint32(0, true), height: head.getUint32(4, true), data: new Uint16Array(buf, 8) }
  }
  return call<DevelopedRaw>({ op: 'develop', bytes: await bytesFor(b), max: m, dcp })
}

export interface DcpInfo {
  name: string
  camera: string
  has_tables: boolean
  has_tone_curve: boolean
}

/** Lê o nome e a câmera de um perfil DCP (e confere se é válido). */
export async function dcpInfo(bytes: Uint8Array): Promise<DcpInfo> {
  if (isDesktop()) {
    const { invoke } = await import('@tauri-apps/api/core')
    return JSON.parse(await invoke<string>('dcp_info', bytes))
  }
  return call<DcpInfo>({ op: 'dcp', bytes })
}

/** "2012:03:04 17:20:59" (EXIF, hora local) → milissegundos. */
export function exifDate(s?: string | null): number | undefined {
  const m = s?.match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/)
  if (!m) return undefined
  const t = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime()
  return Number.isNaN(t) ? undefined : t
}

/** Dimensões depois de aplicar a orientação EXIF (5 a 8 trocam largura e altura). */
export const orientedSize = (i: RawInfo) => (i.orientation >= 5 && i.orientation <= 8 ? { width: i.height, height: i.width } : { width: i.width, height: i.height })

/** Converte half float (bits) para um número. */
function halfToFloat(h: number): number {
  const s = h & 0x8000 ? -1 : 1
  const e = (h >> 10) & 0x1f
  const f = h & 0x3ff
  if (e === 0) return s * 2 ** -14 * (f / 1024)
  if (e === 31) return f ? NaN : s * Infinity
  return s * 2 ** (e - 15) * (1 + f / 1024)
}

/** Revela o RAW numa versão pequena em 8 bits, para miniatura e análise quando a prévia embutida é pequena demais. */
export async function rawDevelopBitmap(b: RawSrc, max: number): Promise<ImageBitmap> {
  const d = await rawDevelop(b, max)
  const lut = new Uint8ClampedArray(65536)
  for (let i = 0; i < 65536; i++) lut[i] = Math.round(Math.min(1, Math.max(0, halfToFloat(i))) * 255)
  const px = new Uint8ClampedArray(d.width * d.height * 4)
  for (let i = 0; i < px.length; i++) px[i] = (i & 3) === 3 ? 255 : lut[d.data[i]]
  return createImageBitmap(new ImageData(px, d.width, d.height))
}

export interface Probe {
  sha256: string
  info?: RawInfo
  /** Prévia embutida (só RAW), já orientada e reduzida. */
  preview?: Blob
}

/** Desktop: lê a foto uma vez no núcleo nativo e devolve hash, metadados e prévia. */
export async function importProbe(path: string, max: number): Promise<Probe> {
  const { invoke } = await import('@tauri-apps/api/core')
  const buf = await invoke<ArrayBuffer>('import_probe', { path, max })
  const n = new DataView(buf, 0, 4).getUint32(0, true)
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)))
  const rest = buf.byteLength - 4 - n
  return { sha256: head.sha256, info: head.info ?? undefined, preview: rest > 0 ? new Blob([new Uint8Array(buf, 4 + n, rest)], { type: 'image/jpeg' }) : undefined }
}
