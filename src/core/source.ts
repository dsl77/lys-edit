import { getOriginal } from './catalog'
import { buildFaceMask } from './faceMask'
import { rawDevelop, rawPreview } from './raw'
import type { Renderer } from './renderer'
import type { AssetMeta } from './types'

/** Carrega o original de uma foto no renderizador, revelando RAW pelo núcleo Rust quando preciso. */
export async function loadIntoRenderer(r: Renderer, asset: AssetMeta, maxSide = Infinity, isCurrent: () => boolean = () => true): Promise<void> {
  const blob = await getOriginal(asset.id)
  if (!blob) throw new Error('original não encontrado')
  const limit = Math.min(maxSide, r.maxTextureSize)
  if (asset.raw) {
    // A revelação reduz por fator inteiro; pedir o dobro e deixar o ajuste fino para o final preserva nitidez.
    const d = await rawDevelop(blob, Number.isFinite(limit) ? Math.min(r.maxTextureSize, limit * 2) : r.maxTextureSize)
    if (isCurrent()) {
      r.setImageHalf(d.data, d.width, d.height)
      r.setFaceMask(buildFaceMask(asset.faces, d.width, d.height))
    }
    return
  }
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' })
  if (isCurrent()) {
    r.setImage(bmp, limit)
    r.setFaceMask(buildFaceMask(asset.faces, r.width, r.height))
  }
  bmp.close()
}

/** Imagem para visualização rápida (lupa): prévia embutida no RAW, ou o próprio arquivo. */
export async function viewableBlob(asset: AssetMeta, maxSide = 2560): Promise<Blob | undefined> {
  const blob = await getOriginal(asset.id)
  if (!blob || !asset.raw) return blob
  return rawPreview(blob, maxSide)
}
