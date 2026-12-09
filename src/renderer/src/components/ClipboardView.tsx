import { useCallback, useEffect, useState } from 'react'
import type { AppSettings, ClipItem } from '@shared/types'
import { showMenu, type MenuAction } from '../lib/contextMenu'
import { useNote } from '../lib/useNote'
import { errorText, useApp } from '../store'
import { Confirm } from './Confirm'
import { Toggle } from './SettingsView'

/** As shown: with its edits (each edit a new address, so the window doesn't show an old one). */
const clipUrl = (c: ClipItem): string => `picx://clip/${c.id}?v=${c.editVersion ?? 0}`

/** When it was copied: the time, with the day if not today. */
const copiedAt = (at: number): string => {
  const d = new Date(at)
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return d.toDateString() === new Date().toDateString()
    ? time
    : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`
}

const ago = (at: number): string => {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000))
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`
  return new Date(at).toLocaleDateString()
}

/** The last pictures copied to the clipboard, anywhere: to save to the library, copy again, edit or send to the phone. */
export function ClipboardView(): React.JSX.Element {
  const [items, setItems] = useState<ClipItem[]>([])
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [note, showNote] = useNote()
  const [offerSync, setOfferSync] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [big, setBig] = useState<string | null>(null)
  const [deletingAll, setDeletingAll] = useState(false)
  const [, tick] = useState(0)

  useEffect(() => {
    const load = (): void => void window.picx.clipItems().then(setItems)
    load()
    void window.picx.getSettings().then(setSettings)
    const t = setInterval(() => tick((n) => n + 1), 30_000) // "… min ago"
    const off = window.picx.onClipItems(load)
    return () => {
      off()
      clearInterval(t)
    }
  }, [])

  const run = useCallback(
    async (id: string, what: () => Promise<unknown>, failed: string): Promise<void> => {
      setBusy(id)
      try {
        await what()
      } catch (e) {
        showNote(`${failed} ${errorText(e)}`)
      } finally {
        setBusy(null)
      }
    },
    [showNote]
  )

  const act = {
    copy: (c: ClipItem) =>
      run(
        c.id,
        () => window.picx.clipCopy(c.id).then(() => showNote('Copied')),
        'It couldn’t be copied.'
      ),
    save: (c: ClipItem) =>
      run(
        c.id,
        () =>
          window.picx
            .clipSave(c.id)
            .then(() => showNote('Saved to your library, in picx Clipboard')),
        'It couldn’t be saved.'
      ),
    show: (c: ClipItem) => c.savedId != null && void useApp.getState().showMedia(c.savedId),
    edit: (c: ClipItem) => useApp.setState({ editingClip: c }),
    send: (c: ClipItem) =>
      run(
        c.id,
        async () => {
          const r = await window.picx.clipSend(c.id)
          setOfferSync(r === 'off')
          if (r === 'waiting') showNote('Saved, and waiting for your phone')
        },
        'It couldn’t be sent.'
      ),
    remove: (c: ClipItem) => void window.picx.clipRemove(c.id)
  }
  const menu = (c: ClipItem): void =>
    void showMenu([
      { label: 'Copy', run: () => void act.copy(c) },
      c.savedId != null
        ? { label: 'Show in library', run: () => act.show(c) }
        : { label: 'Save to library', run: () => void act.save(c) },
      { label: 'Edit', run: () => act.edit(c) },
      { label: 'Send to phone', run: () => void act.send(c) },
      'separator',
      { label: 'Delete', run: () => act.remove(c) }
    ] satisfies MenuAction[])

  const toggle = async (on: boolean): Promise<void> => {
    setSettings((s) => s && { ...s, keepClipboard: on })
    setSettings(await window.picx.updateSettings({ keepClipboard: on }))
  }
  const on = settings?.keepClipboard ?? false

  return (
    <div className="main clipboard-view">
      <div className="toolbar">
        <h1 className="title">Clipboard</h1>
        {settings && (
          <Toggle
            label="Keep pictures I copy"
            checked={on}
            onChange={(v) => void toggle(v)}
            testId="set-keep-clipboard"
          />
        )}
        <span className="spacer" />
        {items.length > 0 && (
          <button className="danger" onClick={() => setDeletingAll(true)}>
            Delete all
          </button>
        )}
      </div>
      {settings && !on && (
        <p className="muted clip-intro" data-testid="clip-off">
          When this is on, the last 10 pictures you copy anywhere (screenshots, pictures from
          websites) wait here while picx is open, to save to your library, copy again, edit or send
          to your phone. Text, files and anything password managers mark as private are never kept.
        </p>
      )}
      {on && !items.length && (
        <p className="muted clip-intro">Copy a picture anywhere and it appears here.</p>
      )}
      <div className="clip-grid">
        {items.map((c) => (
          <figure
            key={c.id}
            className={`clip-card ${busy === c.id ? 'busy' : ''}`}
            data-testid="clip-card"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Delete' || e.key === 'Backspace') {
                e.preventDefault()
                act.remove(c)
              }
            }}
            onContextMenu={(e) => {
              e.preventDefault()
              menu(c)
            }}
          >
            <img src={clipUrl(c)} alt="" onClick={() => setBig(clipUrl(c))} />
            <figcaption>
              <span>
                {c.width} × {c.height}
              </span>
              <span className="muted" title={new Date(c.at).toLocaleString()}>
                Copied {copiedAt(c.at)} · {ago(c.at)}
              </span>
            </figcaption>
            <div className="clip-actions">
              {c.savedId != null ? (
                <button onClick={() => act.show(c)}>Show in library</button>
              ) : (
                <button onClick={() => void act.save(c)}>Save to library</button>
              )}
              <button onClick={() => void act.copy(c)}>Copy</button>
              <button onClick={() => act.edit(c)}>Edit</button>
              <button onClick={() => void act.send(c)}>Send to phone</button>
              <button
                className="danger"
                title="Delete from this page (Delete); a copy saved to your library stays"
                onClick={() => act.remove(c)}
              >
                Delete
              </button>
            </div>
          </figure>
        ))}
      </div>
      {offerSync && (
        <div className="clip-offer" role="status">
          Send to phone is off: turn it on to send pictures to your iPhone.
          <button onClick={() => useApp.getState().setView('sync')}>Open Send to phone</button>
          <button className="ghost" aria-label="Close" onClick={() => setOfferSync(false)}>
            ✕
          </button>
        </div>
      )}
      {note && (
        <div className="viewer-note app-note" role="status">
          {note}
        </div>
      )}
      {deletingAll && (
        <Confirm
          title={`Delete all ${items.length} pictures from this page?`}
          confirmLabel="Delete all"
          danger
          onCancel={() => setDeletingAll(false)}
          onConfirm={() => {
            setDeletingAll(false)
            void window.picx.clipClear()
          }}
        >
          <p>Copies you saved to your library stay there.</p>
        </Confirm>
      )}
      {big && (
        <div className="clip-big" onClick={() => setBig(null)} role="dialog" aria-label="Picture">
          <img src={big} alt="" />
        </div>
      )}
    </div>
  )
}
