import { net, protocol } from 'electron'
import { existsSync } from 'fs'
import { pathToFileURL } from 'url'
import type { Db } from './db/db'
import { resolveMediaUrl, type ProbeTokens } from './mediaUrl'
import { makeFullRes } from './thumbs/render'

export function registerSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'picx', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } }
  ])
}

export function handlePicxProtocol(db: Db, userData: string, tokens: ProbeTokens): void {
  protocol.handle('picx', async (req) => {
    const resolved = resolveMediaUrl(db, userData, req.url, tokens)
    if (!resolved) return new Response('Not found', { status: 404 })
    let r: { file: string; mime: string } = resolved
    if (!existsSync(r.file)) {
      if (resolved.generateFrom && (await makeFullRes(resolved.generateFrom, resolved.file))) r = resolved
      else if (resolved.fallback && existsSync(resolved.fallback.file)) r = resolved.fallback
      else return new Response('Not found', { status: 404 })
    }
    const headers: Record<string, string> = {}
    const range = req.headers.get('range')
    if (range) headers['range'] = range
    const res = await net.fetch(pathToFileURL(r.file).toString(), { headers, bypassCustomProtocolHandlers: true })
    const out = new Headers(res.headers)
    out.set('content-type', r.mime)
    out.set('cache-control', 'no-cache')
    out.set('access-control-allow-origin', '*')
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out })
  })
}
