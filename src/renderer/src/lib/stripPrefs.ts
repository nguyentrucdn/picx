import { parseSize } from './thumbPref'

/** Where the viewer's folder strip sits, remembered on this computer. */
export type StripDock = 'left' | 'right' | 'top' | 'bottom'
/** Thumbnail size in the strip, in pixels. */
export const STRIP_SIZE = { min: 50, max: 200, default: 84, step: 2 }

export interface StripPrefs {
  dock: StripDock
  collapsed: boolean
  size: number
}

export const DEFAULT_STRIP: StripPrefs = { dock: 'bottom', collapsed: false, size: STRIP_SIZE.default }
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
    collapsed: typeof o.collapsed === 'boolean' ? o.collapsed : DEFAULT_STRIP.collapsed,
    size: parseSize(o.size, STRIP_SIZE)
  }
}

export const loadStripPrefs = (): StripPrefs => parseStripPrefs(localStorage.getItem(KEY))
export const saveStripPrefs = (p: StripPrefs): void => localStorage.setItem(KEY, JSON.stringify(p))

/** The quick window's strip: its own preferences, hidden until asked for so a photo opens at once. */
const QUICK_KEY = 'picx.quickStrip'
export const loadQuickStrip = (): StripPrefs => {
  const raw = localStorage.getItem(QUICK_KEY)
  return raw ? parseStripPrefs(raw) : { ...DEFAULT_STRIP, collapsed: true }
}
export const saveQuickStrip = (p: StripPrefs): void => localStorage.setItem(QUICK_KEY, JSON.stringify(p))
