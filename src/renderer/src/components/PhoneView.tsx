import { useState } from 'react'
import type { PhoneKind, PhoneRemovalResult, PhoneStatus } from '@shared/types'
import { usePhones } from '../lib/hooks'
import { errorText, folderQuery, useApp } from '../store'
import { PhoneRemoveDialog } from './PhoneRemoveDialog'

const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString()} ${n === 1 ? one : many}`

/** One short line for the sidebar. */
export function phoneLine(p: PhoneStatus): string {
  switch (p.state) {
    case 'locked':
      return 'Unlock to continue'
    case 'untrusted':
      return p.kind === 'iphone' ? 'Tap Trust on the iPhone' : 'Allow access on the phone'
    case 'needs-archive':
      return 'Choose a folder'
    case 'archive-unavailable':
      return 'Folder not available'
    case 'checking':
      return 'Checking for new photos…'
    case 'copying':
      return `Copying ${p.done.toLocaleString()} of ${p.total.toLocaleString()}…`
    default:
      return p.error ? 'Copy stopped' : 'Up to date'
  }
}

function explain(r: PhoneRemovalResult, kind: PhoneKind): string {
  const changed = r.skipped.filter((s) => s.reason === 'changed').length
  const gone = r.skipped.filter((s) => s.reason === 'gone').length
  const failed = r.skipped.filter((s) => s.reason === 'failed').length
  return [
    `Removed ${plural(r.removed, 'photo')} from the phone.`,
    changed && `${plural(changed, 'photo')} kept: the phone now has a different photo under that name.`,
    gone && `${plural(gone, 'photo was', 'photos were')} already deleted on the phone.`,
    failed &&
      `${plural(failed, 'photo')} could not be removed: the phone was locked, disconnected or refused.${kind === 'iphone' ? ' If iCloud Photos is on, the iPhone does not allow removing photos over the cable.' : ''}`
  ]
    .filter(Boolean)
    .join(' ')
}

/** A connected phone: copying progress, where its photos are kept, and photos to remove from it. */
export function PhoneView(props: { onLibraryChanged(): void }): React.JSX.Element {
  const phoneId = useApp((s) => s.phoneId)
  const showGrid = useApp((s) => s.showGrid)
  const phones = usePhones()
  const p = phones.find((x) => x.id === phoneId)
  const [error, setError] = useState<string | null>(null)
  const [removing, setRemoving] = useState(false)
  const [result, setResult] = useState<string | null>(null)

  if (!p)
    return (
      <div className="main phone-screen">
        <div className="empty">The phone was disconnected. Plug it in again to continue; photos already copied stay in their folder.</div>
      </div>
    )

  const choose = async (path: string | null): Promise<void> => {
    setError(null)
    try {
      if (await window.picx.setPhoneArchive(p.id, path)) props.onLibraryChanged()
    } catch (e) {
      setError(errorText(e))
    }
  }

  const showArchive = async (): Promise<void> => {
    const folder = (await window.picx.listFolders()).find((f) => p.archivePath === f.path || p.archivePath?.startsWith(f.path + '/') || p.archivePath?.startsWith(f.path + '\\'))
    if (folder && p.archivePath) showGrid(folderQuery(folder.id, p.archivePath.endsWith('/') ? p.archivePath : `${p.archivePath}/`, true), p.name, 'folders')
  }

  return (
    <div className="main phone-screen" data-testid="phone-screen">
      <div className="toolbar">
        <h1>📱 {p.name}</h1>
      </div>
      <div className="phone-body">
        {p.state === 'locked' && <div className="phone-state">{p.kind === 'iphone' ? 'Unlock your iPhone to continue' : 'Unlock your phone to continue. If it is unlocked, set its USB option to PTP (Transfer photos).'}</div>}
        {p.state === 'untrusted' && <div className="phone-state">{p.kind === 'iphone' ? 'Unlock your iPhone and tap Trust, then enter your passcode.' : 'Unlock your phone and set its USB option to PTP (Transfer photos).'}</div>}
        {p.state === 'needs-archive' && (
          <div className="phone-state">
            <p>Where should picx keep the photos from {p.name}? They are copied there as ordinary files, one folder per month.</p>
            <p className="path">{p.suggestedArchive}</p>
            <div className="row">
              <button className="primary" onClick={() => void choose(p.suggestedArchive)}>
                Use this folder
              </button>
              <button onClick={() => void choose(null)}>Choose another folder…</button>
            </div>
          </div>
        )}
        {p.state === 'archive-unavailable' && (
          <div className="phone-state">
            <p>Archive folder not available — reconnect the drive or choose a new folder</p>
            <p className="path">{p.archivePath}</p>
            <button onClick={() => void choose(null)}>Choose a new folder…</button>
          </div>
        )}
        {p.state === 'checking' && <div className="phone-state">Checking for new photos…</div>}
        {p.state === 'copying' && (
          <div className="phone-state">
            <p data-testid="phone-progress">
              Copying {p.done.toLocaleString()} of {p.total.toLocaleString()}…
            </p>
            <progress max={p.total} value={p.done} />
          </div>
        )}
        {p.state === 'ready' && (
          <div className="phone-state">
            <p data-testid="phone-ready">{p.error ? `Copying stopped: ${p.error}. It continues the next time the phone is connected.` : 'Up to date.'}</p>
            <p>
              Photos are kept in <span className="path">{p.archivePath}</span>{' '}
              <button className="ghost" onClick={() => void showArchive()}>
                Show photos
              </button>
            </p>
          </div>
        )}
        {error && <div className="error">{error}</div>}

        {p.pendingRemovals > 0 && (
          <div className="banner phone-banner" data-testid="phone-removals">
            <span>{plural(p.pendingRemovals, 'photo')} you removed in picx {p.pendingRemovals === 1 ? 'is' : 'are'} still on the phone</span>
            <button className="primary danger-bg" disabled={p.state === 'locked' || p.state === 'untrusted'} onClick={() => setRemoving(true)}>
              Remove from phone
            </button>
          </div>
        )}
        {p.stranded > 0 && (
          <div className="banner" data-testid="phone-stranded">
            <span>{plural(p.stranded, 'photo')} on the phone {p.stranded === 1 ? 'is' : 'are'} no longer in the archive</span>
            <button onClick={() => void window.picx.copyAgain(p.id)}>Copy again</button>
          </div>
        )}
        {result && (
          <div className="phone-result" data-testid="phone-result">
            {result}
          </div>
        )}
      </div>
      {removing && (
        <PhoneRemoveDialog
          phone={p}
          onCancel={() => setRemoving(false)}
          onDone={(r) => {
            setRemoving(false)
            setResult(explain(r, p.kind))
          }}
        />
      )}
    </div>
  )
}
