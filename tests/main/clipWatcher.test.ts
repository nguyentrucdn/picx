import { existsSync } from 'fs'
import { chmod, mkdtemp, readFile, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { ClipWatcher } from '../../src/main/clipboard/watcher'

const until = async (ok: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 25))
  expect(ok()).toBe(true)
}
let w: ClipWatcher | null = null
afterEach(() => w?.stop())
const fast = { poll: 30, folder: 30 }

describe('watching the clipboard', () => {
  it('polling: only a new picture, not what was there at the start, and again after something else', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'picx-cw-'))
    const seq = [
      Buffer.from('A'),
      Buffer.from('A'),
      Buffer.from('B'),
      Buffer.from('B'),
      null,
      Buffer.from('B')
    ]
    const got: string[] = []
    w = new ClipWatcher(
      { kind: 'poll', read: async () => (seq.length > 1 ? seq.shift()! : seq[0]) },
      temp,
      async (f) => got.push(await readFile(f, 'utf8')),
      fast
    )
    w.start()
    await until(() => got.length === 2)
    expect(got).toEqual(['B', 'B'])
  })

  // the helper is Mac only, and the stand-in for it is a shell script, which Windows can't run
  it.skipIf(process.platform === 'win32')('the helper: pictures it reports in the temp folder, handed over then deleted; anything else ignored', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'picx-cw-'))
    const helper = join(temp, '..', `fake-helper-${Date.now()}.sh`)
    await writeFile(
      helper,
      `#!/bin/sh
[ "$1" = "--watch-clipboard" ] || exit 2
printf one > "$2/a.png"
echo '{"picture":"/etc/passwd"}'
echo "not json"
echo "{\\"picture\\":\\"$2/a.png\\"}"
cat >/dev/null
`
    )
    await chmod(helper, 0o755)
    const got: string[] = []
    w = new ClipWatcher({ kind: 'helper', command: helper }, temp, async (f) => got.push(f), fast)
    w.start()
    await until(() => got.length === 1 && !existsSync(join(temp, 'a.png')))
    expect(got).toEqual([join(temp, 'a.png')])
  })

  it('a folder (tests): each new file once, not what was there; stopped, nothing more', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'picx-cw-'))
    const inbox = await mkdtemp(join(tmpdir(), 'picx-cw-in-'))
    const got: string[] = []
    await writeFile(join(inbox, 'old.png'), 'there before')
    w = new ClipWatcher({ kind: 'folder', dir: inbox }, temp, async (f) => got.push(f), fast)
    w.start()
    await new Promise((r) => setTimeout(r, 100))
    await writeFile(join(inbox, 'x.png'), 'x')
    await until(() => got.length === 1 && !existsSync(join(inbox, 'x.png')))
    w.stop()
    expect(w.running).toBe(false)
    await writeFile(join(inbox, 'y.png'), 'y')
    await new Promise((r) => setTimeout(r, 150))
    expect(got).toEqual([join(inbox, 'x.png')])
  })
})
