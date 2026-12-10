import { useEffect, useRef, useState } from 'react'
import type { MediaItem } from '@shared/types'

/** Choose a video from the library. */
export function VideoPicker(props: {
  onPick(m: MediaItem): void
  onClose(): void
}): React.JSX.Element {
  const ref = useRef<HTMLDialogElement>(null)
  const [list, setList] = useState<MediaItem[] | null>(null)
  const [text, setText] = useState('')
  useEffect(() => ref.current?.showModal(), [])
  useEffect(() => {
    let live = true
    void window.picx
      .queryMedia({ sort: 'taken_desc', kind: 'video', text: text.trim() || undefined }, 0, 200)
      .then((l) => live && setList(l))
    return () => {
      live = false
    }
  }, [text])
  return (
    <dialog
      ref={ref}
      className="confirm video-picker"
      onCancel={props.onClose}
      onClose={props.onClose}
    >
      <h3 style={{ margin: 0 }}>Add a video</h3>
      <input
        type="search"
        placeholder="Search by name"
        aria-label="Search videos"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="video-picker-list">
        {list?.length === 0 && <p className="muted">No videos found.</p>}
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
