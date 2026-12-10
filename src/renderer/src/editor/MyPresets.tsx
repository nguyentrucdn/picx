import { useEffect, useState } from 'react'
import { LOOK, sameLook, type Look } from '@shared/edits'
import type { UserPreset } from '@shared/types'

/** Looks the user saved under their own names. */
export function MyPresets(props: { look: Look; onChoose(look: Look): void }): React.JSX.Element {
  const [list, setList] = useState<UserPreset[]>([])
  const [name, setName] = useState<string | null>(null)
  useEffect(() => void window.picx.listPresets().then(setList), [])
  const save = async (next: UserPreset[]): Promise<void> =>
    setList(await window.picx.savePresets(next))
  const plain = LOOK.every((k) => props.look[k] === 0)

  return (
    <div className="presets my-presets">
      {list.map((p) => (
        <span key={p.name} className="my-preset">
          <button
            className={sameLook(p.look, props.look) ? 'on' : ''}
            onClick={() => props.onChoose(p.look)}
          >
            {p.name}
          </button>
          <button
            className="ghost small"
            aria-label={`Delete preset ${p.name}`}
            title="Delete this preset"
            onClick={() => void save(list.filter((x) => x !== p))}
          >
            ✕
          </button>
        </span>
      ))}
      {name == null ? (
        <button
          className="ghost"
          disabled={plain}
          title="Keep these light, colour and detail settings to use again"
          onClick={() => setName('')}
        >
          + Save as preset
        </button>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const n = name.trim()
            setName(null)
            // the same name replaces
            if (n)
              void save([
                ...list.filter((x) => x.name.toLowerCase() !== n.toLowerCase()),
                { name: n, look: props.look }
              ])
          }}
        >
          <input
            autoFocus
            placeholder="Preset name"
            maxLength={40}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => setName(null)}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return
              e.stopPropagation()
              setName(null)
            }}
          />
        </form>
      )}
    </div>
  )
}
