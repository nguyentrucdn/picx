import { describe, expect, it } from 'vitest'
import { linuxFileLists, macFileList, windowsCopyScript } from '../../src/main/fileLists'

describe('files on the clipboard', () => {
  it('macOS: every path, in order, with XML characters escaped', () => {
    const l = macFileList(['/a/one & <two>.jpg', '/b/c.mov'])
    expect(l).toContain(
      '<array><string>/a/one &amp; &lt;two&gt;.jpg</string><string>/b/c.mov</string></array>'
    )
    expect(l.startsWith('<?xml')).toBe(true)
  })
  // Linux paths: on Windows they would read as paths on the current drive
  it.skipIf(process.platform === 'win32')('Linux: file URLs, spaces and all, for both lists', () => {
    const l = linuxFileLists(['/a/my photo.jpg', '/b/#1.mov'])
    expect(l.uris).toBe('file:///a/my%20photo.jpg\r\nfile:///b/%231.mov\r\n')
    expect(l.gnome).toBe('copy\nfile:///a/my%20photo.jpg\nfile:///b/%231.mov')
  })
  it('Windows: the paths are never part of the command', () => {
    expect(windowsCopyScript).not.toMatch(/\$args|C:/)
    expect(windowsCopyScript).toContain('$env:PICX_COPY_FILES')
  })
})
