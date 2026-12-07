import { join } from 'path'

export interface HelperCommand {
  command: string
  args: string[]
  env: Record<string, string>
}

/**
 * Which phone helper to start. macOS only for now (ImageCaptureCore); Windows and Linux get no helper and show no
 * phones. Tests point PICX_PHONE_HELPER at a fake helper script (run with Electron's Node); the packaged app ignores it.
 */
export function resolveHelperCommand(o: {
  platform: NodeJS.Platform
  packaged: boolean
  resources: string
  appRoot: string
  env: Record<string, string | undefined>
  exists: (path: string) => boolean
}): HelperCommand | null {
  if (!o.packaged && o.env.PICX_PHONE_HELPER)
    return { command: process.execPath, args: [o.env.PICX_PHONE_HELPER], env: { ELECTRON_RUN_AS_NODE: '1' } }
  if (o.platform !== 'darwin') return null
  const path = o.packaged ? join(o.resources, 'phone', 'picx-phone') : join(o.appRoot, 'native', 'phone-mac', 'dist', 'picx-phone')
  return o.exists(path) ? { command: path, args: [], env: {} } : null
}
