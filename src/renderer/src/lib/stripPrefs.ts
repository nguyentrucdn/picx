/** Where the viewer's folder strip sits, remembered on this computer. */
export type StripDock = 'left' | 'right' | 'top' | 'bottom'
export interface StripPrefs {
  dock: StripDock
  collapsed: boolean
}

export const DEFAULT_STRIP: StripPrefs = { dock: 'bottom', collapsed: false }
const KEY = 'picx.strip'
const DOCKS: StripDock[] = ['left', 'right', 'top', 'bottom']

export function parseStripPrefs(raw: string | null): StripPrefs {
  let o: Record<string, unknown> = {}
  try {
    const v = raw ? JSON.parse(raw) : null
    if (v && typeof v === 'object') o = v
  } catch {
    // malformed: defaults
  }
  return {
    dock: DOCKS.includes(o.dock as StripDock) ? (o.dock as StripDock) : DEFAULT_STRIP.dock,
    collapsed: typeof o.collapsed === 'boolean' ? o.collapsed : DEFAULT_STRIP.collapsed
  }
}

export const loadStripPrefs = (): StripPrefs => parseStripPrefs(localStorage.getItem(KEY))
export const saveStripPrefs = (p: StripPrefs): void => localStorage.setItem(KEY, JSON.stringify(p))
