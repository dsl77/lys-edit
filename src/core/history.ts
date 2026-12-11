import { cloneAdjustments } from './adjustments'
import type { Adjustments, AssetMeta, HistoryEntry } from './types'

export const MAX_HISTORY = 500

/** Registra um novo passo no histórico, descartando passos refeitos depois do índice atual. */
export function pushHistory(asset: AssetMeta, label: string, adjustments: Adjustments): AssetMeta {
  const kept = asset.history.slice(0, asset.historyIndex + 1)
  const last = kept[kept.length - 1]
  const entry: HistoryEntry = { label, adjustments: cloneAdjustments(adjustments), at: Date.now() }
  // Movimentos contínuos do mesmo controle viram um passo só.
  if (last && last.label === label && Date.now() - last.at < 1500) {
    kept[kept.length - 1] = entry
  } else {
    kept.push(entry)
  }
  const trimmed = kept.slice(-MAX_HISTORY)
  return { ...asset, adjustments: cloneAdjustments(adjustments), history: trimmed, historyIndex: trimmed.length - 1 }
}

export function jumpHistory(asset: AssetMeta, index: number): AssetMeta {
  const i = Math.max(0, Math.min(asset.history.length - 1, index))
  const entry = asset.history[i]
  if (!entry) return asset
  return { ...asset, historyIndex: i, adjustments: cloneAdjustments(entry.adjustments) }
}

export const undo = (a: AssetMeta) => jumpHistory(a, a.historyIndex - 1)
export const redo = (a: AssetMeta) => jumpHistory(a, a.historyIndex + 1)
export const canUndo = (a: AssetMeta) => a.historyIndex > 0
export const canRedo = (a: AssetMeta) => a.historyIndex < a.history.length - 1
