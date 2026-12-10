import { useEffect, useState } from 'react'
import { DEFAULT_EDITS, type EditParams, type StyleEdit } from '@shared/edits'
import { BUILTIN_STYLES, type ModelInfo } from '@shared/models'
import { EditRenderer } from './renderer'
import { styledUrl } from './styled'

const TILE = 96

/** Small pictures of the photo with each built-in effect, made once per photo with one offscreen renderer. */
function useBuiltinTiles(source: ImageBitmap | null): Record<string, string> {
  const [tiles, setTiles] = useState<Record<string, string>>({})
  useEffect(() => {
    if (!source) return
    let alive = true
    void (async () => {
      const s = Math.min(1, (TILE * 2) / Math.max(source.width, source.height))
      const w = Math.max(1, Math.round(source.width * s))
      const h = Math.max(1, Math.round(source.height * s))
      const small = await createImageBitmap(source, {
        resizeWidth: w,
        resizeHeight: h,
        resizeQuality: 'high'
      })
      const canvas = new OffscreenCanvas(w, h)
      const r = new EditRenderer(canvas)
      const out: Record<string, string> = {}
      try {
        r.setSource(small, w, h)
        for (const b of [{ id: 'none' }, ...BUILTIN_STYLES]) {
          r.render(
            { ...DEFAULT_EDITS, style: b.id === 'none' ? null : { id: b.id, strength: 100 } },
            w,
            h
          )
          out[b.id] = URL.createObjectURL(
            await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 })
          )
        }
      } finally {
        r.dispose()
        small.close()
      }
      if (alive) setTiles(out)
      else Object.values(out).forEach(URL.revokeObjectURL)
    })().catch(() => undefined)
    return () => {
      alive = false
    }
  }, [source])
  useEffect(() => () => Object.values(tiles).forEach(URL.revokeObjectURL), [tiles])
  return tiles
}

/**
 * Pictures of the photo in each downloaded AI style, asked for one at a time, so a style the user picks never waits
 * behind many tiles.
 */
function useModelTiles(
  target: string | null,
  models: ModelInfo[]
): Record<string, string | { error: string }> {
  const [tiles, setTiles] = useState<Record<string, string | { error: string }>>({})
  const ids = models.map((m) => m.entry.id).join(',')
  useEffect(() => {
    if (!target) return
    let alive = true
    void (async () => {
      for (const m of models) {
        if (!alive) return
        try {
          const res = await fetch(styledUrl(target, { id: m.entry.id, strength: 100 }))
          if (!res.ok) throw new Error((await res.text()) || `Error ${res.status}`)
          const url = URL.createObjectURL(await res.blob())
          if (alive) setTiles((t) => ({ ...t, [m.entry.id]: url }))
        } catch (err) {
          if (alive)
            setTiles((t) => ({
              ...t,
              [m.entry.id]: { error: err instanceof Error ? err.message : String(err) }
            }))
        }
      }
    })()
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, ids])
  return tiles
}

export function StylesPanel(props: {
  params: EditParams
  source: ImageBitmap | null
  target: string | null
  models: ModelInfo[]
  /** A new step in the history; `key` merges steps (a slider drag). */
  onChange(p: EditParams, key?: string): void
  onCommit(): void
  onMore(): void
}): React.JSX.Element {
  const { params, models } = props
  const ready = models.filter(
    (m) => m.listed && m.supported && m.state.kind === 'ready' && m.entry.use === 'style'
  )
  const plain = ready.filter((m) => !m.entry.recipe.styleImage)
  const own = ready.filter((m) => m.entry.recipe.styleImage)
  const builtins = useBuiltinTiles(props.source)
  const aiTiles = useModelTiles(props.target, plain)
  const choose = (style: StyleEdit | null): void => props.onChange({ ...params, style })
  const pick = (id: string): void =>
    choose({ id, strength: params.style ? params.style.strength : 100 })
  const groups = [...new Set(plain.map((m) => m.entry.group))]
  const ownStyle = async (id: string): Promise<void> => {
    const ref = await window.picx.pickStylePicture()
    if (ref) choose({ id, strength: params.style?.strength ?? 100, ref })
  }

  const tile = (
    id: string,
    name: string,
    img: string | { error: string } | undefined,
    onClick: () => void
  ): React.JSX.Element => (
    <button
      key={id}
      className={`style-tile ${(params.style?.id ?? 'none') === id ? 'on' : ''}`}
      data-testid="style-tile"
      onClick={onClick}
      title={typeof img === 'object' ? img.error : name}
    >
      {typeof img === 'string' ? (
        <img src={img} alt="" />
      ) : (
        <span className="style-tile-wait">{img ? '!' : ''}</span>
      )}
      <span className="style-tile-name">{name}</span>
    </button>
  )

  return (
    <section className="styles-panel">
      <div className="style-tiles">
        {tile('none', 'None', builtins.none, () => choose(null))}
        {BUILTIN_STYLES.map((b) => tile(b.id, b.name, builtins[b.id], () => pick(b.id)))}
      </div>
      {groups.map((g) => (
        <div key={g}>
          <h4>{g}</h4>
          <div className="style-tiles">
            {plain
              .filter((m) => m.entry.group === g)
              .map((m) =>
                tile(m.entry.id, m.entry.name, aiTiles[m.entry.id], () => pick(m.entry.id))
              )}
          </div>
        </div>
      ))}
      {own.length > 0 && (
        <div className="style-tiles">
          {own.map((m) =>
            tile(m.entry.id, m.entry.name, undefined, () => void ownStyle(m.entry.id))
          )}
        </div>
      )}
      <div className="presets">
        {own[0] && <button onClick={() => void ownStyle(own[0].entry.id)}>Your own style…</button>}
        <button className="ghost" onClick={props.onMore}>
          More styles…
        </button>
      </div>
      {params.style && (
        <label className="slider">
          <span className="slider-label">Strength</span>
          <span className="slider-value">{params.style.strength}</span>
          <input
            type="range"
            aria-label="Strength"
            min={0}
            max={100}
            step={1}
            value={params.style.strength}
            onChange={(e) =>
              props.onChange(
                { ...params, style: { ...params.style!, strength: Number(e.target.value) } },
                'style-strength'
              )
            }
            onPointerUp={props.onCommit}
            onKeyUp={props.onCommit}
          />
        </label>
      )}
    </section>
  )
}
