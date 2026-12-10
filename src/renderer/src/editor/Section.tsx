import { useState } from 'react'

const KEY = 'picx.editor.sections'

function stored(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, boolean>
  } catch {
    return {}
  }
}

/** A part of the panel that opens and closes; whether it is open is remembered between photos. */
export function Section(props: {
  id: string
  title: string
  open?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const [open, setOpen] = useState(() => stored()[props.id] ?? props.open ?? true)
  return (
    <details
      className="panel-section"
      open={open}
      onToggle={(e) => {
        const now = (e.currentTarget as HTMLDetailsElement).open
        if (now === open) return
        setOpen(now)
        localStorage.setItem(KEY, JSON.stringify({ ...stored(), [props.id]: now }))
      }}
    >
      <summary>{props.title}</summary>
      {props.children}
    </details>
  )
}
