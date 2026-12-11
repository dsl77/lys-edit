import type { AssetMeta, Flag } from './types'

/**
 * Sugestão da IA para cada foto. A IA nunca descarta sozinha: estas sugestões só
 * viram flags quando o fotógrafo aceita, e podem ser desfeitas.
 */
export function suggestFlag(asset: AssetMeta, groupSize: number): Flag {
  const a = asset.analysis
  if (!a) return 'none'
  // Foto desfocada, rosto sem foco ou olhos fechados nunca é sugerida como escolhida.
  const blurry = a.issues.some((i) => i === 'Desfocada' || i === 'Rosto desfocado' || i === 'Olhos fechados')
  if (groupSize > 1) {
    if (asset.bestInGroup) return blurry ? 'none' : 'pick'
    return a.issues.length ? 'reject' : 'none'
  }
  if (blurry) return 'reject'
  return a.score >= 55 ? 'pick' : 'none'
}

export function groupSizes(assets: AssetMeta[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const a of assets) if (a.groupId) m.set(a.groupId, (m.get(a.groupId) ?? 0) + 1)
  return m
}
