import { useState } from 'react'
import { errorText } from '../store'

/** Beside the content results: keep these words as a collection. */
export function SaveSearch(props: { text: string }): React.JSX.Element {
  const [name, setName] = useState<string | null>(null)
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [error, setError] = useState<string | null>(null)

  if (state === 'saved') return <small className="save-search">Saved in Collections</small>
  if (name == null)
    return (
      <button className="ghost small save-search" onClick={() => setName(props.text)}>
        Save as collection
      </button>
    )
  return (
    <form
      className="save-search"
      onSubmit={async (e) => {
        e.preventDefault()
        if (state === 'saving') return
        setState('saving')
        try {
          await window.picx.saveSearch(props.text, name)
          setState('saved')
        } catch (err) {
          setError(errorText(err))
          setState('idle')
        }
      }}
    >
      <input
        autoFocus
        placeholder="Collection name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => {
          e.stopPropagation() // not the grid's keys
          if (e.key === 'Escape') setName(null)
        }}
      />
      <button className="small" disabled={state === 'saving'}>
        Save
      </button>
      {error && <small className="error">{error}</small>}
    </form>
  )
}
