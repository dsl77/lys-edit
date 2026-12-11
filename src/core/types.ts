import type { FaceInfo } from './faceTypes'

export type Flag = 'none' | 'pick' | 'reject'

/** Oito faixas de cor do HSL, na ordem dos controles. */
export const HSL_BANDS = ['Vermelho', 'Laranja', 'Amarelo', 'Verde', 'Ciano', 'Azul', 'Roxo', 'Magenta'] as const

export interface Adjustments {
  // Balanço de branco
  temperature: number // -100..100
  tint: number // -100..100
  // Tom
  exposure: number // -5..5 EV
  contrast: number // -100..100
  highlights: number // -100..100
  shadows: number // -100..100
  whites: number // -100..100
  blacks: number // -100..100
  // Presença
  vibrance: number // -100..100
  saturation: number // -100..100
  sharpen: number // 0..100
  // HSL por faixa, -100..100
  hslHue: number[]
  hslSat: number[]
  hslLum: number[]
  // Separação de tons
  splitShadowHue: number // 0..360
  splitShadowSat: number // 0..100
  splitHighlightHue: number
  splitHighlightSat: number
  splitBalance: number // -100..100
  // Retrato (as máscaras de olhos e dentes vêm da IA de rostos)
  skinSmooth: number // 0..100
  eyes: number // 0..100, realce dos olhos
  teeth: number // 0..100, clareamento dos dentes
  undereye: number // 0..100, olheiras
  blemish: number // 0..100, imperfeições
  // Efeitos
  vignette: number // -100..100
  bgBlur: number // 0..100, desfoque de fundo (recorte de pessoa)
}

export interface Analysis {
  sharpness: number // 0..100
  exposure: number // brilho médio 0..100
  clippedHigh: number // fração 0..1
  clippedLow: number // fração 0..1
  hash: string // dHash de 64 bits em hexadecimal
  score: number // nota geral 0..100
  issues: Issue[]
}

export type Issue = 'Desfocada' | 'Superexposta' | 'Subexposta' | 'Olhos fechados' | 'Rosto desfocado'

export interface HistoryEntry {
  label: string
  adjustments: Adjustments
  at: number
}

export interface Version {
  id: string
  name: string
  adjustments: Adjustments
  createdAt: number
}

export interface CameraInfo {
  make: string
  model: string
  lens?: string | null
  iso?: number | null
  exposureTime?: string | null
  fnumber?: number | null
  focalLength?: number | null
}

export interface AssetMeta {
  id: string
  name: string
  size: number
  type: string
  width: number
  height: number
  capturedAt: number
  importedAt: number
  sha256: string
  /** Desktop: caminho do original na pasta do usuário (o catálogo não guarda cópia). */
  path?: string
  /** Desktop: de onde a foto veio quando foi copiada na importação (cartão, pasta observada). */
  sourcePath?: string
  /** Desktop: cópia de segurança conferida. */
  backupPath?: string
  /** Presente quando o original é um arquivo RAW (revelado pelo núcleo Rust). */
  raw?: CameraInfo
  rating: number // 0..5
  flag: Flag
  groupId?: string
  bestInGroup?: boolean
  analysis?: Analysis
  /** Rostos detectados pela IA; `undefined` = ainda não analisada, [] = nenhum rosto. */
  faces?: FaceInfo[]
  adjustments: Adjustments
  history: HistoryEntry[]
  historyIndex: number
  versions: Version[]
}

export interface Preset {
  id: string
  name: string
  adjustments: Partial<Adjustments>
}
