import FacesWorker from './faces.worker.ts?worker&inline'
import loaderUrl from './ia/vision_wasm_internal.js.gz?url'
import wasmUrl from './ia/vision_wasm_internal.wasm.gz?url'
import modelUrl from './ia/face_landmarker.task.gz?url'
import segUrl from './ia/selfie_segmenter.tflite.gz?url'
import faceIdUrl from './ia/faceid.wasm.gz?url'
import faceModelUrl from './ia/sface-norva.bin.gz?url'
import type { FaceInfo } from './faceTypes'

export type { FaceInfo } from './faceTypes'

let worker: Worker | undefined
let seq = 0
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()
let disabled = false
let failures = 0

// A IA ocupa ~60 MB de memória: o worker é desligado depois de 45 s sem uso e religa sozinho.
let idle: ReturnType<typeof setTimeout> | undefined
function sleepLater() {
  clearTimeout(idle)
  idle = setTimeout(() => {
    if (pending.size) return sleepLater()
    worker?.terminate()
    worker = undefined
  }, 45000)
}

function get(): Worker {
  sleepLater()
  if (worker) return worker
  worker = new FacesWorker()
  worker.onmessage = (e) => {
    const { id, ok, result, error } = e.data
    const p = pending.get(id)
    pending.delete(id)
    if (p) (ok ? p.resolve(result) : p.reject(new Error(error)))
  }
  const abs = (u: string) => new URL(u, location.href).href
  worker.postMessage({ op: 'init', urls: { loader: abs(loaderUrl), wasm: abs(wasmUrl), model: abs(modelUrl), segmenter: abs(segUrl), faceid: abs(faceIdUrl), faceModel: abs(faceModelUrl) } })
  return worker
}

/** Lado maior da imagem usada na detecção: rostos pequenos em fotos de grupo ainda aparecem. */
export const DETECT_SIDE = 1280

/**
 * Detecta rostos, pontos faciais, piscadas e sorriso. Roda na máquina, em segundo plano.
 * Se a IA não carregar neste aparelho, devolve `undefined` e o resto do app segue normal.
 */
export async function detectFaces(source: ImageBitmap | Blob): Promise<FaceInfo[] | undefined> {
  if (disabled) return undefined
  try {
    const probe = source instanceof Blob ? await createImageBitmap(source, { imageOrientation: 'from-image' }) : source
    const s = Math.min(1, DETECT_SIDE / Math.max(probe.width, probe.height))
    const bitmap = await createImageBitmap(probe, { resizeWidth: Math.max(1, Math.round(probe.width * s)), resizeHeight: Math.max(1, Math.round(probe.height * s)), resizeQuality: 'high' })
    if (probe !== source) probe.close()
    const id = ++seq
    const faces = await new Promise<FaceInfo[]>((resolve, reject) => {
      pending.set(id, { resolve, reject })
      get().postMessage({ op: 'detect', id, bitmap }, [bitmap])
    })
    failures = 0
    return faces
  } catch (err) {
    console.warn('[NORVA] falha na IA de rostos:', err)
    // Três falhas seguidas: a IA não roda neste aparelho; o app segue sem ela.
    if (++failures >= 3) disabled = true
    return undefined
  }
}

/**
 * Assinatura de identificação de cada rosto já detectado (para separar as fotos por pessoa).
 * Usa os contornos guardados para alinhar o rosto; devolve '' para rostos pequenos demais e
 * `undefined` se a IA não rodar neste aparelho.
 */
export async function signFaces(source: ImageBitmap | Blob, faces: Pick<FaceInfo, 'poly'>[]): Promise<string[] | undefined> {
  if (!faces.length) return []
  try {
    const probe = source instanceof Blob ? await createImageBitmap(source, { imageOrientation: 'from-image' }) : source
    const s = Math.min(1, DETECT_SIDE / Math.max(probe.width, probe.height))
    const bitmap = await createImageBitmap(probe, { resizeWidth: Math.max(1, Math.round(probe.width * s)), resizeHeight: Math.max(1, Math.round(probe.height * s)), resizeQuality: 'high' })
    if (probe !== source) probe.close()
    const id = ++seq
    const poly = faces.map((f) => ({ poly: f.poly }))
    return await new Promise<string[]>((resolve, reject) => {
      pending.set(id, { resolve, reject })
      get().postMessage({ op: 'sign', id, bitmap, faces: poly }, [bitmap])
    })
  } catch (err) {
    console.warn('[NORVA] identificação de pessoas indisponível:', err)
    return undefined
  }
}

/** Rostos que contam para a seleção: ignora rostos minúsculos no fundo. */
export function mainFaces(faces: FaceInfo[] | undefined, minWidth = 0.05): FaceInfo[] {
  if (!faces?.length) return []
  const big = faces.filter((f) => f.box[2] >= minWidth)
  return big.length ? big : []
}

/** Máscara de pessoa (1 = pessoa, 0 = fundo), em 8 bits, na resolução da imagem enviada. */
export interface PersonMask {
  width: number
  height: number
  data: Uint8Array
}

const personCache = new Map<string, PersonMask>()

/**
 * Recorta a pessoa do fundo. Roda sobre a miniatura (o modelo trabalha em 256 px), então é
 * rápido e não lê o original. Guarda as últimas 6 máscaras na memória.
 */
export async function personMask(key: string, source: Blob): Promise<PersonMask | undefined> {
  const hit = personCache.get(key)
  if (hit) return hit
  try {
    const bitmap = await createImageBitmap(source, { imageOrientation: 'from-image' })
    const id = ++seq
    const mask = await new Promise<PersonMask>((resolve, reject) => {
      pending.set(id, { resolve, reject })
      get().postMessage({ op: 'segment', id, bitmap }, [bitmap])
    })
    personCache.set(key, mask)
    while (personCache.size > 6) personCache.delete(personCache.keys().next().value as string)
    return mask
  } catch (err) {
    console.warn('[NORVA] recorte de pessoa indisponível:', err)
    return undefined
  }
}
