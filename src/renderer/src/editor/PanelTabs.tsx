import { TABS, TAB_KEY, type EditorTab } from './editorTab'

export function PanelTabs(props: { tab: EditorTab; onTab(t: EditorTab): void }): React.JSX.Element {
  return (
    <div className="editor-tabs" role="tablist">
      {TABS.map(([id, label]) => (
        <button
          key={id}
          role="tab"
          aria-selected={props.tab === id}
          className={props.tab === id ? 'on' : ''}
          onClick={() => {
            localStorage.setItem(TAB_KEY, id)
            props.onTab(id)
          }}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
