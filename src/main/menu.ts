import { app, BrowserWindow, Menu, type MenuItemConstructorOptions } from 'electron'
import type { MenuEntry } from '@shared/api'

/**
 * End-to-end tests set this in the main process (the system's menus can't be clicked from a test): the menu
 * answers the entry `pick` names, as "Label" or "Menu › Label", and says what it would have shown in the same way.
 */
type TestMenu = { pick: string | null; shown?: string[] }

/** Every entry that can be chosen, by its place: "Label", or "Menu › Label" in a submenu. */
function byPlace(items: MenuEntry[], above = ''): [string, string | null][] {
  return items.flatMap((i): [string, string | null][] => {
    if ('separator' in i) return []
    const place = above + i.label
    return i.submenu
      ? byPlace(i.submenu, `${place} › `)
      : [[place, i.enabled === false ? null : i.id]]
  })
}

/** Show the system's own menu where the pointer is; resolves with the id of what was chosen, or null once it closes without. */
export function popupMenu(items: MenuEntry[]): Promise<string | null> {
  const test = app.isPackaged ? undefined : (globalThis as { picxTestMenu?: TestMenu }).picxTestMenu
  if (test) {
    const places = byPlace(items)
    test.shown = places.map(([p]) => p)
    return Promise.resolve(places.find(([p]) => p === test.pick)?.[1] ?? null)
  }
  return new Promise((resolve) => {
    let picked: string | null = null
    const build = (list: MenuEntry[]): MenuItemConstructorOptions[] =>
      list.map((i) =>
        'separator' in i
          ? { type: 'separator' }
          : i.submenu
            ? {
                label: i.label,
                enabled: i.enabled !== false && i.submenu.length > 0,
                submenu: build(i.submenu)
              }
            : { label: i.label, enabled: i.enabled !== false, click: () => (picked = i.id) }
      )
    // the choice can come just after the menu says it closed
    Menu.buildFromTemplate(build(items)).popup({
      window: BrowserWindow.getFocusedWindow() ?? undefined,
      callback: () => setTimeout(() => resolve(picked), 50)
    })
  })
}
