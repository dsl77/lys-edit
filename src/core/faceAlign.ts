import type { FaceInfo } from './faceTypes'

/** Lado do rosto alinhado que a rede de identificação recebe. */
export const FACE_SIDE = 112

/**
 * Posições de referência (em 112×112) dos centros dos olhos e dos cantos da boca, usadas para
 * alinhar todos os rostos do mesmo jeito antes de compará-los. Na ordem: olho à esquerda da
 * foto, olho à direita, canto da boca à esquerda, canto à direita.
 */
const TEMPLATE: [number, number][] = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
]

/** Distância mínima entre os olhos (px) para valer a pena identificar o rosto. */
export const MIN_EYE_PX = 18

const mean = (ring: readonly number[]): [number, number] => {
  let x = 0
  let y = 0
  const n = ring.length / 2
  for (let i = 0; i < ring.length; i += 2) {
    x += ring[i]
    y += ring[i + 1]
  }
  return [x / n, y / n]
}

/** Os quatro pontos do rosto (em pixels), tirados dos contornos que o catálogo já guarda. */
export function keyPoints(poly: FaceInfo['poly'], w: number, h: number): [number, number][] | undefined {
  if (!poly?.eyeR?.length || !poly.eyeL?.length || (poly.lips?.length ?? 0) < 22) return undefined
  const px = (p: [number, number]): [number, number] => [p[0] * w, p[1] * h]
  // eyeR é o olho direito da pessoa, que aparece à esquerda na foto. lips[0] e lips[10] são os
  // cantos da boca (pontos 61 e 291 do modelo de pontos faciais).
  return [px(mean(poly.eyeR)), px(mean(poly.eyeL)), px([poly.lips[0], poly.lips[1]]), px([poly.lips[20], poly.lips[21]])]
}

/**
 * Transformação de semelhança (escala, rotação e deslocamento) que leva o rosto da foto para a
 * posição de referência, por mínimos quadrados. Devolve no formato do canvas (a, b, c, d, e, f),
 * ou `undefined` se o rosto for pequeno demais.
 */
export function alignTransform(poly: FaceInfo['poly'], w: number, h: number): [number, number, number, number, number, number] | undefined {
  const src = keyPoints(poly, w, h)
  if (!src) return undefined
  const eye = Math.hypot(src[1][0] - src[0][0], src[1][1] - src[0][1])
  if (eye < MIN_EYE_PX) return undefined
  const ms = mean(src.flat())
  const md = mean(TEMPLATE.flat())
  let a = 0
  let b = 0
  let n = 0
  for (let i = 0; i < 4; i++) {
    const sx = src[i][0] - ms[0]
    const sy = src[i][1] - ms[1]
    const dx = TEMPLATE[i][0] - md[0]
    const dy = TEMPLATE[i][1] - md[1]
    a += sx * dx + sy * dy
    b += sx * dy - sy * dx
    n += sx * sx + sy * sy
  }
  if (!n) return undefined
  a /= n
  b /= n
  const e = md[0] - (a * ms[0] - b * ms[1])
  const f = md[1] - (b * ms[0] + a * ms[1])
  return [a, b, -b, a, e, f]
}

/** Assinatura compacta: 128 números em 8 bits, em base64 (172 caracteres por rosto). */
export function encodeSig(v: Float32Array): string {
  let s = ''
  for (let i = 0; i < v.length; i++) s += String.fromCharCode(Math.max(-127, Math.min(127, Math.round(v[i] * 127))) & 255)
  return btoa(s)
}

export function decodeSig(sig: string): Float32Array | undefined {
  if (!sig) return undefined
  try {
    const s = atob(sig)
    const v = new Float32Array(s.length)
    let n = 0
    for (let i = 0; i < s.length; i++) {
      const b = s.charCodeAt(i)
      v[i] = b > 127 ? b - 256 : b
      n += v[i] * v[i]
    }
    n = Math.sqrt(n) || 1
    for (let i = 0; i < v.length; i++) v[i] /= n
    return v
  } catch {
    return undefined
  }
}
