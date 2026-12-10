import { memo } from 'react'
import { mirrorEdits, PRESET_LABELS, PRESETS, turnEdits, type EditParams } from '@shared/edits'
import {
  finishedSize,
  rearrange,
  total,
  VIDEO_LOOK,
  videoLook,
  type VideoClip,
  type VideoProject,
  type VideoText
} from '@shared/videoEdits'
import { fitAspect } from './cropMath'
import { Slider } from './Slider'
import type { Crop } from './VideoEditor'

const SPEEDS = [0.25, 0.5, 1, 1.5, 2, 4]
const COLORS = ['#ffffff', '#000000', '#ffcc00', '#ff3b30', '#34c759', '#0a84ff']
const SHAPES: [string, number | null][] = [
  ['Free', null],
  ['1:1', 1],
  ['16:9', 16 / 9],
  ['9:16', 9 / 16],
  ['4:3', 4 / 3],
  ['4:5', 4 / 5]
]
const NAMES: Record<(typeof VIDEO_LOOK)[number], string> = {
  exposure: 'Exposure',
  contrast: 'Contrast',
  highlights: 'Highlights',
  shadows: 'Shadows',
  whites: 'Whites',
  blacks: 'Blacks',
  temperature: 'Temperature',
  tint: 'Tint',
  vibrance: 'Vibrance',
  saturation: 'Saturation'
}

function Range(props: {
  label: string
  shown: string
  min: number
  max: number
  step: number
  value: number
  onChange(v: number): void
  onCommit(): void
}): React.JSX.Element {
  return (
    <label className="slider">
      <span className="slider-label">{props.label}</span>
      <span className="slider-value">{props.shown}</span>
      <input
        type="range"
        aria-label={props.label}
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
        onPointerUp={props.onCommit}
        onKeyUp={props.onCommit}
      />
    </label>
  )
}

export interface PanelProps {
  project: VideoProject
  /** The video being shown. */
  clip: VideoClip
  crop: Crop | null
  onCrop(c: Crop | null): void
  onChange(p: VideoProject, coalesce?: string): void
  onCommit(): void
  at(): number
  onAuto(): void
  onAddVideo(): void
  onAddMusic(): void
}

