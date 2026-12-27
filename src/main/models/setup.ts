import { app, BrowserWindow, dialog, shell } from 'electron'
import { existsSync } from 'fs'
import { readFile } from 'fs/promises'
import { join } from 'path'
import type { FaceSpot } from '@shared/edits'
import { MODEL_ID, type ModelInfo } from '@shared/models'
import { findFaces } from '../faces'
import type { Db } from '../db/db'
import { CatalogSource, REMOTE_CATALOG } from './catalog'
import { ModelStore } from './store'
import { StyledService, styledResponse } from './styled'
import { AiService, aiResponse, type AiMissing, type Box } from './aiTools'
import { normalizeEdits, type Stroke } from '@shared/edits'

export interface ModelsSetup {
  store: ModelStore
  catalog: CatalogSource
  routes: ((url: string) => Promise<Response | null>)[]
  handlers: {
    listModels(): Promise<ModelInfo[]>
    refreshModels(): Promise<ModelInfo[]>
    addModel(id: string): Promise<void>
    removeModel(id: string): Promise<void>
    modelUsage(id: string): Promise<number>
    pickStylePicture(): Promise<string | null>
    openModelLink(id: string, which: 'licence' | 'source'): Promise<void>
    findFaces(target: string, strict?: boolean): Promise<FaceSpot[]>
    makeErasure(
      target: string,
      strokes: Stroke[]
    ): Promise<{ hash: string; box: Box } | { missing: AiMissing }>
    enlargeImage(png: Uint8Array, scale: 2 | 4): Promise<Uint8Array>
  }
}

/**
 * AI models: the catalog (bundled; refreshed from the repo), the downloaded models, and the styled pictures made with
 * them. Tests point the catalog elsewhere: PICX_TEST_MODELS_BUNDLED (a folder with catalog.json and samples),
 * PICX_TEST_MODELS_CATALOG (remote URL, or `none`) and PICX_TEST_MODELS_HOST (serves the catalog's https://models.test).
 */
export function setupModels(opts: {
  db: Db
  userData: string
  engine: { call(method: string, params: Record<string, unknown>): Promise<unknown> }
  source(target: string): Promise<string | null>
}): ModelsSetup {
  const test = (name: string): string | undefined =>
    app.isPackaged ? undefined : process.env[name]
  const bundled =
    test('PICX_TEST_MODELS_BUNDLED') ??
    (app.isPackaged ? join(process.resourcesPath, 'models') : join(app.getAppPath(), 'models'))
  const remoteSetting = test('PICX_TEST_MODELS_CATALOG')
  // Unpackaged (development, tests) it fetches only from a catalog a test names, never from the repo.
  const remote = app.isPackaged
    ? REMOTE_CATALOG
    : remoteSetting && remoteSetting !== 'none'
      ? remoteSetting
      : null
  const host = test('PICX_TEST_MODELS_HOST')
  const fetchFn: typeof fetch = host
    ? (url, init) => fetch(String(url).replace('https://models.test', host), init)
    : fetch
  const dir = join(opts.userData, 'models')
  const catalog = new CatalogSource({ bundled, dir, remote, fetch: fetchFn })
  const store = new ModelStore({
    dir,
    catalog,
    styledCache: join(opts.userData, 'cache', 'styled'),
    fetch: fetchFn
  })
  const styled = new StyledService({
    cache: join(opts.userData, 'cache', 'styled'),
    refs: join(dir, 'refs'),
    store,
    catalog,
    engine: opts.engine,
    source: opts.source
  })
  const ai = new AiService({
    cache: join(opts.userData, 'cache'),
    store,
    catalog,
    engine: opts.engine,
    source: opts.source
  })
  const sample = async (url: string): Promise<Response | null> => {
    const m = /^picx:\/\/model-sample\/([^/?#]+)$/.exec(url)
    if (!m) return null
    const file = MODEL_ID.test(m[1]) ? catalog.samplePath(m[1]) : null
    return file && existsSync(file)
      ? new Response(new Uint8Array(await readFile(file)), {
          headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-cache' }
        })
      : new Response('Not found', { status: 404 })
  }
  return {
    store,
    catalog,
    routes: [(url) => styledResponse(url, styled), (url) => aiResponse(url, ai), sample],
    handlers: {
      listModels: async () => store.list(),
      refreshModels: async () => {
        await catalog.refresh()
        return store.list()
      },
      addModel: (id) => store.add(id),
      removeModel: (id) => store.remove(id),
      modelUsage: async (id) => store.usage(opts.db, id),
      findFaces: (target, strict) => findFaces(target, opts, strict === true),
      makeErasure: async (target, strokes) => {
        // checked like a stored edit: at most 50 strokes, each well formed
        const clean = normalizeEdits({ erasures: [{ id: 'x', strokes }] }).erasures[0]?.strokes
        if (!clean) return { missing: 'patch' }
        const r = await ai.erasure(String(target), clean)
        return 'missing' in r ? r : { hash: r.hash, box: r.box }
      },
      enlargeImage: async (png, scale) => {
        if (!(png instanceof Uint8Array) || (scale !== 2 && scale !== 4))
          throw new Error('Bad enlarge request')
        return ai.enlarge(png, scale)
      },
      openModelLink: async (id, which) => {
        const m = catalog.current().models.find((x) => x.id === id)
        const url = m && (which === 'licence' ? m.licenceUrl : m.sourceUrl)
        if (url?.startsWith('https://')) await shell.openExternal(url)
      },
      pickStylePicture: async () => {
        const win = BrowserWindow.getFocusedWindow()
        const o = {
          properties: ['openFile' as const],
          filters: [
            {
              name: 'Pictures',
              extensions: ['jpg', 'jpeg', 'png', 'webp', 'heic', 'tif', 'tiff', 'gif', 'bmp']
            }
          ]
        }
        const r = win ? await dialog.showOpenDialog(win, o) : await dialog.showOpenDialog(o)
        if (r.canceled || !r.filePaths[0]) return null
        return styled.addRef(r.filePaths[0])
      }
    }
  }
}
