import { join } from 'path'
import { expect, test } from 'vitest'
import { resolveHelperCommand } from '../../src/main/phone/helper'

const base = { platform: 'darwin' as NodeJS.Platform, packaged: true, resources: '/App/Resources', appRoot: '/dev/picx', env: {}, exists: () => true }

test('the packaged Mac app runs its bundled helper', () => {
  expect(resolveHelperCommand(base)).toEqual({ command: join('/App/Resources', 'phone', 'picx-phone'), args: [], env: {} })
})

test('in development the Mac helper comes from the native build, if it was built', () => {
  const dev = { ...base, packaged: false }
  expect(resolveHelperCommand(dev)?.command).toBe(join('/dev/picx', 'native', 'phone-mac', 'dist', 'picx-phone'))
  expect(resolveHelperCommand({ ...dev, exists: () => false })).toBeNull()
})

test('tests can swap in a fake helper script, never in the packaged app', () => {
  const env = { PICX_PHONE_HELPER: '/x/fake-phone.mjs', PICX_FAKE_PHONE_DIR: '/p' }
  expect(resolveHelperCommand({ ...base, packaged: false, platform: 'linux', env })).toEqual({
    command: process.execPath,
    args: ['/x/fake-phone.mjs'],
    env: { ELECTRON_RUN_AS_NODE: '1' }
  })
  expect(resolveHelperCommand({ ...base, env })?.command).toBe(join('/App/Resources', 'phone', 'picx-phone'))
})

test('no phone support on Windows and Linux yet', () => {
  expect(resolveHelperCommand({ ...base, platform: 'win32' })).toBeNull()
  expect(resolveHelperCommand({ ...base, platform: 'linux' })).toBeNull()
})
