import { app, clipboard, ClipboardItem } from 'electron'
import { writeFileSync } from 'fs'

/** Put a picture on the clipboard; end-to-end tests set PICX_TEST_CLIPBOARD (a file) to leave the real one alone. */
export async function copyPicture(png: Buffer): Promise<void> {
  const file = app.isPackaged ? undefined : process.env.PICX_TEST_CLIPBOARD
  if (file) return writeFileSync(file, png)
  await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })])
}
