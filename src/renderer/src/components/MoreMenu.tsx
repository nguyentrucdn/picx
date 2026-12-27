import { useEffect, useRef, useState } from 'react'

export interface MenuEntry {
  label: string
  onClick(): void
  disabled?: boolean
  /** Entries shown under this one when it is clicked (its own onClick is not called). */
  submenu?: MenuEntry[]
}

/** A ⋯ button with more things to do. */
export function MoreMenu(props: {
  items: MenuEntry[] | (() => MenuEntry[])
  /** Called each time the menu opens (to refresh what it lists). */
  onOpen?(): void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [sub, setSub] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent): void => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', esc)
    }
  }, [open])
  const pick = (i: MenuEntry): void => {
    setOpen(false)
    i.onClick()
  }
  return (
    <div className="menu-wrap" ref={ref}>
      <button
        className="ghost"
        aria-label="More"
        title="More"
        onClick={() => {
          setSub(null)
          if (!open) props.onOpen?.()
          setOpen((v) => !v)
        }}
      >
        ⋯
      </button>
      {open && (
        <div className="menu right">
          {(typeof props.items === 'function' ? props.items() : props.items).map((i) =>
            i.submenu ? (
              <div key={i.label} className="menu-group">
                <button
                  className="menu-item"
                  aria-expanded={sub === i.label}
                  disabled={i.disabled}
                  onClick={() => setSub((s) => (s === i.label ? null : i.label))}
                >
                  {i.label} <span aria-hidden="true">{sub === i.label ? '▾' : '▸'}</span>
                </button>
                {sub === i.label &&
                  i.submenu.map((s) => (
                    <button
                      key={s.label}
                      className="menu-item sub"
                      disabled={s.disabled}
                      onClick={() => pick(s)}
                    >
                      {s.label}
                    </button>
                  ))}
              </div>
            ) : (
              <button
                key={i.label}
                className="menu-item"
                disabled={i.disabled}
                onClick={() => pick(i)}
              >
                {i.label}
              </button>
            )
          )}
        </div>
      )}
    </div>
  )
}
