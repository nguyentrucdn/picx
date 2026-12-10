import { net, protocol } from 'electron'
import { existsSync } from 'fs'
import { pathToFileURL } from 'url'
import type { Db } from './db/db'
import { faceCrop } from './faceCrop'
import { fileResponse } from './fileResponse'
import { resolveMediaUrl, type ProbeTokens } from './mediaUrl'
import type { QuickFiles } from './quick'
import { makeQuickThumb } from './quickThumb'
import { makeFullRes } from './thumbs/render'

export function registerSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'picx', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } }
  ])
}

/** The full-resolution picture of a photo as a file the engine can read (generated for HEIC and RAW); null if it can't be. */
export async function fullResFile(db: Db, userData: string, tokens: ProbeTokens, id: number): Promise<string | null> {
  const r = resolveMediaUrl(db, userData, `picx://fullres/${id}`, tokens)
  if (!r) return null
  if (existsSync(r.file)) return r.file
  return r.generateFrom && (await makeFullRes(r.generateFrom, r.file)) ? r.file : null
}

export function handlePicxProtocol(
  db: Db,
  userData: string,
  tokens: ProbeTokens,
  quick: QuickFiles,
  clip: (id: string, original: boolean) => string | null = () => null,
  /** More routes, tried first; each answers its own URLs and returns null for the rest. */
  routes: ((url: string) => Promise<Response | null>)[] = []
): void {
  protocol.handle('picx', async (req) => {
    for (const route of routes) {
      const res = await route(req.url)
      if (res) return res
    }
    // a picture of the Clipboard page: picx://clip/<id>, as edited; ?original=1 as copied (for the editor)
    const c = /^picx:\/\/clip\/([0-9a-f]{16})(?:[?#]|$)/.exec(req.url)
    const clipFile = c ? clip(c[1], new URL(req.url).searchParams.get('original') === '1') : null
    if (c) return clipFile && existsSync(clipFile) ? net.fetch(pathToFileURL(clipFile).toString(), { bypassCustomProtocolHandlers: true }) : new Response('Not found', { status: 404 })
    const face = /^picx:\/\/face\/(\d+)/.exec(req.url)
    if (face) {
      const jpg = await faceCrop(db, userData, Number(face[1]))
      return jpg ? new Response(new Uint8Array(jpg), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-cache' } }) : new Response('Not found', { status: 404 })
    }
    const resolved = quick.resolve(req.url) ?? resolveMediaUrl(db, userData, req.url, tokens)
    if (!resolved) return new Response('Not found', { status: 404 })
    let r: { file: string; mime: string } = resolved
    if (!existsSync(r.file)) {
      if (resolved.generateFrom && (await (resolved.thumb ? makeQuickThumb : makeFullRes)(resolved.generateFrom, resolved.file))) r = resolved
      else if (resolved.fallback && existsSync(resolved.fallback.file)) r = resolved.fallback
      else return new Response('Not found', { status: 404 })
    }
    const range = req.headers.get('range')
    const res =
      range || /^(video|audio)\//.test(r.mime)
        ? await fileResponse(r.file, r.mime, range)
        : await net.fetch(pathToFileURL(r.file).toString(), { bypassCustomProtocolHandlers: true })
    const out = new Headers(res.headers)
    out.set('content-type', r.mime)
    out.set('cache-control', 'no-cache')
    out.set('access-control-allow-origin', '*')
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out })
  })
}
