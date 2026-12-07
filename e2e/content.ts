import { execFileSync } from 'child_process'
import { mkdtemp } from 'fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'os'
import { join } from 'path'
import sharp from 'sharp'

/** What the engine would see in a photo of these words: ordinary-photo average plus the words themselves. */
export function vectorsFor(words: string[]): Map<string, Uint8Array> {
  const py = `
import sys, json, base64, numpy as np
from picx_engine.matching import bank, query_vec
from picx_engine.text import TextEncoder
enc = TextEncoder("engine/models")
out = {}
for w in json.loads(sys.argv[1]):
    v = bank().mean(0) + query_vec(w, enc)
    out[w] = base64.b64encode((v / np.linalg.norm(v)).astype("<f4").tobytes()).decode()
print(json.dumps(out))`
  const out = execFileSync('uv', ['run', '--project', 'engine', 'python', '-c', py, JSON.stringify(words)], { encoding: 'utf8' })
  return new Map(Object.entries(JSON.parse(out) as Record<string, string>).map(([w, b]) => [w, Buffer.from(b, 'base64')]))
}

/** Pretend the engine analyzed these files ({ file name: words }) in the library of `userData`. */
export function pretendAnalyzed(userData: string, files: Record<string, string>): void {
  const vec = vectorsFor([...new Set(Object.values(files))])
  const db = new DatabaseSync(join(userData, 'library.db'))
  db.exec('PRAGMA busy_timeout = 5000')
  for (const [name, words] of Object.entries(files))
    db.prepare(
      `INSERT OR REPLACE INTO analysis (media_id, content_hash, model_version, status, embedding, phash, sharpness, exposure, aesthetic, faces, analyzed_at)
       SELECT id, content_hash, 1, 'ok', ?, id * 1234567, 1, 1, 1, 0, ? FROM media WHERE name = ?`
    ).run(vec.get(words)!, Date.now(), name)
  db.close()
}

/** A folder of plain pictures with these names, each different. */
export async function pictures(names: string[]): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'picx-content-'))
  for (const [i, n] of names.entries())
    await sharp({ create: { width: 300, height: 200, channels: 3, background: { r: (i * 37) % 255, g: (i * 91) % 255, b: 120 } } }).jpeg().toFile(join(dir, n))
  return dir
}
