import { app, clipboard, ClipboardItem } from 'electron'
import { execFile } from 'child_process'
import { writeFileSync } from 'fs'
import { linuxFileLists, macFileList, windowsCopyScript } from './fileLists'

/** Where end-to-end tests have the clipboard written (PICX_TEST_CLIPBOARD, a file), to leave the real one alone. */
const testClipboard = (): string | undefined =>
  app.isPackaged ? undefined : process.env.PICX_TEST_CLIPBOARD

/** Put a picture on the clipboard. */
export async function copyPicture(png: Buffer): Promise<void> {
  const file = testClipboard()
  if (file) return writeFileSync(file, png)
  await clipboard.write([
    new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })
  ])
}

const raw = (format: string): string => `electron application/osclipboard;format="${format}"`

/** Put files on the clipboard, to be pasted in Finder, File Explorer or another app as the files themselves. */
export async function copyFiles(paths: string[]): Promise<void> {
  const file = testClipboard()
  if (file) return writeFileSync(file, JSON.stringify({ files: paths }))
  if (process.platform === 'darwin') {
    await clipboard.write([
      new ClipboardItem({ [raw('NSFilenamesPboardType')]: new Blob([macFileList(paths)]) })
    ])
  } else if (process.platform === 'win32') {
    await new Promise<void>((resolve, reject) =>
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', windowsCopyScript],
        { windowsHide: true, env: { ...process.env, PICX_COPY_FILES: paths.join('\n') } },
        (err) => (err ? reject(err) : resolve())
      )
    )
  } else {
    const l = linuxFileLists(paths)
    await clipboard.write([
      new ClipboardItem({
        'text/uri-list': new Blob([l.uris]),
        [raw('x-special/gnome-copied-files')]: new Blob([l.gnome])
      })
    ])
  }
}

/** The picture on the clipboard as PNG, when it holds just a picture: not with text (a picture of copied text), not files. */
export async function clipboardPicture(): Promise<Buffer | null> {
  const [item] = await clipboard.read()
  if (!item || !item.types.includes('image/png') || item.types.some((t) => /^text\/(plain|rtf|uri-list)/.test(t))) return null
  const blob = await item.getType('image/png')
  return blob instanceof Blob ? Buffer.from(await blob.arrayBuffer()) : null
}
