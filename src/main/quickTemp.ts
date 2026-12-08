import { mkdtempSync, rmSync } from 'fs'
import { basename, dirname, join, resolve } from 'path'

const PREFIX = 'picx-quick-'

/** A folder for converted copies of opened photos, gone when picx quits. */
export const makeQuickTemp = (temp: string): string => mkdtempSync(join(temp, PREFIX))

/** Remove a makeQuickTemp folder; anything else is refused. */
export function removeQuickTemp(dir: string, temp: string): void {
  if (!basename(dir).startsWith(PREFIX) || resolve(dirname(dir)) !== resolve(temp)) throw new Error(`not a picx temporary folder: ${dir}`)
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 2, retryDelay: 50 })
  } catch {
    // Windows: something in it is still open. Never stop picx from quitting; the system clears its temporary folder.
  }
}
