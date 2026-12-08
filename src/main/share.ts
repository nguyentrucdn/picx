import { app, BrowserWindow, ShareMenu } from 'electron'
import { writeFileSync } from 'fs'

/** macOS's Share menu for a file; end-to-end tests set PICX_TEST_SHARE (a file that gets the path) as it can't be closed by them. */
export function shareFile(path: string): void {
  const test = app.isPackaged ? undefined : process.env.PICX_TEST_SHARE
  if (test) return writeFileSync(test, path)
  if (process.platform !== 'darwin') return
  new ShareMenu({ filePaths: [path] }).popup({ window: BrowserWindow.getFocusedWindow() ?? undefined })
}
