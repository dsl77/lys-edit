import { inpaint, type InpaintInput } from './inpaint'

self.onmessage = (e: MessageEvent<InpaintInput & { id: number }>) => {
  const { id, ...input } = e.data
  try {
    inpaint(input)
    ;(self as unknown as Worker).postMessage({ id, rgba: input.rgba }, [input.rgba.buffer])
  } catch (err) {
    ;(self as unknown as Worker).postMessage({ id, error: String(err) })
  }
}
