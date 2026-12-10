export type EditorTab = 'adjust' | 'styles' | 'areas' | 'crop' | 'retouch' | 'markup'

export const TABS: [EditorTab, string][] = [
  ['adjust', 'Adjust'],
  ['styles', 'Styles'],
  ['areas', 'Areas'],
  ['crop', 'Crop'],
  ['retouch', 'Retouch'],
  ['markup', 'Markup']
]
export const TAB_KEY = 'picx.editor.tab'

/** The tab the editor opens on: the last one used, except Crop (opening on it would start cropping). */
export function lastTab(): EditorTab {
  const t = localStorage.getItem(TAB_KEY)
  return TABS.some(([id]) => id === t) && t !== 'crop' ? (t as EditorTab) : 'adjust'
}
