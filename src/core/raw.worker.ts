/// <reference lib="webworker" />
// Worker que roda o núcleo Rust (WebAssembly) fora da thread da interface.
import init, { raw_develop, raw_info, raw_preview_jpeg } from './wasm/lys_core.js'

type Req =
  | { id: number; op: 'info'; bytes: Uint8Array }
  | { id: number; op: 'preview'; bytes: Uint8Array; max: number }
  | { id: number; op: 'develop'; bytes: Uint8Array; max: number }

// O endereço do .wasm chega na primeira mensagem, para não embutir o binário duas vezes.
let resolveUrl: (u: string) => void
const ready = new Promise<string>((r) => (resolveUrl = r)).then((url) => init({ module_or_path: url }))

self.onmessage = async (e: MessageEvent<Req | { op: 'init'; url: string }>) => {
  const req = e.data
  if (req.op === 'init') return resolveUrl(req.url)
  try {
    await ready
    if (req.op === 'info') {
      self.postMessage({ id: req.id, ok: true, result: JSON.parse(raw_info(req.bytes)) })
    } else if (req.op === 'preview') {
      const jpeg = raw_preview_jpeg(req.bytes, req.max)
      self.postMessage({ id: req.id, ok: true, result: jpeg }, [jpeg.buffer])
    } else {
      const img = raw_develop(req.bytes, req.max)
      const data = img.take_data()
      const result = { width: img.width, height: img.height, data }
      img.free()
      self.postMessage({ id: req.id, ok: true, result }, [data.buffer])
    }
  } catch (err) {
    self.postMessage({ id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}
