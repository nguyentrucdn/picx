import { useEffect, useState } from 'react'
import type { ModelInfo } from '@shared/models'
import { Confirm } from './Confirm'

const mb = (bytes: number): string => `${(bytes / 1024 ** 2).toFixed(1)} MB`

/** Settings › AI models: the catalog's models, grouped; tick to download, untick to delete. */
export function ModelsSettings(): React.JSX.Element {
  const [models, setModels] = useState<ModelInfo[] | null>(null)
  const [removing, setRemoving] = useState<{ m: ModelInfo; uses: number } | null>(null)
  useEffect(() => {
    const load = (): void => void window.picx.listModels().then(setModels)
    load()
    void window.picx.refreshModels().then(setModels)
    return window.picx.onModels(load)
  }, [])

  const remove = async (m: ModelInfo): Promise<void> => {
    const uses = m.state.kind === 'ready' ? await window.picx.modelUsage(m.entry.id) : 0
    if (uses > 0) setRemoving({ m, uses })
    else await window.picx.removeModel(m.entry.id)
  }
  const total = (models ?? [])
    .filter((m) => m.state.kind === 'ready')
    .reduce((n, m) => n + m.entry.bytes, 0)
  const groups = [...new Set((models ?? []).map((m) => m.entry.group))]

  return (
    <section className="models">
      <h2>AI models</h2>
      <p className="muted">
        Styles for the photo editor. These run on this computer. Your photos never leave it. Some
        are free for non-commercial use only, as their licence says.
      </p>
      <p className="muted" data-testid="models-total">
        Downloaded: {mb(total)}
      </p>
      {groups.map((g) => (
        <div key={g} className="model-group">
          <h3>{g}</h3>
          {models!
            .filter((m) => m.entry.group === g)
            .map((m) => (
              <ModelRow
                key={m.entry.id}
                m={m}
                onAdd={() => void window.picx.addModel(m.entry.id)}
                onRemove={() => void remove(m)}
              />
            ))}
        </div>
      ))}
      {removing && (
        <Confirm
          title={`Delete ${removing.m.entry.name}?`}
          confirmLabel="Delete"
          cancelLabel="Keep"
          danger
          onCancel={() => setRemoving(null)}
          onConfirm={async () => {
            const id = removing.m.entry.id
            setRemoving(null)
            await window.picx.removeModel(id)
          }}
        >
          {removing.uses === 1
            ? `1 photo uses ${removing.m.entry.name}. It'll show without it until you download it again.`
            : `${removing.uses} photos use ${removing.m.entry.name}. They'll show without it until you download it again.`}
        </Confirm>
      )}
    </section>
  )
}

function ModelRow(props: { m: ModelInfo; onAdd(): void; onRemove(): void }): React.JSX.Element {
  const { entry, state, listed, supported } = props.m
  const on = state.kind === 'ready' || state.kind === 'downloading'
  const link = (which: 'licence' | 'source', text: string): React.JSX.Element => (
    <a
      href={which === 'licence' ? entry.licenceUrl : entry.sourceUrl}
      onClick={(e) => {
        e.preventDefault()
        void window.picx.openModelLink(entry.id, which)
      }}
    >
      {text}
    </a>
  )
  return (
    <div className="model-row" data-testid="model-row">
      {listed ? (
        <img src={`picx://model-sample/${entry.id}`} alt="" />
      ) : (
        <div className="model-sample-none" />
      )}
      <div className="model-text">
        <div className="model-name">{entry.name}</div>
        {entry.note && <small>{entry.note}</small>}
        {listed ? (
          <small>
            {mb(entry.bytes)} · {link('licence', entry.licence)} · {link('source', 'Source')}
          </small>
        ) : (
          <small>No longer listed</small>
        )}
        {state.kind === 'downloading' && (
          <div className="model-progress">
            <progress max={1} value={state.fraction} />
            <small>{Math.round(state.fraction * 100)} %</small>
          </div>
        )}
        {state.kind === 'ready' && listed && <small>Downloaded</small>}
        {state.kind === 'failed' && (
          <small className="model-error">
            {state.reason}{' '}
            <button className="ghost small" onClick={props.onAdd}>
              Try again
            </button>
          </small>
        )}
        {listed && !supported && <small>Needs a newer picx</small>}
      </div>
      {(supported || !listed) && (
        <input
          type="checkbox"
          aria-label={entry.name}
          checked={on}
          onChange={(e) => (e.target.checked ? props.onAdd() : props.onRemove())}
        />
      )}
    </div>
  )
}
