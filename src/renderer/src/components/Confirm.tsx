import { useEffect, useRef } from 'react'

export function Confirm(props: {
  title: string
  children?: React.ReactNode
  confirmLabel: string
  danger?: boolean
  /** Confirm stays disabled (e.g. while the dialog is still gathering what it will do). */
  confirmDisabled?: boolean
  onConfirm(): void
  onCancel(): void
}): React.JSX.Element {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    <dialog ref={ref} className="confirm" onCancel={props.onCancel}>
      <h3 style={{ margin: 0 }}>{props.title}</h3>
      {props.children}
      <div className="actions">
        <button onClick={props.onCancel}>Cancel</button>
        <button className={props.danger ? 'primary danger-bg' : 'primary'} onClick={props.onConfirm} disabled={props.confirmDisabled} autoFocus data-testid="confirm-ok">
          {props.confirmLabel}
        </button>
      </div>
    </dialog>
  )
}
