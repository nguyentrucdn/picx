import { pathToFileURL } from 'url'

const xml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** What macOS apps (Finder, Mail, Messages…) read as files being copied. */
export function macFileList(paths: string[]): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
    `<plist version="1.0"><array>${paths.map((p) => `<string>${xml(p)}</string>`).join('')}</array></plist>`
  )
}

/** Linux: the standard list of files, and the one GNOME's and other file managers paste. */
export function linuxFileLists(paths: string[]): { uris: string; gnome: string } {
  const urls = paths.map((p) => pathToFileURL(p).href)
  return { uris: urls.join('\r\n') + '\r\n', gnome: ['copy', ...urls].join('\n') }
}

/** Windows PowerShell's own way of copying files, as File Explorer does. The paths come in PICX_COPY_FILES, one a line, never as code. */
export const windowsCopyScript = 'Set-Clipboard -LiteralPath ($env:PICX_COPY_FILES -split "`n")'
