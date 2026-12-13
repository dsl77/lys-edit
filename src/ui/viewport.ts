/** Enquadramento da foto no palco do editor: ajuste à tela, zoom e arraste, em uma ou duas áreas. */

export interface Size {
  w: number
  h: number
}
export interface Pan {
  x: number
  y: number
}
export interface Box {
  left: number
  top: number
  width: number
  height: number
  scale: number
}

/** Margem em volta da foto e espaço entre as duas metades no lado a lado. */
const MARGIN = 20
const GAP = 12

export type Area = 'all' | 'left' | 'right'

export function areaOf(stage: Size, area: Area) {
  const aw = area === 'all' ? stage.w - MARGIN * 2 : (stage.w - MARGIN * 2 - GAP) / 2
  const ah = stage.h - MARGIN * 2
  const ax = area === 'right' ? MARGIN + aw + GAP : MARGIN
  return { ax, ay: MARGIN, aw: Math.max(1, aw), ah: Math.max(1, ah) }
}

export const fitScale = (stage: Size, img: Size, area: Area = 'all') => {
  const { aw, ah } = areaOf(stage, area)
  return Math.min(aw / img.w, ah / img.h)
}

/** Caixa da foto no palco. `zoom` nulo = ajustada à área; número = escala (1 = 100%). */
export function place(stage: Size, img: Size, zoom: number | null, pan: Pan, area: Area = 'all'): Box {
  const { ax, ay, aw, ah } = areaOf(stage, area)
  const scale = zoom ?? fitScale(stage, img, area)
  const width = img.w * scale
  const height = img.h * scale
  const p = zoom === null ? { x: 0, y: 0 } : pan
  return { left: ax + (aw - width) / 2 + p.x, top: ay + (ah - height) / 2 + p.y, width, height, scale }
}

export const MAX_ZOOM = 8

/**
 * Novo zoom mantendo parado o ponto sob o cursor (mx, my no palco).
 * Abaixo do tamanho ajustado volta a "ajustar" (zoom nulo).
 */
export function zoomAt(stage: Size, img: Size, zoom: number | null, pan: Pan, next: number, mx: number, my: number, area: Area = 'all'): { zoom: number | null; pan: Pan } {
  const fit = fitScale(stage, img, area)
  if (next <= fit * 1.001) return { zoom: null, pan: { x: 0, y: 0 } }
  const s2 = Math.min(MAX_ZOOM, next)
  const b = place(stage, img, zoom, pan, area)
  const u = (mx - b.left) / b.scale
  const v = (my - b.top) / b.scale
  const { ax, ay, aw, ah } = areaOf(stage, area)
  const left2 = mx - u * s2
  const top2 = my - v * s2
  return { zoom: s2, pan: { x: left2 - (ax + (aw - img.w * s2) / 2), y: top2 - (ay + (ah - img.h * s2) / 2) } }
}

/** Degraus do zoom pelos botões e teclas. */
const STEPS = [0.1, 0.25, 0.33, 0.5, 0.67, 1, 1.5, 2, 3, 4, 6, 8]
export function stepZoom(current: number, dir: 1 | -1): number {
  if (dir > 0) return STEPS.find((s) => s > current * 1.01) ?? MAX_ZOOM
  return [...STEPS].reverse().find((s) => s < current * 0.99) ?? STEPS[0]
}
