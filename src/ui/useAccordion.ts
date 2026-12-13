import { useEffect, type RefObject } from 'react'

/**
 * No máximo `max` seções (details) abertas no painel: ao abrir mais uma, a aberta há mais
 * tempo se recolhe. Economiza espaço e evita perder o lugar no painel.
 */
export function useAccordionLimit(ref: RefObject<HTMLElement | null>, max = 2, ready = true) {
  useEffect(() => {
    const root = ref.current
    if (!root) return
    let order: HTMLDetailsElement[] = []
    const sections = () => [...root.querySelectorAll<HTMLDetailsElement>('details.section')]
    const enforce = (keep?: HTMLDetailsElement) => {
      order = order.filter((d) => d.open && d.isConnected)
      for (const d of sections()) if (d.open && !order.includes(d)) order.push(d)
      if (keep) order = [...order.filter((d) => d !== keep), keep]
      while (order.length > max) {
        const old = order.shift()!
        if (old !== keep) old.open = false
      }
    }
    // As abertas no começo: valem as primeiras do painel.
    enforce()
    const onToggle = (e: Event) => {
      const d = e.target as HTMLDetailsElement
      if (!(d instanceof HTMLDetailsElement) || !d.classList.contains('section')) return
      if (d.open) enforce(d)
      else order = order.filter((x) => x !== d)
    }
    root.addEventListener('toggle', onToggle, true)
    return () => root.removeEventListener('toggle', onToggle, true)
  }, [ref, max, ready])
}
