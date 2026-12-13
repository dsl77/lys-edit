import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

export interface MenuItem {
  label: string
  icon?: React.ReactNode
  danger?: boolean
  onClick: () => void
}

/** Menu do botão direito: abre onde o mouse está e fecha ao clicar fora ou com ESC. */
export function ContextMenu({ x, y, items, onClose, label }: { x: number; y: number; items: MenuItem[]; onClose: () => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const away = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('pointerdown', away, true)
    window.addEventListener('keydown', key, true)
    window.addEventListener('blur', onClose)
    ref.current?.querySelector('button')?.focus()
    return () => {
      window.removeEventListener('pointerdown', away, true)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('blur', onClose)
    }
  }, [onClose])
  // Mantém o menu dentro da janela.
  const left = Math.min(x, window.innerWidth - 220)
  const top = Math.min(y, window.innerHeight - items.length * 36 - 16)
  // Portal no body: painéis com vidro (backdrop-filter) prenderiam o menu dentro deles.
  return createPortal(
    <div ref={ref} className="ctx-menu glass" role="menu" aria-label={label} style={{ left, top }} onContextMenu={(e) => e.preventDefault()}>
      {items.map((it) => (
        <button
          key={it.label}
          role="menuitem"
          className={it.danger ? 'danger' : undefined}
          onClick={() => {
            onClose()
            it.onClick()
          }}
        >
          {it.icon}
          {it.label}
        </button>
      ))}
    </div>,
    document.body,
  )
}

/** Pergunta de confirmação dentro do programa (antes de apagar algo). */
export function ConfirmDialog({ text, confirm, onConfirm, onCancel }: { text: string; confirm: string; onConfirm: () => void; onCancel: () => void }) {
  const ok = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    ok.current?.focus()
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onCancel()
      }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [onCancel])
  return createPortal(
    <div className="confirm-back" onPointerDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="confirm glass" role="alertdialog" aria-modal="true" aria-label="Confirmar">
        <p>{text}</p>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn" aria-label="Cancelar e não apagar" onClick={onCancel}>
            Cancelar
          </button>
          <button ref={ok} className="btn primary danger-btn" aria-label="Confirmar exclusão" onClick={onConfirm}>
            {confirm}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
