import { useEffect, useRef, useState } from 'react'
import { hintFor, shortcutOf } from './hints'
import { tr } from '../i18n'

/**
 * Dicas para toda a interface, num só lugar: ao passar o mouse (ou focar pelo teclado) em um
 * botão, campo ou controle, mostra o que ele faz. A dica vem de `data-tip`, do `title` ou do
 * dicionário de dicas pelo texto do botão. Um ouvinte delegado só; nada roda em segundo plano.
 */
const TARGETS = 'button, a[href], input, select, textarea, [role="tab"], [role="radio"], [data-tip], [title], .slider'

function findTip(start: Element | null): { el: Element; text: string } | undefined {
  let el = start?.closest(TARGETS) ?? null
  while (el) {
    // O título nativo vira dica própria (sem duplicar com a do navegador).
    const title = el.getAttribute('title')
    if (title) {
      el.setAttribute('data-tip', title)
      el.removeAttribute('title')
    }
    const own = el.getAttribute('data-tip')
    const looked = hintFor(el)
    if (looked) {
      const key = shortcutOf(own)
      return { el, text: key && !looked.toLowerCase().includes(key.toLowerCase()) ? `${tr(looked)} ${tr('Atalho:')} ${key}.` : tr(looked) }
    }
    if (own) return { el, text: tr(own) }
    el = el.parentElement?.closest(TARGETS) ?? null
  }
  return undefined
}

export function Tooltips() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number; below: boolean }>()
  const timer = useRef<number>(undefined)
  const current = useRef<Element | undefined>(undefined)

  useEffect(() => {
    const show = (target: Element | null, delay: number) => {
      const found = findTip(target)
      if (found?.el === current.current) return
      window.clearTimeout(timer.current)
      current.current = found?.el
      if (!found) {
        setTip(undefined)
        return
      }
      timer.current = window.setTimeout(() => {
        const r = found.el.getBoundingClientRect()
        const below = r.top < 90
        setTip({ text: found.text, x: Math.min(window.innerWidth - 160, Math.max(160, r.left + r.width / 2)), y: below ? r.bottom + 8 : r.top - 8, below })
      }, delay)
    }
    const over = (e: PointerEvent) => e.pointerType !== 'touch' && show(e.target as Element, 450)
    const focus = (e: FocusEvent) => (e.target as Element).matches?.(':focus-visible') && show(e.target as Element, 150)
    const hide = () => {
      window.clearTimeout(timer.current)
      current.current = undefined
      setTip(undefined)
    }
    document.addEventListener('pointerover', over)
    document.addEventListener('focusin', focus)
    document.addEventListener('pointerdown', hide)
    document.addEventListener('focusout', hide)
    window.addEventListener('scroll', hide, true)
    return () => {
      document.removeEventListener('pointerover', over)
      document.removeEventListener('focusin', focus)
      document.removeEventListener('pointerdown', hide)
      document.removeEventListener('focusout', hide)
      window.removeEventListener('scroll', hide, true)
    }
  }, [])

  if (!tip) return null
  return (
    <div className={`tooltip ${tip.below ? 'below' : ''}`} role="tooltip" style={{ left: tip.x, top: tip.y }}>
      {tip.text}
    </div>
  )
}
