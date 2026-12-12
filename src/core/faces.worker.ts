/// <reference lib="webworker" />
// Worker de IA de rostos: detector + 478 pontos faciais (MediaPipe Face Landmarker),
// rodando inteiramente na máquina, sem enviar a foto para lugar nenhum.
import { FaceLandmarker, ImageSegmenter } from '@mediapipe/tasks-vision'
import { laplacianVariance, sharpnessScore, toGray } from './analysis'
import { FACE_REGIONS, type FaceInfo } from './faceTypes'
import { alignTransform, encodeSig, FACE_SIDE } from './faceAlign'

interface Urls {
  loader: string
  wasm: string
  model: string
  segmenter: string
  faceid: string
  faceModel: string
}

/** Os arquivos vêm comprimidos em gzip para não pesar no app; descomprime aqui. */
async function gunzip(url: string): Promise<Uint8Array> {
  const buf = new Uint8Array(await (await fetch(url)).arrayBuffer())
  // Alguns servidores já descomprimem no caminho: só descomprime se ainda for gzip.
  if (buf[0] !== 0x1f || buf[1] !== 0x8b) return buf
  const stream = new Blob([buf as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

// O carregador do MediaPipe é um script clássico: em worker de módulo ele usa self.import.
;(self as unknown as { import: (u: string) => Promise<void> }).import = async (u: string) => {
  const code = await (await fetch(u)).text()
  ;(0, eval)(code)
}

let resolveUrls: (u: Urls) => void
const urls = new Promise<Urls>((r) => (resolveUrls = r))
const blobUrl = (b: Uint8Array, type: string) => URL.createObjectURL(new Blob([b as BlobPart], { type }))
const fileset = urls.then(async (u) => {
  const [loader, wasm] = await Promise.all([gunzip(u.loader), gunzip(u.wasm)])
  return { wasmLoaderPath: blobUrl(loader, 'text/javascript'), wasmBinaryPath: blobUrl(wasm, 'application/wasm') }
})
// Recorte de pessoa (modelo de 250 KB): só carrega na primeira vez que alguém usar o desfoque de fundo.
let segmenter: Promise<ImageSegmenter> | undefined
const getSegmenter = () =>
  (segmenter ??= Promise.all([fileset, urls.then((u) => gunzip(u.segmenter))]).then(([fs, model]) =>
    ImageSegmenter.createFromOptions(fs, {
      baseOptions: { modelAssetBuffer: model, delegate: 'CPU' },
      runningMode: 'IMAGE',
      outputConfidenceMasks: true,
      outputCategoryMask: false,
    }),
  ))
// Identificação de pessoas (rede de 6 MB em WebAssembly): só carrega quando alguém pede
// para encontrar pessoas. A memória volta ao sistema quando o worker dorme.
interface FaceId {
  memory: WebAssembly.Memory
  nfid_alloc(n: number): number
  nfid_free(p: number, n: number): void
  nfid_load(p: number, n: number): number
  nfid_embed(p: number): number
}
let faceId: Promise<{ ex: FaceId; input: number }> | undefined
const getFaceId = () =>
  (faceId ??= urls.then(async (u) => {
    const [code, model] = await Promise.all([gunzip(u.faceid), gunzip(u.faceModel)])
    const { instance } = await WebAssembly.instantiate(code as BufferSource, {})
    const ex = instance.exports as unknown as FaceId
    const p = ex.nfid_alloc(model.length)
    new Uint8Array(ex.memory.buffer, p, model.length).set(model)
    const ok = ex.nfid_load(p, model.length)
    ex.nfid_free(p, model.length)
    if (!ok) throw new Error('modelo de identificação inválido')
    return { ex, input: ex.nfid_alloc(FACE_SIDE * FACE_SIDE * 4) }
  }))

/** Assinatura de cada rosto ('' quando o rosto é pequeno demais para identificar). */
async function signatures(bmp: ImageBitmap, faces: Pick<FaceInfo, 'poly'>[]): Promise<string[]> {
  const { ex, input } = await getFaceId()
  const c = new OffscreenCanvas(FACE_SIDE, FACE_SIDE)
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  return faces.map((f) => {
    const t = alignTransform(f.poly, bmp.width, bmp.height)
    if (!t) return ''
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, FACE_SIDE, FACE_SIDE)
    ctx.setTransform(t[0], t[1], t[2], t[3], t[4], t[5])
    ctx.drawImage(bmp, 0, 0)
    const px = ctx.getImageData(0, 0, FACE_SIDE, FACE_SIDE).data
    new Uint8Array(ex.memory.buffer, input, px.length).set(px)
    const out = ex.nfid_embed(input)
    return out ? encodeSig(new Float32Array(ex.memory.buffer, out, 128)) : ''
  })
}

const ready = Promise.all([fileset, urls.then((u) => gunzip(u.model))]).then(async ([fs, model]) => {
  return FaceLandmarker.createFromOptions(fs, {
    baseOptions: { modelAssetBuffer: model, delegate: 'CPU' },
    runningMode: 'IMAGE',
    numFaces: 8,
    minFaceDetectionConfidence: 0.5,
    minFacePresenceConfidence: 0.5,
    outputFaceBlendshapes: true,
  })
})

const r4 = (v: number) => Math.round(v * 10000) / 10000

function faceSharpness(bmp: ImageBitmap, box: [number, number, number, number]): number {
  const [x, y, w, h] = box
  const sx = Math.max(0, Math.floor(x * bmp.width))
  const sy = Math.max(0, Math.floor(y * bmp.height))
  const sw = Math.min(bmp.width - sx, Math.ceil(w * bmp.width))
  const sh = Math.min(bmp.height - sy, Math.ceil(h * bmp.height))
  if (sw < 8 || sh < 8) return 0
  // Normaliza o rosto para ~160 px, para que rostos grandes e pequenos sejam comparáveis.
  const s = Math.min(1, 160 / Math.max(sw, sh))
  const cw = Math.max(8, Math.round(sw * s))
  const ch = Math.max(8, Math.round(sh * s))
  const c = new OffscreenCanvas(cw, ch)
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, cw, ch)
  const img = ctx.getImageData(0, 0, cw, ch)
  return sharpnessScore(laplacianVariance(toGray(img), cw, ch))
}

type Req =
  | { op: 'init'; urls: Urls }
  | { op: 'detect' | 'segment'; id: number; bitmap: ImageBitmap }
  | { op: 'sign'; id: number; bitmap: ImageBitmap; faces: Pick<FaceInfo, 'poly'>[] }

self.onmessage = async (e: MessageEvent<Req>) => {
  const req = e.data
  if (req.op === 'init') return resolveUrls(req.urls)
  if (req.op === 'sign') {
    try {
      const result = await signatures(req.bitmap, req.faces)
      req.bitmap.close()
      self.postMessage({ id: req.id, ok: true, result })
    } catch (err) {
      req.bitmap.close()
      self.postMessage({ id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) })
    }
    return
  }
  if (req.op === 'segment') {
    try {
      const seg = await getSegmenter()
      const res = seg.segment(req.bitmap)
      const m = res.confidenceMasks?.[0]
      if (!m) throw new Error('sem máscara')
      const f = m.getAsFloat32Array()
      const data = new Uint8Array(f.length)
      for (let i = 0; i < f.length; i++) data[i] = Math.round(Math.max(0, Math.min(1, f[i])) * 255)
      const result = { width: m.width, height: m.height, data }
      res.close()
      req.bitmap.close()
      self.postMessage({ id: req.id, ok: true, result }, [data.buffer])
    } catch (err) {
      self.postMessage({ id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) })
    }
    return
  }
  try {
    const lm = await ready
    const res = lm.detect(req.bitmap)
    const faces: FaceInfo[] = res.faceLandmarks.map((pts, i) => {
      let x0 = 1, y0 = 1, x1 = 0, y1 = 0
      for (const p of pts) {
        x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y)
        x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y)
      }
      const box: [number, number, number, number] = [r4(Math.max(0, x0)), r4(Math.max(0, y0)), r4(Math.min(1, x1) - Math.max(0, x0)), r4(Math.min(1, y1) - Math.max(0, y0))]
      const shapes = new Map((res.faceBlendshapes[i]?.categories ?? []).map((c) => [c.categoryName, c.score]))
      const poly = Object.fromEntries(
        Object.entries(FACE_REGIONS).map(([k, idx]) => [k, idx.flatMap((n) => [r4(pts[n].x), r4(pts[n].y)])]),
      ) as FaceInfo['poly']
      return {
        box,
        blink: [r4(shapes.get('eyeBlinkLeft') ?? 0), r4(shapes.get('eyeBlinkRight') ?? 0)],
        smile: r4(((shapes.get('mouthSmileLeft') ?? 0) + (shapes.get('mouthSmileRight') ?? 0)) / 2),
        sharpness: faceSharpness(req.bitmap, box),
        poly,
      }
    })
    req.bitmap.close()
    self.postMessage({ id: req.id, ok: true, result: faces })
  } catch (err) {
    self.postMessage({ id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}
