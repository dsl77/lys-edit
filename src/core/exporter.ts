import { zipSync } from 'fflate'
import { Renderer } from './renderer'
import { loadIntoRenderer } from './source'
import type { AssetMeta } from './types'

export type ExportFormat = 'image/jpeg' | 'image/png' | 'image/webp'

export interface ExportSettings {
  format: ExportFormat
  quality: number // 1..100
  longEdge: number // 0 = tamanho original
  nameTemplate: string // tokens: {nome} {seq} {data} {estrelas}
  /** Como renomear: nome original, texto + número original, texto + sequência, data + nome, ou o modelo acima. */
  renameMode?: RenameMode
  /** Texto personalizado usado nos modos com texto (ex.: DS). */
  customText?: string
  /** Primeiro número da sequência. */
  startNumber?: number
  /** Extensão em minúsculas (.jpg) ou maiúsculas (.JPG). */
  extCase?: 'min' | 'mai'
  watermark: string // vazio = sem marca d'água
  watermarkOpacity: number // 0..100
  /** Perfil de cor do arquivo: sRGB (padrão, web e laboratórios) ou Display P3 (gamut maior). */
  colorSpace?: 'srgb' | 'display-p3'
  /** Posição da marca d'água: canto inferior direito, centro ou repetida em diagonal. */
  watermarkMode?: WatermarkMode
  /** Tamanho relativo (50..200, 100 = padrão). */
  watermarkSize?: number
  /** Logotipo do fotógrafo (PNG com transparência), desenhado antes do texto. */
  watermarkLogo?: ImageBitmap
}

export type RenameMode = 'original' | 'texto-original' | 'texto-seq' | 'data-nome' | 'modelo'

export const RENAME_MODES: { id: RenameMode; label: string }[] = [
  { id: 'texto-original', label: 'Texto personalizado - Número do arquivo original' },
  { id: 'texto-seq', label: 'Texto personalizado - Sequência' },
  { id: 'original', label: 'Nome do arquivo original' },
  { id: 'data-nome', label: 'Data - Nome do arquivo original' },
  { id: 'modelo', label: 'Modelo livre (com {nome}, {seq}, {data}, {estrelas})' },
]

export type WatermarkMode = 'canto' | 'centro' | 'mosaico'

export const DEFAULT_EXPORT: ExportSettings = {
  format: 'image/jpeg',
  quality: 90,
  longEdge: 0,
  nameTemplate: '{nome}',
  renameMode: 'original',
  extCase: 'min',
  startNumber: 1,
  watermark: '',
  watermarkOpacity: 40,
}

const EXT: Record<ExportFormat, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }

/** Número no fim do nome original (IMG_7007 → 7007); vazio se não houver. */
export const originalNumber = (name: string) => name.replace(/\.[^.]+$/, '').match(/(\d+)\D*$/)?.[1] ?? ''

