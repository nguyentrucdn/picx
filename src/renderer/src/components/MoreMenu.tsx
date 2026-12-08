import { useEffect, useRef, useState } from 'react'

/** A ⋯ button with more things to do. */
export function MoreMenu(props: { items: { label: string; onClick(): void; disabled?: boolean }[] }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent): void => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open])
  return (
    <div className="menu-wrap" ref={ref}>
      <button className="ghost" aria-label="More" title="More" onClick={() => setOpen((v) => !v)}>
        ⋯
      </button>
      {open && (
        <div className="menu right">
          {props.items.map((i) => (
            <button key={i.label} className="menu-item" disabled={i.disabled} onClick={() => (setOpen(false), i.onClick())}>
              {i.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
