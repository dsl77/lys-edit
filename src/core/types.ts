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
  /** Troca de fundo pelo recorte de pessoa: cor lisa, fundo de estúdio (degradê) ou imagem. */
  bgMode: 'none' | 'cor' | 'estudio' | 'imagem'
  bgColor: string // #rrggbb; no estúdio, a cor do centro
  bgColor2: string // estúdio: cor das bordas
  /** Imagem de fundo guardada no catálogo. */
  bgImage?: string
  bgImageBlur: number // 0..100
  /** Perfil de câmera DCP guardado no catálogo (só RAW); vazio usa a cor padrão do NORVA Pro. */
  cameraProfile?: string
  bgEdge: number // -100..100: encolhe (negativo) ou expande (positivo) o recorte
  bgDefringe: number // 0..100: tira o halo da cor do fundo antigo na borda da pessoa
  /** Ajustes locais (até 4): gradiente, radial ou pincel, cada um com seus próprios ajustes. */
  locals: LocalAdjustment[]
  /** Remoção de manchas e objetos: pontos corrigidos com textura de outro lugar da foto. */
  spots: Spot[]
  // Curvas: pontos [x0, y0, x1, y1, ...] de 0 a 255; geral e por canal.
  curve: number[]
  curveR: number[]
  curveG: number[]
  curveB: number[]
  // Níveis (entrada preto/branco, meio-tom, saída preto/branco), 0..255; meio-tom 0.1..9.99
  levelsInBlack: number
  levelsInWhite: number
  levelsGamma: number
  levelsOutBlack: number
  levelsOutWhite: number
  // Gradação de cor: meios-tons e global (sombras e luzes usam os campos da separação de tons)
  gradeMidHue: number // 0..360
  gradeMidSat: number // 0..100
  gradeGlobalHue: number
  gradeGlobalSat: number
  gradeBlend: number // 0..100, quanto as faixas se misturam
  // Detalhe
  clarity: number // -100..100
  texture: number // -100..100
  dehaze: number // -100..100
  noiseLuma: number // 0..100
  noiseColor: number // 0..100
  // Correção de lente
  lensDistortion: number // -100..100 (positivo corrige barril)
  lensVignette: number // -100..100 (positivo clareia os cantos)
  lensCA: number // -100..100 (aberração cromática lateral)
  // Calibração de cores
  calShadowTint: number // -100..100
  calRedHue: number
  calRedSat: number
  calGreenHue: number
  calGreenSat: number
  calBlueHue: number
  calBlueSat: number
  // Corte e rotação: retângulo normalizado no quadro já girado
  cropX: number
  cropY: number
  cropW: number
  cropH: number
  angle: number // -45..45 graus (endireitar)
  rot90: number // 0..3 quartos de volta no sentido horário
  flipH: boolean
  flipV: boolean
  cropAspect: string // 'original', 'livre' ou 'L:A'
  // Retoque IA automático (0..100)
  redEye: number
  glassesGlare: number
  deblur: number
  restoreOld: number
  /** Retoque por área pintada: remover objeto, tatuagem, roupa, dissolver, recuperar. */
  areas: AreaFix[]
  /** Correções manuais das máscaras da IA (pele, olhos, dentes, pessoa recortada do fundo). */
  maskEdits: MaskEdit[]
  /** Editor de corpo: pinceladas de liquidificar (empurrar, afinar, engordar, restaurar). */
  liquify: LiquifyStroke[]
  /** Fotografia de família: rostos (índices em faces) que ficam fora do retoque. */
  faceSkip: number[]
  /** Olhos fechados trocados pelos olhos abertos da mesma pessoa em outra foto da sequência. */
  faceSwaps: FaceSwap[]
}

export interface FaceSwap {
  /** Índice do rosto nesta foto. */
  face: number
  /** Foto de onde vêm os olhos e o índice do rosto nela. */
  from: string
  fromFace: number
}

export type LiquifyMode = 'empurrar' | 'afinar' | 'engordar' | 'restaurar'

