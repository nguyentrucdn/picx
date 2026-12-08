import { app, shell } from 'electron'
import { renameSync } from 'fs'
import { basename, join } from 'path'

let testTrashSeq = 0
/** The OS trash; end-to-end tests set PICX_TEST_TRASH_DIR so test files never land in the real trash. */
export async function trashItem(path: string): Promise<void> {
  const dir = app.isPackaged ? undefined : process.env.PICX_TEST_TRASH_DIR
  if (!dir) return shell.trashItem(path)
  renameSync(path, join(dir, `${Date.now()}-${++testTrashSeq}-${basename(path)}`))
}
