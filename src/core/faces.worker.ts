/// <reference lib="webworker" />
// Worker de IA de rostos: detector + 478 pontos faciais (MediaPipe Face Landmarker),
// rodando inteiramente na máquina, sem enviar a foto para lugar nenhum.
import { FaceLandmarker } from '@mediapipe/tasks-vision'
import { laplacianVariance, sharpnessScore, toGray } from './analysis'
import { FACE_REGIONS, type FaceInfo } from './faceTypes'

interface Urls {
  loader: string
  wasm: string
  model: string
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
const ready = new Promise<Urls>((r) => (resolveUrls = r)).then(async (u) => {
  const [loader, wasm, model] = await Promise.all([gunzip(u.loader), gunzip(u.wasm), gunzip(u.model)])
  const blobUrl = (b: Uint8Array, type: string) => URL.createObjectURL(new Blob([b as BlobPart], { type }))
  const fileset = { wasmLoaderPath: blobUrl(loader, 'text/javascript'), wasmBinaryPath: blobUrl(wasm, 'application/wasm') }
  return FaceLandmarker.createFromOptions(fileset, {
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

self.onmessage = async (e: MessageEvent<{ op: 'init'; urls: Urls } | { op: 'detect'; id: number; bitmap: ImageBitmap }>) => {
  const req = e.data
  if (req.op === 'init') return resolveUrls(req.urls)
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