export const VideoPanel = memo(function VideoPanel(props: PanelProps) {
  const { project: p, clip, onChange, onCommit } = props
  const set = (patch: Partial<VideoProject>, key?: string): void =>
    onChange({ ...p, ...patch }, key)
  const edit = (edits: EditParams, key?: string): void =>
    set({ clips: p.clips.map((c) => (c.key === clip.key ? { ...c, edits } : c)) }, key)
  const text = (t: VideoText, patch: Partial<VideoText>, key?: string): void =>
    set(
      { texts: p.texts.map((x) => (x.key === t.key ? { ...x, ...patch } : x)) },
      key && `${key}-${t.key}`
    )
  const e = clip.edits
  const out = finishedSize({ ...p, side: null, maxMB: null })
  const full = Math.min(out.width, out.height)
  const size = finishedSize(p)
  const frame = e.rotate90 % 2 ? clip.height / clip.width : clip.width / clip.height
  const many = p.clips.length > 1
  const which = many ? <p className="muted tool-hint">Changes {clip.name}</p> : null
  const all = total(p)

  return (
    <aside className="editor-panel video-panel">
      <section>
        <h4>Videos</h4>
        {many && (
          <ol className="video-clips">
            {p.clips.map((c, i) => {
              const order = p.clips.map((_, k) => k)
              const swap = (d: -1 | 1): void => {
                ;[order[i], order[i + d]] = [order[i + d], order[i]]
                onChange(rearrange(p, order))
              }
              return (
                <li key={c.key} className={c.key === clip.key ? 'on' : ''} data-testid="clip">
                  <span title={c.name}>{c.name}</span>
                  <button
                    className="ghost small"
                    aria-label={`Move ${c.name} earlier`}
                    disabled={i === 0}
                    onClick={() => swap(-1)}
                  >
                    ↑
                  </button>
                  <button
                    className="ghost small"
                    aria-label={`Move ${c.name} later`}
                    disabled={i === p.clips.length - 1}
                    onClick={() => swap(1)}
                  >
                    ↓
                  </button>
                  <button
                    className="ghost small"
                    aria-label={`Remove ${c.name}`}
                    onClick={() =>
                      onChange(
                        rearrange(
                          p,
                          order.filter((k) => k !== i)
                        )
                      )
                    }
                  >
                    ✕
                  </button>
                </li>
              )
            })}
          </ol>
        )}
        <button className="ghost" onClick={props.onAddVideo}>
          + Add a video
        </button>
      </section>

      <section>
        <h4>Speed</h4>
        <div className="presets">
          {SPEEDS.map((s) => (
            <button key={s} className={p.speed === s ? 'on' : ''} onClick={() => set({ speed: s })}>
              {s}×
            </button>
          ))}
        </div>
      </section>

      <section>
        <h4>Sound and fades</h4>
        <div className="presets">
          <button
            className={p.mute ? 'on' : ''}
            aria-pressed={p.mute}
            onClick={() => set({ mute: !p.mute })}
          >
            {p.mute ? '🔇 Muted' : '🔊 Sound on'}
          </button>
        </div>
        {!p.mute && (
          <Range
            label="Volume"
            shown={`${Math.round(p.volume * 100)}%`}
            min={0}
            max={2}
            step={0.05}
            value={p.volume}
            onChange={(v) => set({ volume: v }, 'volume')}
            onCommit={onCommit}
          />
        )}
        <Range
          label="Fade in"
          shown={p.fadeIn ? `${p.fadeIn / 1000} s` : 'Off'}
          min={0}
          max={3000}
          step={250}
          value={p.fadeIn}
          onChange={(v) => set({ fadeIn: v }, 'fadeIn')}
          onCommit={onCommit}
        />
        <Range
          label="Fade out"
          shown={p.fadeOut ? `${p.fadeOut / 1000} s` : 'Off'}
          min={0}
          max={3000}
          step={250}
          value={p.fadeOut}
          onChange={(v) => set({ fadeOut: v }, 'fadeOut')}
          onCommit={onCommit}
        />
        {p.music ? (
          <>
            <div className="video-row">
              <span title={p.music.name}>♪ {p.music.name}</span>
              <button
                className="ghost small"
                aria-label="Remove music"
                onClick={() => set({ music: null })}
              >
                ✕
              </button>
            </div>
            <Range
              label="Music volume"
              shown={`${Math.round(p.music.volume * 100)}%`}
              min={0}
              max={1}
              step={0.05}
              value={p.music.volume}
              onChange={(v) => set({ music: { ...p.music!, volume: v } }, 'music')}
              onCommit={onCommit}
            />
          </>
        ) : (
          <button className="ghost" onClick={props.onAddMusic}>
            + Add music
          </button>
        )}
      </section>

      <section>
        <h4>Text</h4>
        {p.texts.map((t) => (
          <div key={t.key} className="video-text-tools" data-testid="text-tools">
            <div className="video-row">
              <textarea
                aria-label="Text"
                rows={2}
                maxLength={300}
                value={t.text}
                onChange={(ev) => text(t, { text: ev.target.value }, 'text')}
                onBlur={onCommit}
              />
              <button
                className="ghost small"
                aria-label="Remove text"
                onClick={() => set({ texts: p.texts.filter((x) => x.key !== t.key) })}
              >
                ✕
              </button>
            </div>
            <div className="swatches">
              {COLORS.map((c) => (
                <button
                  key={c}
                  aria-label={`Colour ${c}`}
                  className={t.color === c ? 'on' : ''}
                  style={{ background: c }}
                  onClick={() => text(t, { color: c })}
                />
              ))}
            </div>
            <Range
              label="Text size"
              shown=""
              min={0.03}
              max={0.25}
              step={0.005}
              value={t.size}
              onChange={(v) => text(t, { size: v }, 'size')}
              onCommit={onCommit}
            />
            <div className="presets">
              <button
                title="Show this text from where the line is"
                onClick={() => props.at() < t.end - 100 && text(t, { start: props.at() })}
              >
                From here
              </button>
              <button
                title="Show this text up to where the line is"
                onClick={() => props.at() > t.start + 100 && text(t, { end: props.at() })}
              >
                Until here
              </button>
            </div>
          </div>
        ))}
        <button
          className="ghost"
          onClick={() => {
            const start = Math.min(props.at(), Math.max(0, all - 500))
            set({
              texts: [
                ...p.texts,
                {
                  key: crypto.randomUUID(),
                  text: 'Your text',
                  color: '#ffffff',
                  size: 0.08,
                  x: 0.5,
                  y: 0.85,
                  start,
                  end: Math.min(all, start + 4000)
                }
              ]
            })
          }}
        >
          + Add text
        </button>
        {p.texts.length > 0 && (
          <p className="muted tool-hint">Drag a text on the video to move it.</p>
        )}
      </section>

      <section>
        <h4>Picture</h4>
        {which}
        <div className="geo-row">
          <button
            className={props.crop ? 'on' : ''}
            onClick={() => {
              if (!props.crop)
                return props.onCrop({ rect: e.crop ?? { x: 0, y: 0, w: 1, h: 1 }, aspect: null })
              const r = props.crop.rect
              edit({
                ...e,
                crop: r.x < 0.002 && r.y < 0.002 && r.w > 0.996 && r.h > 0.996 ? null : r
              })
              props.onCrop(null)
            }}
          >
            {props.crop ? 'Apply crop' : 'Crop'}
          </button>
          <button
            aria-label="Rotate left"
            onClick={() => (props.onCrop(null), edit(turnEdits(e, -1)))}
          >
            ⟲ Left
          </button>
          <button
            aria-label="Rotate right"
            onClick={() => (props.onCrop(null), edit(turnEdits(e, 1)))}
          >
            ⟳ Right
          </button>
          <button
            className={e.flipH ? 'on' : ''}
            onClick={() => (props.onCrop(null), edit(mirrorEdits(e)))}
          >
            Flip ↔
          </button>
        </div>
        {props.crop && (
          <div className="presets">
            {SHAPES.map(([label, a]) => (
              <button
                key={label}
                className={props.crop!.aspect === a ? 'on' : ''}
                onClick={() =>
                  props.onCrop({
                    rect: a ? fitAspect({ x: 0, y: 0, w: 1, h: 1 }, a, frame) : props.crop!.rect,
                    aspect: a
                  })
                }
              >
                {label}
              </button>
            ))}
            <button
              onClick={() => props.onCrop({ rect: { x: 0, y: 0, w: 1, h: 1 }, aspect: null })}
            >
              Reset
            </button>
          </div>
        )}
        <Slider
          name="straighten"
          label="Straighten"
          value={e.straighten}
          step={0.1}
          onChange={(v) => edit({ ...e, straighten: v }, 'straighten')}
          onCommit={onCommit}
        />
      </section>

      <section>
        <h4>Light and colour</h4>
        {which}
        <div className="presets">
          <button onClick={props.onAuto} title="Judged from the picture showing now">
            ✨ Auto
          </button>
          {Object.keys(PRESETS).map((id) => (
            <button
              key={id}
              className={e.preset === id ? 'on' : ''}
              onClick={() =>
                edit({
                  ...e,
                  ...videoLook(e.preset === id ? {} : PRESETS[id]),
                  preset: e.preset === id ? null : id
                })
              }
            >
              {PRESET_LABELS[id]}
            </button>
          ))}
        </div>
        {VIDEO_LOOK.map((k) => (
          <Slider
            key={k}
            name={k}
            label={NAMES[k]}
            value={e[k]}
            onChange={(v) => edit({ ...e, [k]: v, preset: null }, k)}
            onCommit={onCommit}
          />
        ))}
        {many && (
          <button
            className="ghost"
            onClick={() =>
              set({
                clips: p.clips.map((c) => ({
                  ...c,
                  edits: { ...c.edits, ...videoLook(e), preset: e.preset }
                }))
              })
            }
          >
            Use on every video
          </button>
        )}
      </section>

      <section>
        <h4>Size</h4>
        <label className="video-row">
          <span>Picture</span>
          <select
            aria-label="Picture size"
            value={p.side ?? ''}
            onChange={(ev) => set({ side: ev.target.value ? Number(ev.target.value) : null })}
          >
            <option value="">Original</option>
            {[2160, 1440, 1080, 720, 480]
              .filter((s) => s < full)
              .map((s) => (
                <option key={s} value={s}>
                  {s === 2160 ? '4K' : `${s}p`}
                </option>
              ))}
          </select>
        </label>
        <label className="video-row">
          <span>File</span>
          <select
            aria-label="File size"
            value={p.maxMB ?? ''}
            onChange={(ev) => set({ maxMB: ev.target.value ? Number(ev.target.value) : null })}
          >
            <option value="">Best quality</option>
            {[10, 25, 50, 100, 250, 500, 1000].map((m) => (
              <option key={m} value={m}>
                Under {m >= 1000 ? `${m / 1000} GB` : `${m} MB`}
              </option>
            ))}
          </select>
        </label>
        <p className="muted tool-hint" data-testid="video-size">
          {size.width} × {size.height}
        </p>
      </section>
    </aside>
  )
})
