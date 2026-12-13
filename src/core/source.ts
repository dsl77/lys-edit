import { getBackground, getDcp, getOriginal, getRawSource, getThumbnail } from './catalog'
import { buildExtraMask, buildFaceMask } from './faceMask'
import { personMask } from './faces'
import { buildLocalMask } from './localMask'
import { rawDevelop, rawPreview } from './raw'
import type { Renderer } from './renderer'
import { buildAreaMask, updateFill } from './areas'
import { updateSwaps } from './family'
import type { AssetMeta } from './types'

/** Rostos que recebem o retoque (fotografia de família: o fotógrafo pode deixar alguns de fora). */
export const retouchFaces = (asset: AssetMeta) => {
  const skip = asset.adjustments.faceSkip
  return skip?.length ? asset.faces?.filter((_, i) => !skip.includes(i)) : asset.faces
}

/** Carrega o original de uma foto no renderizador, revelando RAW pelo núcleo Rust quando preciso. */
export async function loadIntoRenderer(
  r: Renderer,
  asset: AssetMeta,
  maxSide = Infinity,
  isCurrent: () => boolean = () => true,
  /** Chamado quando uma prévia rápida já está na tela (antes da revelação completa do RAW). */
  onQuick?: () => void,
): Promise<void> {
  const limit = Math.min(maxSide, r.maxTextureSize)
  if (asset.raw) {
    const src = await getRawSource(asset.id)
    if (!src) throw new Error('original não encontrado')
    if (onQuick) {
      // Mostra na hora a prévia embutida no RAW; a revelação completa troca por baixo depois.
      const quick = await rawPreview(src, 2048)
        .then((b) => createImageBitmap(b))
        .catch(() => undefined)
      if (quick && isCurrent()) {
        r.setImage(quick, limit)
        r.setFaceMask(buildFaceMask(retouchFaces(asset), r.width, r.height, asset.adjustments.maskEdits))
        r.setLocalMask(buildLocalMask(asset.adjustments.locals, r.width, r.height), asset.adjustments.locals?.length ?? 0)
        onQuick()
      }
      quick?.close()
    }
    // A revelação reduz por fator inteiro; pedir o dobro e deixar o ajuste fino para o final preserva nitidez.
    const profile = asset.adjustments.cameraProfile ? await getDcp(asset.adjustments.cameraProfile) : undefined
    const d = await rawDevelop(src, Number.isFinite(limit) ? Math.min(r.maxTextureSize, limit * 2) : r.maxTextureSize, profile && new Uint8Array(profile.data))
    if (isCurrent()) {
      r.setImageHalf(d.data, d.width, d.height)
      r.setFaceMask(buildFaceMask(retouchFaces(asset), d.width, d.height, asset.adjustments.maskEdits))
      r.setLocalMask(buildLocalMask(asset.adjustments.locals, d.width, d.height), asset.adjustments.locals?.length ?? 0)
      await loadExtras(r, asset, isCurrent)
    }
    return
  }
  const blob = await getOriginal(asset.id)
  if (!blob) throw new Error('original não encontrado')
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' })
  if (isCurrent()) {
    r.setImage(bmp, limit)
    r.setFaceMask(buildFaceMask(retouchFaces(asset), r.width, r.height, asset.adjustments.maskEdits))
    r.setLocalMask(buildLocalMask(asset.adjustments.locals, r.width, r.height), asset.adjustments.locals?.length ?? 0)
  }
  bmp.close()
  if (isCurrent()) await loadExtras(r, asset, isCurrent)
}

/** Imagem para visualização rápida (lupa): prévia embutida no RAW, ou o próprio arquivo. */
export async function viewableBlob(asset: AssetMeta, maxSide = 2560): Promise<Blob | undefined> {
  if (!asset.raw) return getOriginal(asset.id)
  const src = await getRawSource(asset.id)
  return src && rawPreview(src, maxSide)
}

