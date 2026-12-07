import { useEffect, useState } from 'react'
import type { PhoneRemoval, PhoneRemovalResult, PhoneStatus } from '@shared/types'
import { Confirm } from './Confirm'

/** Confirm removing photos (deleted in picx) from the phone. All ticked; the user can untick any to keep it. */
export function PhoneRemoveDialog(props: { phone: PhoneStatus; onCancel(): void; onDone(r: PhoneRemovalResult): void }): React.JSX.Element {
  const [items, setItems] = useState<PhoneRemoval[] | null>(null)
  const [ticked, setTicked] = useState<Set<number>>(new Set())
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void window.picx.phoneRemovals(props.phone.id).then((list) => {
      setItems(list)
      setTicked(new Set(list.map((i) => i.itemId)))
    })
  }, [props.phone.id])

  const toggle = (id: number): void =>
    setTicked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const n = ticked.size
  return (
    <Confirm
      title={`Remove ${n.toLocaleString()} photo${n === 1 ? '' : 's'} from ${props.phone.name}?`}
      confirmLabel={busy ? 'Removing…' : 'Remove from phone'}
      danger
      confirmDisabled={!items || n === 0 || busy}
      onCancel={props.onCancel}
      onConfirm={async () => {
        setBusy(true)
        try {
          props.onDone(await window.picx.removeFromPhone(props.phone.id, [...ticked]))
        } finally {
          setBusy(false)
        }
      }}
    >
      <p>
        They are deleted from the {props.phone.kind === 'iphone' ? 'iPhone' : 'phone'} <strong>permanently</strong>: they do not go to{' '}
        {props.phone.kind === 'iphone' ? 'Recently Deleted on the phone' : 'the phone’s trash'}. The
        copies you removed in picx stay in this computer’s trash until you empty it. Each photo is checked against the copy
        picx made before it is removed; any that changed on the phone are kept.
      </p>
      <ul className="phone-remove-list" data-testid="phone-remove-list">
        {items?.map((i) => (
          <li key={i.itemId}>
            <label>
              <input type="checkbox" checked={ticked.has(i.itemId)} onChange={() => toggle(i.itemId)} />
              {i.name}
              <span className="muted">
                {' '}
                · {new Date(i.capturedAt).toLocaleString()}
                {i.files > 1 && ` · ${i.files} files`}
              </span>
            </label>
          </li>
        ))}
      </ul>
    </Confirm>
  )
}
