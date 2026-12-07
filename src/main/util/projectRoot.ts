import { existsSync } from 'fs'
import { dirname, join } from 'path'

/** Nearest ancestor of `start` (inclusive) containing `marker`; `start` itself when none does. */
export function findUp(start: string, marker: string): string {
  let dir = start
  for (;;) {
    if (existsSync(join(dir, marker))) return dir
    const parent = dirname(dir)
    if (parent === dir) return start
    dir = parent
  }
}
