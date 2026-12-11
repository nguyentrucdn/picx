import { useEffect, useRef, useState } from 'react'
import type { MediaItem } from '@shared/types'

/** Choose a video (or, with kind 'photo', a photo: found by name or by what is in it) from the library. */
export function VideoPicker(props: {
  onPick(m: MediaItem): void
  onClose(): void
  kind?: 'video' | 'photo'
  title?: string
}): React.JSX.Element {
  const kind = props.kind ?? 'video'
  const ref = useRef<HTMLDialogElement>(null)
  const [list, setList] = useState<MediaItem[] | null>(null)
  const [text, setText] = useState('')
  useEffect(() => ref.current?.showModal(), [])
  useEffect(() => {
    let live = true
    const t = text.trim()
    void (async () => {
      // photos: also what is in them ("sky", "sunset"), when search by content is set up
      const found =
        kind === 'photo' && t
          ? await window.picx.searchContent(t).catch(() => ({ token: null }))
          : { token: null }
      const l = await window.picx.queryMedia(
        { sort: 'taken_desc', kind, text: t || undefined, search: found.token ?? undefined },
        0,
        200
      )
      if (live) setList(l)
    })()
    return () => {
      live = false
    }
  }, [text, kind])
  return (
    <dialog
      ref={ref}
      className="confirm video-picker"
      onCancel={props.onClose}
      onClose={props.onClose}
    >
      <h3 style={{ margin: 0 }}>{props.title ?? 'Add a video'}</h3>
      <input
        type="search"
        placeholder={kind === 'photo' ? 'Search, e.g. sky or sunset' : 'Search by name'}
        aria-label={kind === 'photo' ? 'Search photos' : 'Search videos'}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="video-picker-list">
        {list?.length === 0 && (
          <p className="muted">{kind === 'photo' ? 'No photos found.' : 'No videos found.'}</p>
        )}
        {list?.map((m) => (
          <button key={m.id} title={m.name} onClick={() => props.onPick(m)}>
            <img
              src={`picx://thumb/${m.id}`}
              alt=""
              loading="lazy"
              onError={(e) => (e.currentTarget.style.visibility = 'hidden')}
            />
            <span>{m.name}</span>
          </button>
        ))}
      </div>
      <div className="actions">
        <button onClick={props.onClose}>Cancel</button>
      </div>
    </dialog>
  )
}