/**
 * Olheiras (dos pontos faciais) e recorte de pessoa. O recorte só roda quando a foto usa
 * desfoque de fundo, ou quando `withPerson` pede (o editor, ao mexer no controle).
 */
export async function loadExtras(r: Renderer, asset: AssetMeta, isCurrent: () => boolean = () => true, withPerson = false) {
  let person
  const adj = asset.adjustments
  await loadBackground(r, adj.bgMode === 'imagem' ? adj.bgImage : undefined, isCurrent)
  if (withPerson || (adj.bgBlur ?? 0) > 0 || (adj.bgMode ?? 'none') !== 'none') {
    const thumb = await getThumbnail(asset.id)
    if (thumb) person = await personMask(asset.id, thumb)
  }
  if (isCurrent()) r.setExtraMask(buildExtraMask(asset.faces, person, r.width, r.height, adj.maskEdits, (w, h) => grayGuide(r, w, h)))
  // Retoque por área: máscara e preenchimento (remover objeto, tatuagem) na resolução carregada.
  if (isCurrent()) r.setAreaMask(buildAreaMask(adj.areas, r.width, r.height))
  if (isCurrent() && adj.areas?.length) await updateFill(r, adj.areas, isCurrent).catch(() => false)
  // Fotografia de família: olhos abertos vindos de outra foto da sequência.
  if (isCurrent() && adj.faceSwaps?.length) await updateSwaps(r, asset, swapSource, isCurrent).catch(() => false)
}

/** De onde vêm as outras fotos para a troca de olhos (o catálogo aberto registra aqui). */
let swapSource: (id: string) => AssetMeta | undefined = () => undefined
export function setSwapSource(f: (id: string) => AssetMeta | undefined) {
  swapSource = f
}

/**
 * Refaz só as máscaras da IA com as correções manuais (sem recarregar a foto nem refazer o preenchimento).
 * A pessoa recortada vem do cache do recorte, quando já foi feita.
 */
export async function refreshMasks(r: Renderer, asset: AssetMeta, withPerson: boolean, isCurrent: () => boolean = () => true) {
  const adj = asset.adjustments
  r.setFaceMask(buildFaceMask(retouchFaces(asset), r.width, r.height, adj.maskEdits))
  let person
  if (withPerson) {
    const thumb = await getThumbnail(asset.id)
    if (thumb) person = await personMask(asset.id, thumb)
  }
  if (isCurrent()) r.setExtraMask(buildExtraMask(asset.faces, person, r.width, r.height, adj.maskEdits, (w, h) => grayGuide(r, w, h)))
}

/**
 * A foto em tons de cinza no tamanho pedido, lida de um nível reduzido da textura
 * (só em memória), para refinar a borda do recorte da pessoa.
 */
function grayGuide(r: Renderer, w: number, h: number): Float32Array | undefined {
  let level = 0
  while (r.width / 2 ** (level + 1) >= w && level < 8) level++
  const f = 2 ** level
  const lw = Math.max(1, Math.floor(r.width / f)), lh = Math.max(1, Math.floor(r.height / f))
  const px = r.readSource(0, 0, lw, lh, level)
  if (!px) return undefined
  const out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    const sy = Math.min(lh - 1, Math.floor(((y + 0.5) * lh) / h))
    for (let x = 0; x < w; x++) {
      const sx = Math.min(lw - 1, Math.floor(((x + 0.5) * lw) / w))
      const i = (sy * lw + sx) * 4
      out[y * w + x] = Math.sqrt(Math.max(0, 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]))
    }
  }
  return out
}

/** Imagem de fundo da troca de fundo (só decodifica quando muda). */
export async function loadBackground(r: Renderer, id: string | undefined, isCurrent: () => boolean = () => true) {
  if (!id) {
    r.setBgImage(undefined)
    return
  }
  if (r.bgImageId === id) return
  const blob = await getBackground(id)
  if (!blob || !isCurrent()) return
  const bmp = await createImageBitmap(blob)
  if (isCurrent()) r.setBgImage(bmp, id)
  bmp.close()
}
