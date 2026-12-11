import { autoAdjust, faceLuma } from './auto'
import { getThumbnail } from './catalog'
import { mainFaces } from './faces'
import { applyStyle, harmonize, learnStyle, type ApplyOptions, type LearnSample, type StyleProfile } from './style'
import type { Adjustments, AssetMeta } from './types'

/**
 * Leitura leve: a miniatura que o catálogo já guarda (480 px), reduzida para 256 px em memória.
 * Não abre o original, não revela RAW e não grava nada em disco.
 */
const SAMPLE = 256
let canvas: OffscreenCanvas | undefined

async function samplePixels(id: string) {
  const blob = await getThumbnail(id)
  if (!blob) return undefined
  const bmp = await createImageBitmap(blob)
  const s = Math.min(1, SAMPLE / Math.max(bmp.width, bmp.height))
  const w = Math.max(1, Math.round(bmp.width * s))
  const h = Math.max(1, Math.round(bmp.height * s))
  canvas ??= new OffscreenCanvas(w, h)
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bmp, 0, 0, w, h)
  bmp.close()
  const img = ctx.getImageData(0, 0, w, h)
  return { data: img.data, width: w, height: h }
}

/** O que o ajuste automático faria nesta foto (pela pele, quando há rosto). */
export async function autoFor(a: AssetMeta): Promise<Partial<Adjustments> | undefined> {
  const px = await samplePixels(a.id)
  if (!px) return undefined
  const faces = mainFaces(a.faces)
  const main = faces.reduce<(typeof faces)[number] | undefined>((m, f) => (!m || f.box[2] * f.box[3] > m.box[2] * m.box[3] ? f : m), undefined)
  return autoAdjust(px, main ? faceLuma(px, main.box, false) : undefined)
}

/** Devolve o controle ao navegador entre fotos: a interface continua fluida durante o lote. */
const breathe = () => new Promise<void>((r) => setTimeout(r, 0))

export interface Control {
  cancelled: boolean
}

export async function learnFromAssets(name: string, edited: AssetMeta[], onProgress: (done: number, total: number) => void, ctl: Control): Promise<StyleProfile | undefined> {
  const samples: LearnSample[] = []
  for (let i = 0; i < edited.length; i++) {
    if (ctl.cancelled) return undefined
    const a = edited[i]
    const auto = await autoFor(a).catch(() => undefined)
    if (auto) samples.push({ user: a.adjustments, auto, hasFaces: mainFaces(a.faces).length > 0 })
    onProgress(i + 1, edited.length)
    await breathe()
  }
  return samples.length ? learnStyle(name, samples) : undefined
}

export interface AutoEditResult {
  id: string
  adjustments: Adjustments
}

/**
 * Edição automática em lote: mede cada foto, harmoniza as sequências e aplica o estilo.
 * Entrega os resultados em blocos (`onChunk`), para o catálogo salvar aos poucos.
 */
export async function autoEditBatch(
  targets: AssetMeta[],
  style: StyleProfile | undefined,
  opt: Omit<ApplyOptions, 'hasFaces'> & { consistent: boolean },
  onProgress: (done: number, total: number) => void,
  onChunk: (results: AutoEditResult[]) => void,
  ctl: Control,
): Promise<number> {
  // 1) Medição (a parte que custa): uma miniatura por vez.
  const measured: { a: AssetMeta; auto: Partial<Adjustments> }[] = []
  for (let i = 0; i < targets.length; i++) {
    if (ctl.cancelled) break
    const auto = await autoFor(targets[i]).catch(() => undefined)
    if (auto) measured.push({ a: targets[i], auto })
    onProgress(i + 1, targets.length)
    await breathe()
  }
  if (ctl.cancelled) return 0
  // 2) Consistência entre fotos da mesma sequência.
  const autos = opt.consistent ? harmonize(measured.map((m) => ({ id: m.a.id, groupId: m.a.groupId, auto: m.auto }))) : new Map(measured.map((m) => [m.a.id, m.auto]))
  // 3) Aplicação, em blocos.
  let chunk: AutoEditResult[] = []
  for (const { a } of measured) {
    const adjustments = applyStyle(a.adjustments, autos.get(a.id)!, style, { ...opt, hasFaces: mainFaces(a.faces).length > 0 })
    chunk.push({ id: a.id, adjustments })
    if (chunk.length >= 50) {
      onChunk(chunk)
      chunk = []
    }
  }
  if (chunk.length) onChunk(chunk)
  return measured.length
}
