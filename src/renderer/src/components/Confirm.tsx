import { useEffect, useRef } from 'react'

export function Confirm(props: {
  title: string
  children?: React.ReactNode
  confirmLabel: string
  danger?: boolean
  /** Confirm stays disabled (e.g. while the dialog is still gathering what it will do). */
  confirmDisabled?: boolean
  /** A second choice besides confirming. */
  other?: { label: string; onClick(): void; danger?: boolean }
  cancelLabel?: string
  /** Enter cancels: for something that can't be undone, asked right after typing. */
  focusCancel?: boolean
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
        <button onClick={props.onCancel} autoFocus={props.focusCancel} ref={(b) => { if (props.focusCancel) b?.focus() }}>{props.cancelLabel ?? 'Cancel'}</button>
        {props.other && (
          <button className={props.other.danger ? 'danger' : ''} onClick={props.other.onClick}>
            {props.other.label}
          </button>
        )}
        <button className={props.danger ? 'primary danger-bg' : 'primary'} onClick={props.onConfirm} disabled={props.confirmDisabled} autoFocus={!props.focusCancel} data-testid="confirm-ok">
          {props.confirmLabel}
        </button>
      </div>
    </dialog>
  )
}
