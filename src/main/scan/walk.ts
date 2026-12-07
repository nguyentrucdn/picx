import { opendir, stat } from 'fs/promises'
import { join } from 'path'
import { classify } from '@shared/formats'

export interface WalkEntry {
  path: string
  size: number
  mtimeMs: number
}

const SKIP_DIRS = new Set(['@eaDir', '$RECYCLE.BIN', 'System Volume Information', 'node_modules'])

/**
 * Recursively yield media files under root. Unreadable directories are skipped and reported
 * through `onUnreadable` so callers don't mistake them for deleted content.
 */
export async function* walk(
  root: string,
  opts: { signal?: AbortSignal; onUnreadable?(dir: string): void } = {}
): AsyncGenerator<WalkEntry> {
  const stack = [root]
  while (stack.length) {
    if (opts.signal?.aborted) return
    const dir = stack.pop()!
    let handle
    try {
      handle = await opendir(dir)
    } catch {
      opts.onUnreadable?.(dir)
      continue
    }
    try {
      for await (const d of handle) {
        if (d.name.startsWith('.')) continue
        const p = join(dir, d.name)
        if (d.isDirectory()) {
          if (!SKIP_DIRS.has(d.name)) stack.push(p)
        } else if (d.isFile() && classify(p)) {
          try {
            const s = await stat(p)
            yield { path: p, size: s.size, mtimeMs: Math.floor(s.mtimeMs) }
          } catch {
            // vanished between readdir and stat
          }
        }
      }
    } catch {
      opts.onUnreadable?.(dir) // became unreadable mid-iteration
    }
  }
}
