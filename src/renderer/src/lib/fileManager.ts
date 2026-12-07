/** The system's file manager, by name: "Open in Finder" on macOS, "Explorer" on Windows. */
export function fileManagerName(platform: string): string {
  if (platform === 'darwin') return 'Finder'
  if (platform === 'win32') return 'Explorer'
  return 'file manager'
}

/** This computer's platform, from the browser's user agent (the renderer has no `process`). */
export function currentPlatform(): string {
  const ua = navigator.userAgent
  if (ua.includes('Macintosh') || ua.includes('Mac OS X')) return 'darwin'
  if (ua.includes('Windows')) return 'win32'
  return 'linux'
}

export const FILE_MANAGER = typeof navigator === 'undefined' ? 'file manager' : fileManagerName(currentPlatform())
