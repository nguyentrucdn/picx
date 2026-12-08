import { join } from 'path'
import { expect, test } from 'vitest'
import { fileResponse } from '../../src/main/fileResponse'
import { makeFile, tmpDir } from '../fixtures/make'

const get = async (range: string | null, body = '0123456789') => {
  const p = await makeFile(join(await tmpDir(), 'v.mp4'), body)
  const r = await fileResponse(p, 'video/mp4', range)
  return [r.status, r.headers.get('content-range'), r.headers.get('content-length'), r.headers.get('accept-ranges'), await r.text()]
}

test('parts of a file are served, so videos can be jumped through', async () => {
  expect(await get(null)).toEqual([200, null, '10', 'bytes', '0123456789'])
  expect(await get('bytes=0-')).toEqual([206, 'bytes 0-9/10', '10', 'bytes', '0123456789'])
  expect(await get('bytes=2-4')).toEqual([206, 'bytes 2-4/10', '3', 'bytes', '234'])
  expect(await get('bytes=7-99')).toEqual([206, 'bytes 7-9/10', '3', 'bytes', '789'])
  expect(await get('bytes=-3')).toEqual([206, 'bytes 7-9/10', '3', 'bytes', '789'])
})

test('impossible parts are refused, odd requests get the whole file', async () => {
  expect((await get('bytes=10-')).slice(0, 2)).toEqual([416, 'bytes */10'])
  expect((await get('bytes=0-', '')).slice(0, 2)).toEqual([416, 'bytes */0'])
  expect((await get('lines=1-2'))[0]).toBe(200)
  expect((await get('bytes=0-1,3-4'))[0]).toBe(200)
  expect((await get('bytes=5-2'))[0]).toBe(200)
  expect((await fileResponse('/nope/x.mp4', 'video/mp4', null)).status).toBe(404)
})