export interface LiquifyStroke {
  mode: LiquifyMode
  /** Caminho do pincel, normalizado (x, y, x, y...). */
  pts: number[]
  /** Diâmetro relativo à largura da foto. */
  size: number
  /** 0..100 */
  strength: number
}

export type MaskTarget = 'pele' | 'olhos' | 'dentes' | 'pessoa'

/** Pinceladas que somam (erase = false) ou tiram (erase = true) de uma máscara da IA. */
export interface MaskEdit {
  target: MaskTarget
  strokes: Stroke[]
}

export type AreaKind = 'remover' | 'tatuagem' | 'roupa' | 'dissolver' | 'recuperar'

export interface AreaFix {
  id: string
  kind: AreaKind
  strokes: Stroke[]
  /** Objetos selecionados por caixa, somados à área pintada. */
  objects?: ObjMask[]
  /** 0..100: força (dissolver, roupa, tatuagem). */
  amount: number
}

/**
 * Um ponto de retoque. Coordenadas normalizadas (0..1); raio relativo à largura da foto.
 * A origem fica em (x + dx, y + dy). "Corrigir" casa a luz e a cor com o entorno; "Clonar" copia igual.
 */
export interface Spot {
  id: string
  x: number
  y: number
  r: number
  dx: number
  dy: number
  mode: 'heal' | 'clone'
  feather: number // 0..100
}

export type LocalKind = 'linear' | 'radial' | 'brush'

/** Um traço de pincel, em coordenadas normalizadas (0..1) da foto. */
export interface Stroke {
  pts: number[]
  /** Diâmetro relativo à largura da foto. */
  size: number
  erase: boolean
}

export interface LocalAdjustment {
  id: string
  kind: LocalKind
  /** Gradiente: efeito pleno em (x1,y1) e nenhum em (x2,y2). Radial: centro (x1,y1), raios rx/ry. */
  x1: number
  y1: number
  x2: number
  y2: number
  rx: number
  ry: number
  feather: number // 0..100
  invert: boolean
  strokes: Stroke[]
  /** Objetos selecionados por caixa (pincel): entram na máscara antes das pinceladas. */
  objects?: ObjMask[]
  exposure: number // -3..3 EV
  contrast: number // -100..100
  temperature: number
  tint: number
  saturation: number
  sharpen: number // -100..100 (negativo suaviza)
}

/** Objeto selecionado por caixa: máscara (mw x mh, 16 níveis, RLE em base64) posta na região x,y,w,h (0..1). */
export interface ObjMask {
  x: number
  y: number
  w: number
  h: number
  mw: number
  mh: number
  rle: string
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
  /** Escolha do cliente na galeria: favorita e comentário. */
  client?: { gallery: string; fav: boolean; note?: string; at: number }
  adjustments: Adjustments
  history: HistoryEntry[]
  historyIndex: number
  versions: Version[]
}

export interface Preset {
  id: string
  name: string
  adjustments: Partial<Adjustments>
  /** Pasta onde o preset aparece na galeria (vazio = sem pasta). */
  folder?: string
  /** De onde veio: criado aqui, ou importado do Lightroom. */
  source?: 'norva' | 'lightroom'
  /** Campos originais do Lightroom, guardados para ajustes que o sistema ganhar depois. */
  lr?: Record<string, string>
}

/** Projeto: um trabalho (ensaio, casamento, evento) com suas fotos e, se quiser, um workflow. */
export interface Project {
  id: string
  name: string
  createdAt: number
  assetIds: string[]
  /** Workflow aplicado sozinho às fotos que entram no projeto. */
  workflowId?: string
}

/** Workflow: receita de edição por tipo de trabalho (tema), com intensidade do retoque e preset opcional. */
export interface Workflow {
  id: string
  name: string
  theme: string
  /** 0..100: quanto do retoque do tema entra. */
  strength: number
  /** Preset da galeria aplicado junto (opcional). */
  presetId?: string
  createdAt: number
}
