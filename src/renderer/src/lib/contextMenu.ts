import type { MenuEntry } from '@shared/api'

/** Sent when a tile is right-clicked, once the selection is what the menu is for. */
export const TILE_MENU = 'picx:tile-menu'

/** Something a right-click menu offers; null where an entry doesn't apply. */
export type MenuAction =
  | { label: string; run?: () => void; enabled?: boolean; submenu?: MenuAction[] }
  | 'separator'
  | null

/** Show the system's own menu for these, and do what's chosen. Separators only ever fall between entries. */
export async function showMenu(actions: MenuAction[]): Promise<void> {
  const runs = new Map<string, () => void>()
  const entries = (list: MenuAction[]): MenuEntry[] => {
    const out: MenuEntry[] = []
    for (const a of list) {
      if (a == null) continue
      if (a === 'separator') {
        if (out.length && !('separator' in out[out.length - 1])) out.push({ separator: true })
        continue
      }
      const id = String(runs.size)
      runs.set(id, a.run ?? (() => undefined))
      out.push({ id, label: a.label, enabled: a.enabled, submenu: a.submenu && entries(a.submenu) })
    }
    if (out.length && 'separator' in out[out.length - 1]) out.pop()
    return out
  }
  const picked = await window.picx.popupMenu(entries(actions))
  if (picked != null) runs.get(picked)?.()
}
