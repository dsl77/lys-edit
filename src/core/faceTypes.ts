/**
 * Regiões do rosto, como anéis de índices dos 478 pontos do modelo de pontos faciais.
 * Guardamos só esses contornos (não os 478 pontos) para o catálogo continuar leve.
 */
export const FACE_REGIONS = {
  oval: [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109],
  eyeL: [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466],
  eyeR: [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246],
  browL: [276, 283, 282, 295, 285, 336, 296, 334, 293, 300],
  browR: [46, 53, 52, 65, 55, 107, 66, 105, 63, 70],
  lips: [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185],
  mouth: [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191],
} as const

export type FaceRegion = keyof typeof FACE_REGIONS

export interface FaceInfo {
  /** Caixa do rosto normalizada (0..1): x, y, largura, altura. */
  box: [number, number, number, number]
  /** Probabilidade de piscada (olho esquerdo, olho direito), 0..1. */
  blink: [number, number]
  /** Sorriso, 0..1. */
  smile: number
  /** Nitidez do próprio rosto, 0..100. */
  sharpness: number
  /** Contornos normalizados [x0, y0, x1, y1, ...] de cada região. */
  poly: Record<FaceRegion, number[]>
  /**
   * Assinatura de identificação (128 valores de 8 bits em base64) para agrupar por pessoa.
   * '' = rosto pequeno demais; ausente = ainda não calculada.
   */
  sig?: string
}