/** Monta o nome de saída conforme o modo de renomear; garante nome único e seguro. */
export function buildFileName(
  template: string,
  asset: Pick<AssetMeta, 'name' | 'capturedAt' | 'rating'>,
  seq: number,
  format: ExportFormat,
  used: Set<string>,
  opts: Pick<ExportSettings, 'renameMode' | 'customText' | 'startNumber' | 'extCase'> = {},
): string {
  const base = asset.name.replace(/\.[^.]+$/, '')
  const d = new Date(asset.capturedAt)
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const n = (opts.startNumber ?? 1) + seq - 1
  const num = String(Math.max(0, n)).padStart(4, '0')
  const text = (opts.customText ?? '').trim()
  const joined = (a: string, b: string) => (a && b ? `${a}-${b}` : a || b)
  const mode = opts.renameMode ?? 'modelo'
  let name =
    mode === 'original'
      ? base
      : mode === 'texto-original'
        ? joined(text, originalNumber(asset.name) || num)
        : mode === 'texto-seq'
          ? joined(text, num)
          : mode === 'data-nome'
            ? joined(date, base)
            : (template || '{nome}').replaceAll('{nome}', base).replaceAll('{seq}', num).replaceAll('{data}', date).replaceAll('{estrelas}', String(asset.rating))
  name = name.replace(/[\\/:*?"<>|]+/g, '_').trim()
  if (!name) name = base
  const ext = opts.extCase === 'mai' ? EXT[format].toUpperCase() : EXT[format]
  let candidate = `${name}.${ext}`
  let k = 2
  while (used.has(candidate.toLowerCase())) candidate = `${name}-${k++}.${ext}`
  used.add(candidate.toLowerCase())
  return candidate
}

/** Estimativa de tempo restante pela média dos itens concluídos. */
export function estimateRemaining(durations: number[], remaining: number): number {
  if (!durations.length) return 0
  const recent = durations.slice(-20)
  return (recent.reduce((a, b) => a + b, 0) / recent.length) * remaining
}

export interface JobState {
  total: number
  done: number
  failed: { name: string; reason: string }[]
  etaMs: number
  status: 'rodando' | 'pausado' | 'cancelado' | 'concluído'
  lastPreview?: string
}

export class ExportJob {
  private paused = false
  private cancelled = false
  private resumeWaiters: (() => void)[] = []

  pause() {
    this.paused = true
  }
  resume() {
    this.paused = false
    this.resumeWaiters.splice(0).forEach((r) => r())
  }
  cancel() {
    this.cancelled = true
    this.resume()
  }

  async run(assets: AssetMeta[], settings: ExportSettings, sink: ExportSink, onUpdate: (s: JobState) => void): Promise<{ files: number }> {
    const state: JobState = { total: assets.length, done: 0, failed: [], etaMs: 0, status: 'rodando' }
    let files = 0
    const used = new Set<string>()
    const durations: number[] = []
    const canvas = new OffscreenCanvas(1, 1)
    const p3 = settings.colorSpace === 'display-p3'
    const renderer = new Renderer(canvas, { p3 })
    onUpdate({ ...state })
    try {
      for (let i = 0; i < assets.length; i++) {
        if (this.paused) {
          onUpdate({ ...state, status: 'pausado' })
          await new Promise<void>((r) => this.resumeWaiters.push(r))
        }
        if (this.cancelled) {
          state.status = 'cancelado'
          break
        }
        const asset = assets[i]
        const t0 = performance.now()
        try {
          // Com corte, a original precisa ser maior para a foto final chegar ao lado pedido.
          const cropK = Math.max(0.05, Math.max(asset.adjustments.cropW ?? 1, asset.adjustments.cropH ?? 1))
          await loadIntoRenderer(renderer, asset, settings.longEdge > 0 ? Math.ceil(settings.longEdge / cropK) : Infinity)
          renderer.render(asset.adjustments)
          const target = settings.longEdge > 0 ? Math.min(1, settings.longEdge / Math.max(renderer.outW, renderer.outH)) : 1
          const final = new OffscreenCanvas(Math.round(renderer.outW * target), Math.round(renderer.outH * target))
          const ctx = final.getContext('2d', { colorSpace: renderer.p3 ? 'display-p3' : 'srgb' })!
          ctx.imageSmoothingQuality = 'high'
          ctx.drawImage(canvas, 0, 0, final.width, final.height)
          if (settings.watermark.trim() || settings.watermarkLogo) drawWatermark(ctx, final.width, final.height, settings)
          const result = await final.convertToBlob({ type: settings.format, quality: settings.quality / 100 })
          await sink.write(buildFileName(settings.nameTemplate, asset, i + 1, settings.format, used, settings), result, asset)
          files++
          if (i % 5 === 0 || i === assets.length - 1) {
            const prev = await scaledPreview(final)
            if (state.lastPreview) URL.revokeObjectURL(state.lastPreview)
            state.lastPreview = URL.createObjectURL(prev)
          }
        } catch (err) {
          state.failed.push({ name: asset.name, reason: err instanceof Error ? err.message : String(err) })
        }
        durations.push(performance.now() - t0)
        state.done = i + 1
        state.etaMs = estimateRemaining(durations, assets.length - state.done)
        onUpdate({ ...state })
      }
      await sink.close()
    } finally {
      renderer.dispose()
    }
    if (state.status !== 'cancelado') state.status = 'concluído'
    onUpdate({ ...state })
    return { files }
  }
}

/** Destino da exportação: uma pasta do computador ou arquivos ZIP baixados em partes. */
export interface ExportSink {
  label: string
  /** Desktop: pasta de destino no disco (para o botão "Abrir pasta de destino"). */
  dir?: string
  write(name: string, data: Blob, asset?: AssetMeta): Promise<void>
  close(): Promise<void>
}

interface DirHandle {
  name: string
  getFileHandle(name: string, o: { create: boolean }): Promise<{ createWritable(): Promise<{ write(d: Blob): Promise<void>; close(): Promise<void> }> }>
}

export const canWriteToFolder = () => typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function'

export async function folderSink(): Promise<ExportSink> {
  const pick = (window as unknown as { showDirectoryPicker: (o: object) => Promise<DirHandle> }).showDirectoryPicker
  const dir = await pick({ mode: 'readwrite' })
  return {
    label: `pasta "${dir.name}"`,
    async write(name, data) {
      const fh = await dir.getFileHandle(name, { create: true })
      const w = await fh.createWritable()
      await w.write(data)
      await w.close()
    },
    async close() {},
  }
}

/** Agrupa em ZIPs de até `perPart` arquivos para não estourar a memória em lotes grandes. */
export function zipSink(baseName: string, download: (blob: Blob, name: string) => void, perPart = 100): ExportSink {
  let entries: Record<string, [Uint8Array, { level: 0 }]> = {}
  let count = 0
  let part = 1
  const flush = () => {
    if (!count) return
    // Imagens já são comprimidas: o ZIP só agrupa (nível 0) para ser rápido.
    const zip = zipSync(entries as never)
    download(new Blob([zip as BlobPart], { type: 'application/zip' }), `${baseName}-parte${part}.zip`)
    part++
    entries = {}
    count = 0
  }
  return {
    label: 'arquivo ZIP',
    async write(name, data) {
      entries[name] = [new Uint8Array(await data.arrayBuffer()), { level: 0 }]
      count++
      if (count >= perPart) flush()
    },
    async close() {
      flush()
    },
  }
}

/**
 * Marca d'água gravada na foto: texto e/ou logotipo, no canto, no centro ou repetida em
 * diagonal (mosaico, a mais difícil de recortar). Sombra suave para aparecer em fundo claro.
 */
export function drawWatermark(ctx: OffscreenCanvasRenderingContext2D, w: number, h: number, s: Pick<ExportSettings, 'watermark' | 'watermarkOpacity' | 'watermarkMode' | 'watermarkSize' | 'watermarkLogo'>) {
  const mode = s.watermarkMode ?? 'canto'
  const k = (s.watermarkSize ?? 100) / 100
  const base = Math.min(w, h) * (mode === 'canto' ? 0.035 : mode === 'centro' ? 0.07 : 0.045) * k
  const size = Math.max(12, Math.round(base))
  const text = s.watermark.trim()
  const logo = s.watermarkLogo
  const logoH = logo ? size * 2.2 : 0
  const logoW = logo ? (logo.width / logo.height) * logoH : 0
  ctx.save()
  ctx.globalAlpha = Math.max(0.05, Math.min(1, s.watermarkOpacity / 100))
  ctx.font = `600 ${size}px Inter, system-ui, sans-serif`
  ctx.fillStyle = '#fff'
  ctx.shadowColor = 'rgba(0,0,0,0.55)'
  ctx.shadowBlur = size * 0.3
  const textW = text ? ctx.measureText(text).width : 0
  const gap = logo && text ? size * 0.6 : 0
  const blockW = logoW + gap + textW
  const blockH = Math.max(logoH, text ? size : 0)
  // Desenha o bloco (logo + texto) com o canto superior esquerdo em (x, y).
  const stamp = (x: number, y: number) => {
    if (logo) ctx.drawImage(logo, x, y + (blockH - logoH) / 2, logoW, logoH)
    if (text) {
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillText(text, x + logoW + gap, y + blockH / 2)
    }
  }
  if (mode === 'canto') stamp(w - size - blockW, h - size - blockH)
  else if (mode === 'centro') stamp((w - blockW) / 2, (h - blockH) / 2)
  else {
    ctx.translate(w / 2, h / 2)
    ctx.rotate(-Math.PI / 6)
    const stepX = blockW + size * 4
    const stepY = blockH + size * 4
    const R = Math.hypot(w, h) / 2 + stepX
    let row = 0
    for (let y = -R; y < R; y += stepY, row++) {
      for (let x = -R + (row % 2) * (stepX / 2); x < R; x += stepX) stamp(x, y)
    }
  }
  ctx.restore()
}

async function scaledPreview(src: OffscreenCanvas) {
  const s = Math.min(1, 480 / Math.max(src.width, src.height))
  const c = new OffscreenCanvas(Math.round(src.width * s), Math.round(src.height * s))
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height)
  return c.convertToBlob({ type: 'image/jpeg', quality: 0.8 })
}

export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min ${s % 60} s`
  return `${Math.floor(m / 60)} h ${m % 60} min`
}
