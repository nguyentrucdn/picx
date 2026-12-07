import { useCallback, useEffect, useState } from 'react'
import type { Decision, GroupDetail } from '@shared/types'
import { formatDuration } from './Thumb'
import { reviewKeyAllowed } from '../lib/reviewKeys'
import { useApp } from '../store'

const DECISION_LABEL: Record<Decision, string> = { keep: 'Keep', reject: 'Reject', best: 'Best' }

export function GroupReview(props: {
  group: GroupDetail
  /** Photo in focus when the group opens (the one the user came from); otherwise the best. */
  startId?: number
  onNext(): void
  /** The group was settled with "Accept pick". */
  onAccepted(): void
  onChanged(): void
  /** "Keep best, delete others" for this group. */
  onKeepBest(): void
}): React.JSX.Element {
  const { group } = props
  const [focus, setFocus] = useState(0)
  const [large, setLarge] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setFocus(Math.max(0, props.group.members.findIndex((m) => m.item.id === props.startId)))
    setLarge(false)
  }, [group.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const members = group.members
  const current = members[Math.min(focus, members.length - 1)]

  const decide = useCallback(
    async (ids: number[], d: Decision | null) => {
      await window.picx.setDecision(ids, d)
      props.onChanged()
    },
    [props]
  )

  const accept = useCallback(async () => {
    const best = members.find((m) => m.isBest)!
    await window.picx.setDecision([best.item.id], 'best')
    const rest = members.filter((m) => !m.isBest && !m.decision).map((m) => m.item.id)
    if (rest.length) await window.picx.setDecision(rest, 'reject')
    props.onChanged()
    props.onAccepted()
  }, [members, props])

  const edit = async (fn: () => Promise<void>): Promise<void> => {
    setBusy(true)
    try {
      await fn()
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.metaKey || e.ctrlKey) return
      const dialogOpen = !!document.querySelector('dialog[open]') || !!useApp.getState().editing
      if (!reviewKeyAllowed({ key: e.key, targetTag: (e.target as Element | null)?.tagName ?? '', dialogOpen })) return
      const k = e.key.toLowerCase()
      if (e.key === 'ArrowRight') setFocus((f) => Math.min(members.length - 1, f + 1))
      else if (e.key === 'ArrowLeft') setFocus((f) => Math.max(0, f - 1))
      else if (k === 'k') void decide([current.item.id], 'keep')
      else if (k === 'x') void decide([current.item.id], 'reject')
      else if (k === 'b') void decide([current.item.id], 'best')
      else if (k === 'a') void accept()
      else if (k === 'n' || e.key === ' ') props.onNext()
      else if (e.key === 'Enter') setLarge((v) => !v)
      else if (e.key === 'Escape' && large) setLarge(false)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [members, current, decide, accept, props, large])

  return (
    <div className="review" data-testid="review">
      <div className="review-bar">
        <span className="count">
          {members.length} similar photos{group.edited ? ' · edited' : ''}
        </span>
        <div className="spacer" />
        <button disabled={busy} onClick={() => edit(() => window.picx.removeFromGroup(current.item.id, group.id))}>
          Remove from group
        </button>
        <button disabled={busy} onClick={() => edit(() => window.picx.ungroup(group.id))}>
          Ungroup
        </button>
        {group.edited && (
          <button disabled={busy} onClick={() => edit(() => window.picx.resetGroup(group.id))}>
            Reset to automatic
          </button>
        )}
        <button disabled={busy} onClick={() => window.picx.analyze({ kind: 'group', id: group.id }, 'full')}>
          Analyse group again
        </button>
        <button className="danger" disabled={busy} onClick={props.onKeepBest} title="Move every photo except the best and those marked Keep to the trash">
          Keep best, delete others
        </button>
        <button className="primary" onClick={accept} title="Keep the best, reject the rest (A)">
          Accept pick
        </button>
      </div>
      {large ? (
        <div className="review-large" onClick={() => setLarge(false)}>
          <img src={`picx://preview/${current.item.id}?v=${current.item.editVersion}`} alt={current.item.name} />
        </div>
      ) : (
        <div className="review-members">
          {members.map((m, i) => (
            <div
              key={m.item.id}
              className={`member ${i === focus ? 'focus' : ''} ${m.isBest ? 'best' : ''} ${m.decision === 'reject' ? 'rejected' : ''}`}
              data-testid="member"
              data-id={m.item.id}
              onClick={() => setFocus(i)}
              onDoubleClick={() => {
                setFocus(i)
                setLarge(true)
              }}
            >
              <div className="member-img">
                <img src={`picx://preview/${m.item.id}?v=${m.item.editVersion}`} alt={m.item.name} draggable={false} />
                {m.isNew && <span className="b new">New</span>}
                {m.decision && <span className={`chip ${m.decision}`}>{DECISION_LABEL[m.decision]}</span>}
              </div>
              {m.isBest && (
                <div className="best-reason" data-testid="best-reason">
                  Best pick{m.reason ? ` · ${m.reason}` : ''}
                </div>
              )}
              <div className="member-meta">
                <span className="name">{m.item.name}</span>
                {m.item.kind === 'video' && <span>{formatDuration(m.item.durationMs)}</span>}
              </div>
              <div className="member-actions">
                <button className="ghost" onClick={() => decide([m.item.id], 'keep')} title="Keep (K)">
                  Keep
                </button>
                <button className="ghost" onClick={() => decide([m.item.id], 'reject')} title="Reject (X)">
                  Reject
                </button>
                <button className="ghost" onClick={() => decide([m.item.id], 'best')} title="Make best (B)">
                  Best
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="review-help">
        ←/→ choose · K keep · X reject · B best · A accept pick · N next group · Enter enlarge
      </div>
    </div>
  )
}
