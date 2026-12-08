import { createReadStream } from 'fs'
import { stat } from 'fs/promises'
import { Readable } from 'stream'

/** A file, or the part of it asked for. (Electron's own file fetching doesn't answer parts reliably, and videos then can't be jumped through.) */
export async function fileResponse(file: string, mime: string, range: string | null): Promise<Response> {
  const size = await stat(file).then((s) => (s.isFile() ? s.size : -1), () => -1)
  if (size < 0) return new Response('Not found', { status: 404 })
  const headers: Record<string, string> = { 'content-type': mime, 'accept-ranges': 'bytes' }
  let start = 0
  let end = size - 1
  let status = 200
  const m = /^bytes=(\d*)-(\d*)$/.exec(range?.trim() ?? '')
  if (m && (m[1] || m[2])) {
    const from = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
    const to = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
    if (from >= size) return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } })
    if (to >= from) {
      status = 206
      start = from
      end = to
      headers['content-range'] = `bytes ${start}-${end}/${size}`
    }
  }
  headers['content-length'] = String(end - start + 1)
  if (end < start) return new Response(null, { status, headers })
  const body = Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream<Uint8Array>
  return new Response(body, { status, headers })
}
