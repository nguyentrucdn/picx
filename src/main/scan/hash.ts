import { createHash } from 'crypto'
import { open } from 'fs/promises'

const CHUNK = 64 * 1024

/** sha1(size + first 64 KiB + last 64 KiB): fast identity for relinking moved files. */
export async function contentHash(path: string, size: number): Promise<string> {
  const h = createHash('sha1')
  h.update(String(size))
  const fh = await open(path, 'r')
  try {
    const head = Buffer.alloc(Math.min(CHUNK, size))
    await fh.read(head, 0, head.length, 0)
    h.update(head)
    if (size > CHUNK) {
      const tailLen = Math.min(CHUNK, size - CHUNK)
      const tail = Buffer.alloc(tailLen)
      await fh.read(tail, 0, tailLen, size - tailLen)
      h.update(tail)
    }
  } finally {
    await fh.close()
  }
  return h.digest('hex')
}
