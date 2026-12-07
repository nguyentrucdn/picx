import { useCallback, useEffect, useRef, useState } from 'react'
import type { GroupDetail, GroupSummary, Strictness } from '@shared/types'
import { useAnalysisStatus, useGroupsVersion } from '../lib/analysis'
import { useApp, type View } from '../store'
import { GroupReview } from './GroupReview'
import { Confirm } from './Confirm'
import { TrashDialog } from './TrashDialog'

const PAGE = 200
const PLACE: Partial<Record<View, string>> = { library: 'Library', folders: 'Folders', albums: 'album' }

export function SimilarView(): React.JSX.Element {
  const openGroupId = useApp((s) => s.openGroupId)
  const openGroup = useApp((s) => s.openGroup)
  const from = useApp((s) => s.reviewFrom)
  const back = useApp((s) => s.backFromReview)
  const status = useAnalysisStatus()
  const groupsVersion = useGroupsVersion()
  const similarAll = useApp((s) => s.similarAll)
  const setSimilarAll = useApp((s) => s.setSimilarAll)
  const toReview = !similarAll
  const [groups, setGroups] = useState<GroupSummary[] | null>(null)
  const [detail, setDetail] = useState<GroupDetail | null>(null)
  const [strictness, setStrictness] = useState<Strictness>('normal')
  const [rejected, setRejected] = useState<number[]>([])
  const [trashing, setTrashing] = useState<{ ids: number[]; title?: string; note?: string; then?(): void } | null>(null)
  const [nothing, setNothing] = useState(false)
  const [menu, setMenu] = useState(false)
  const [more, setMore] = useState(false)
  const [tick, setTick] = useState(0)
  const [limit, setLimit] = useState(PAGE)
  const [total, setTotal] = useState(0)
  useEffect(() => setLimit(PAGE), [toReview])
  const refresh = useCallback(() => setTick((t) => t + 1), [])

  useEffect(() => {
    window.picx.getStrictness().then(setStrictness)
  }, [])
  useEffect(() => {
    let alive = true
    window.picx.listGroups({ needsReview: toReview }, 0, limit).then((g) => alive && setGroups(g))
    window.picx.countGroups({ needsReview: toReview }).then((n) => alive && setTotal(n))
    window.picx.rejectedIds().then((r) => alive && setRejected(r))
    return () => {
      alive = false
    }
  }, [toReview, groupsVersion, tick, limit])

  // Keep a valid selection. In "To review", a group that was just finished drops out of the list and
  // the next one (the first remaining) opens; with nothing selected, open the first group.
  useEffect(() => {
    if (!groups) return
    const listed = openGroupId != null && groups.some((g) => g.id === openGroupId)
    if (!listed && (openGroupId == null || toReview) && groups[0]) openGroup(groups[0].id)
  }, [groups, openGroupId, toReview, openGroup])

  // Opened from the Library or a folder and the group changed under us: regrouping gives groups new ids, so follow its
  // photos to their group now; when they are in none any more, go back to where the user came from.
  const members = useRef<number[]>([])
  const followOrLeave = async (alive: () => boolean): Promise<void> => {
    for (const id of members.current) {
      const m = await window.picx.getMedia(id)
      if (!alive()) return
      if (m?.groupId != null && m.groupSize > 1) return openGroup(m.groupId)
    }
    back()
  }

  useEffect(() => {
    if (openGroupId == null) return setDetail(null)
    let alive = true
    window.picx.getGroup(openGroupId).then((d) => {
      if (!alive) return
      if (d) members.current = d.members.map((m) => m.item.id)
      else if (useApp.getState().reviewFrom) return void followOrLeave(() => alive)
      setDetail(d)
      // The group dissolved in a regroup: move on to the first listed group.
      if (!d && groups?.length) openGroup(groups[0].id)
    })
    return () => {
      alive = false
    }
  }, [openGroupId, groupsVersion, tick]) // eslint-disable-line react-hooks/exhaustive-deps

  const next = useCallback(() => {
    if (!groups?.length) return
    const i = groups.findIndex((g) => g.id === openGroupId)
    const n = groups[(i + 1) % groups.length]
    if (n) openGroup(n.id)
  }, [groups, openGroupId, openGroup])

  /** "Keep best, delete others" for one group, or for every group. */
  const keepBest = async (groupId?: number): Promise<void> => {
    const plan = await window.picx.keepBestPlan(groupId)
    if (!plan.ids.length) return setNothing(true)
    const n = plan.ids.length
    setTrashing({
      ids: plan.ids,
      title: `Move ${n} photo${n > 1 ? 's' : ''} from ${plan.groups} group${plan.groups > 1 ? 's' : ''} to the trash?`,
      note: 'The best photo and any you marked Keep stay.',
      then: groupId == null ? undefined : from ? back : next
    })
  }

  const changeStrictness = async (s: Strictness): Promise<void> => {
    setStrictness(s)
    await window.picx.setStrictness(s)
  }

  const busy = status.state !== 'idle'
  let empty: string | null = null
  if (!status.available) empty = 'Photo analysis isn’t available on this computer.'
  else if (groups && groups.length === 0)
    empty = busy
      ? 'Analysing your photos… groups will appear here as they’re found.'
      : toReview
        ? 'All caught up. No similar photos left to review.'
        : 'No similar photos found yet.'

  return (
    <div className="main">
      <div className="toolbar">
        {from && (
          <button onClick={back} title="Back to where you opened this group">
            ‹ Back to {PLACE[from.view] ?? 'photos'}
          </button>
        )}
        <h1>Similar photos</h1>
        <div className="segmented" role="group" aria-label="Grouping strictness">
          {(['strict', 'normal', 'loose'] as Strictness[]).map((s) => (
            <button key={s} className={strictness === s ? 'on' : ''} onClick={() => changeStrictness(s)}>
              {s[0].toUpperCase() + s.slice(1)}
            </button>
          ))}
        </div>
        <div className="segmented">
          <button className={toReview ? 'on' : ''} onClick={() => setSimilarAll(false)}>
            To review
          </button>
          <button className={!toReview ? 'on' : ''} onClick={() => setSimilarAll(true)}>
            All groups
          </button>
        </div>
        <div className="spacer" />
        {rejected.length > 0 && (
          <button className="danger" onClick={() => setTrashing({ ids: rejected })}>
            Move {rejected.length} rejected to trash
          </button>
        )}
        <div className="menu-wrap">
          <button aria-label="More actions" title="More actions" onClick={() => setMore((v) => !v)}>
            ⋯
          </button>
          {more && (
            <div className="menu right" onMouseLeave={() => setMore(false)}>
              <button className="menu-item" onClick={() => (setMore(false), void keepBest())}>
                Keep best in every group, delete the others
              </button>
            </div>
          )}
        </div>
        <div className="menu-wrap">
          <button disabled={!status.available} onClick={() => setMenu((v) => !v)}>
            Analyse now ▾
          </button>
          {menu && (
            <div className="menu right" onMouseLeave={() => setMenu(false)}>
              <button className="menu-item" onClick={() => (setMenu(false), window.picx.analyze({ kind: 'library' }, 'auto'))}>
                New and changed photos
              </button>
              <button className="menu-item" onClick={() => (setMenu(false), window.picx.analyze({ kind: 'library' }, 'regroup'))}>
                Regroup only (fast)
              </button>
              <button className="menu-item" onClick={() => (setMenu(false), window.picx.analyze({ kind: 'library' }, 'full'))}>
                Full re-analysis
              </button>
            </div>
          )}
        </div>
      </div>
      {empty ? (
        <div className="empty" data-testid="similar-empty">
          {empty}
        </div>
      ) : (
        <div className="similar">
          <div className="group-list" data-testid="group-list">
            {groups?.map((g) => (
              <button
                key={g.id}
                className={`group-card ${g.id === openGroupId ? 'active' : ''}`}
                onClick={() => openGroup(g.id)}
                data-testid="group-card"
              >
                <div className="mosaic">
                  {g.coverIds.map((id) => (
                    <img key={id} src={`picx://thumb/${id}`} alt="" />
                  ))}
                </div>
                <div className="gmeta">
                  <span>{g.size} photos</span>
                  <span className="date">{new Date(g.takenAt).toLocaleDateString()}</span>
                  {g.edited && <span className="badge">edited</span>}
                  {!g.needsReview && <span className="badge ok">done</span>}
                </div>
              </button>
            ))}
            {groups && total > groups.length && (
              <button className="ghost more" onClick={() => setLimit((l) => l + PAGE)} data-testid="more-groups">
                Show {Math.min(PAGE, total - groups.length)} more of {(total - groups.length).toLocaleString()}
              </button>
            )}
          </div>
          {detail && <GroupReview group={detail} startId={from?.itemId} onNext={next} onAccepted={from ? back : next} onChanged={refresh} onKeepBest={() => void keepBest(detail.id)} />}
        </div>
      )}
      {trashing && (
        <TrashDialog
          ids={trashing.ids}
          title={trashing.title}
          note={trashing.note}
          onDone={(r) => {
            setTrashing(null)
            refresh()
            if (r) trashing.then?.()
          }}
        />
      )}
      {nothing && (
        <Confirm title="Nothing to delete" confirmLabel="OK" onConfirm={() => setNothing(false)} onCancel={() => setNothing(false)}>
          <p>Every group already has only its best photo and the ones you marked Keep.</p>
        </Confirm>
      )}
    </div>
  )
}
