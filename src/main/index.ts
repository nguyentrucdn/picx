import { app, crashReporter, shell, BrowserWindow } from 'electron'
import { existsSync, mkdirSync, readFileSync } from 'fs'
import { mkdir, stat } from 'fs/promises'
import { randomUUID } from 'crypto'
import { writeExport } from './export'
import { basename, dirname, join, parse, sep } from 'path'
import { is } from '@electron-toolkit/utils'
import { autoUpdater } from 'electron-updater'
import icon from '../../resources/icon.png?asset'
import { EVT_ANALYSIS_STATUS, EVT_GROUPS_CHANGED, EVT_LIBRARY_CHANGED, EVT_PHONE_STATUS, EVT_PHONE_SYNC, EVT_CLIP_ITEMS, EVT_MODELS, EVT_QUICK, EVT_SHOW_MEDIA, EVT_STATUS, EVT_UPDATE_STATUS, EVT_VIDEO_PROGRESS, USER_ERRORS } from '@shared/api'
import { AnalysisService } from './analysis'
import { clipboardPicture, copyFiles, copyPicture } from './clipboard'
import { popupMenu } from './menu'
import { ClipKeeper } from './clipboard/keeper'
import { ClipWatcher, type ClipSource } from './clipboard/watcher'
import { ClipService } from './clipboard/service'
import { copyPng, printJpeg } from './copyImage'
import { ContentSearch } from './contentSearch'
import { getSettings } from './settings'
import { EngineSupervisor, resolveEngineCommand } from './engine/supervisor'
import { openDb } from './db/db'
import { defaultViewer, openElsewhere } from './defaultViewer'
import { registerIpc } from './ipc'
import { LibraryService } from './libraryService'
import { ProbeTokens, resolveMediaUrl, type ResolvedMedia } from './mediaUrl'
import { fullResFile, handlePicxProtocol, registerSchemePrivileges } from './protocol'
import { setupModels } from './models/setup'
import { filesFromArgs, findInLibrary, mediaKind, QuickFiles } from './quick'
import { linkedFiles, trashQuick } from './quickTrash'
import { shareFile } from './share'
import { trashItem } from './trashItem'
import sharp from './imaging'
import { readPhotoMeta } from './scan/metadata'
import { makeFullRes } from './thumbs/render'
import { makeQuickTemp, removeQuickTemp } from './quickTemp'
import { findUp } from './util/projectRoot'
import { canSelfUpdate, UpdateService } from './updates'
import { VideoEditor } from './video/edit'
import { createVideoProber } from './video/probe'
import { resolveHelperCommand } from './phone/helper'
import { PhoneService } from './phone/service'
import { editedThumbPath, thumbPath } from './paths'
import { lanAddress, PhoneSync } from './phone/sync'
import { networkInterfaces } from 'os'
import { FolderOverlapError, listFolders } from './library/folders'
import { getById } from './library/media'
import { watermarkRoute } from './library/watermarks'
import { Places, namePlaces } from './places'
import { TextReader } from './textReader'
import { spawn } from 'child_process'

if (process.env.PICX_USER_DATA) app.setPath('userData', process.env.PICX_USER_DATA)
process.env.PICX_RESOURCES ??= app.isPackaged
  ? process.resourcesPath
  : join(findUp(app.getAppPath(), join('resources', 'heic')), 'resources')

registerSchemePrivileges()

// One instance per library: a second launch focuses the existing window and exits.
const isPrimary = app.requestSingleInstanceLock()
if (!isPrimary) app.quit()
app.on('second-instance', (_e, argv, cwd) => {
  const files = filesFromArgs(argv, cwd)
  if (files.length) receive(files)
  else openLibrary?.()
})

// Files to show: from the command line, or from macOS, which may send them before picx is ready and one at a time.
const received: string[] = []
let receiveTimer: NodeJS.Timeout | null = null
let lastReceived = 0
let openFiles: ((paths: string[]) => void) | null = null
let openLibrary: (() => void) | null = null

function receive(paths: string[]): void {
  received.push(...paths)
  lastReceived = Date.now()
  if (!openFiles || receiveTimer) return
  receiveTimer = setTimeout(() => {
    receiveTimer = null
    openFiles?.([...new Set(received.splice(0))])
  }, 100)
}
app.on('open-file', (e, path) => {
  e.preventDefault()
  if (mediaKind(path)) receive([path])
  else openLibrary?.()
})
if (isPrimary) received.push(...filesFromArgs(process.argv, process.cwd()))

let service: LibraryService | null = null
let engine: EngineSupervisor | null = null
let analysis: AnalysisService | null = null
let textReader: TextReader | null = null
let updates: UpdateService | null = null
let phones: PhoneService | null = null
let sync: PhoneSync | null = null
let libraryWin: BrowserWindow | null = null
let quickWin: BrowserWindow | null = null
let quickTmp: string | null = null

function focusWindow(w: BrowserWindow): void {
  if (w.isMinimized()) w.restore()
  if (w.isVisible()) w.focus() // a new window shows itself once ready
  if (process.platform === 'darwin') app.focus({ steal: true })
}

function createWindow(page: 'index' | 'quick'): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 720,
    minHeight: 480,
    show: false,
    title: 'picx',
    backgroundColor: '#16171a',
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  win.on('ready-to-show', () => win.show())
  // Hidden helper windows (video probe) must not keep the app alive on Windows/Linux.
  win.on('closed', () => {
    if (win === libraryWin) libraryWin = null
    if (win === quickWin) quickWin = null
    if (process.platform !== 'darwin' && !libraryWin && !quickWin) app.quit()
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/${page}.html`)
  else win.loadFile(join(__dirname, `../renderer/${page}.html`))
  return win
}

function broadcast(channel: string, payload?: unknown): void {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, payload)
}

app.whenReady().then(async () => {
  if (!isPrimary) return
  app.setAppUserModelId('app.picx.desktop')
  const userData = app.getPath('userData')
  const db = openDb(join(userData, 'library.db'))
  // Opt-in, local only (§5.1): dumps stay in the crashDumps folder; nothing is uploaded.
  if (getSettings(db).crashReports) crashReporter.start({ uploadToServer: false })
  const tokens = new ProbeTokens()
  quickTmp = makeQuickTemp(app.getPath('temp'))
  const quick = new QuickFiles(quickTmp)
  const keeper = new ClipKeeper(join(userData, 'clipboard'))
  keeper.on('changed', () => broadcast(EVT_CLIP_ITEMS))
  service = new LibraryService(db, userData, createVideoProber(tokens, userData))
  service.on('changed', () => broadcast(EVT_LIBRARY_CHANGED))
  service.on('status', (s) => broadcast(EVT_STATUS, s))
  engine = new EngineSupervisor({
    command: resolveEngineCommand({
      packaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appPath: app.getAppPath(),
      env: process.env
    }),
    dbPath: join(userData, 'library.db'),
    cacheDir: join(userData, 'cache')
  })
  const models = setupModels({
    db,
    userData,
    engine,
    source: async (t) => (t.startsWith('clip-') ? keeper.file(t.slice(5)) : fullResFile(db, userData, tokens, Number(t)))
  })
  models.store.on('change', () => broadcast(EVT_MODELS))
  // Words in photos, read in the background once the text model is downloaded (newest photos first).
  textReader = new TextReader({
    db,
    store: models.store,
    catalog: models.catalog,
    engine,
    source: (id) => fullResFile(db, userData, tokens, id),
    enabled: () => process.env.PICX_AUTO_TEXT !== '0' && getSettings(db).autoAnalysis
  })
  textReader.on('progress', () => service?.changed())
  models.store.on('change', () => textReader?.kick())
  setTimeout(() => textReader?.kick(), 5000)
  handlePicxProtocol(db, userData, tokens, quick, (id, original) => (original ? keeper.file(id) : keeper.shown(id)), [...models.routes, watermarkRoute(join(userData, 'watermarks'))])
  analysis = new AnalysisService(db, engine, {
    autoEnabled: () => process.env.PICX_AUTO_ANALYSIS !== '0' && getSettings(db).autoAnalysis
  })
  analysis.on('status', (s) => broadcast(EVT_ANALYSIS_STATUS, s))
  analysis.on('groupsChanged', () => {
    broadcast(EVT_GROUPS_CHANGED)
    service?.changed()
  })
  // Place names for photos' locations, from the bundled list: soon after launch, and when new photos are indexed. In
  // batches, so the app stays responsive the first time a large library is named.
  let places: Places | null = null
  let naming = false
  const nameAll = (): void => {
    if (naming) return
    naming = true
    const step = (): void => {
      try {
        places ??= Places.fromFile(join(process.env.PICX_RESOURCES!, 'places', 'places.tsv.gz'))
        if (namePlaces(db, places, 500) === 500) return void setTimeout(step, 0)
      } catch (err) {
        console.warn('picx: naming places failed', err)
      }
      naming = false
    }
    step()
  }
  setTimeout(nameAll, 2000)
  service.thumbs.on('progress', (remaining: number) => {
    if (remaining === 0) {
      analysis?.onThumbsDrained()
      nameAll()
      textReader?.kick()
    }
  })
  // Updates (§5.1): the only internet connection, off when the user turns it off; never in dev builds.
  let selfUpdateFlag = false
  try {
    selfUpdateFlag = JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8')).picxSelfUpdate === true
  } catch {
    // dev or unreadable: treat as not self-updating
  }
  const selfUpdate = canSelfUpdate({ packaged: app.isPackaged, platform: process.platform, appImage: !!process.env.APPIMAGE, selfUpdateFlag })
  updates = new UpdateService(autoUpdater, {
    enabled: () => app.isPackaged && process.env.PICX_NO_UPDATES !== '1' && getSettings(db).checkUpdates,
    canSelfUpdate: selfUpdate,
    version: app.getVersion()
  })
  updates.on('status', (s) => broadcast(EVT_UPDATE_STATUS, s))
  const library = service
  const helper = resolveHelperCommand({
    platform: process.platform,
    packaged: app.isPackaged,
    resources: process.resourcesPath,
    appRoot: findUp(app.getAppPath(), 'package.json'),
    env: process.env,
    exists: existsSync
  })
  const folderOf = (path: string) => listFolders(db).find((f) => path === f.path || path.startsWith(f.path + sep))
  phones = new PhoneService({
    db,
    spawnHelper: () => (helper ? spawn(helper.command, helper.args, { env: { ...process.env, ...helper.env }, stdio: 'pipe' }) : null),
    ensureLibraryFolder: async (path) => {
      if (!folderOf(path)) await library.addFolderPath(path)
    },
    afterCopy: async (path) => {
      const f = folderOf(path)
      if (f) await library.scan(f.id)
    },
    suggestArchive: (name) => join(app.getPath('pictures'), name.replace(/[\\/:]/g, '-'))
  })
  phones.on('status', (s) => broadcast(EVT_PHONE_STATUS, s))
  service.on('changed', () => phones?.libraryChanged())

  sync = new PhoneSync({
    db,
    tempDir: quickTmp,
    thumb: (hash, edit) => [...(edit != null ? [editedThumbPath(userData, hash, edit)] : []), thumbPath(userData, hash)].find((f) => existsSync(f)) ?? null,
    address: () => lanAddress(networkInterfaces())
  })
  sync.on('status', (s) => broadcast(EVT_PHONE_SYNC, s))

  // Clipboard pictures (while Settings › keepClipboard is on). Tests leave pictures in a folder instead.
  const testClips = app.isPackaged ? undefined : process.env.PICX_TEST_CLIPBOARD_IN
  const clipSource: ClipSource = testClips
    ? { kind: 'folder', dir: testClips }
    : process.platform === 'darwin' && helper && !helper.args.length
      ? { kind: 'helper', command: helper.command }
      : { kind: 'poll', read: clipboardPicture }
  const clipTemp = join(quickTmp, 'clipboard')
  mkdirSync(clipTemp, { recursive: true })
  const clipWatcher = new ClipWatcher(clipSource, clipTemp, (file) => keeper.add(file))
  if (getSettings(db).keepClipboard) clipWatcher.start()
  app.on('before-quit', () => clipWatcher.stop())
  const clips = new ClipService({
    db,
    keeper,
    folder: (app.isPackaged ? undefined : process.env.PICX_TEST_CLIPBOARD_FOLDER) ?? join(app.getPath('pictures'), 'picx Clipboard'),
    libraryFolder: async (path) => {
      const f = folderOf(path)
      if (!f) await library.addFolderPath(dirname(path))
      else await library.scan(f.id)
    },
    copyPicture,
    sync
  })
  // The library changes many times during a scan; once in a while is enough.
  let syncTimer: NodeJS.Timeout | null = null
  service.on('changed', () => {
    syncTimer ??= setTimeout(() => {
      syncTimer = null
      if (sync?.isOn) sync.changed()
    }, 1500)
  })

  // Scanning, analysis, phones and updates wait for the library window, so a photo opened from elsewhere shows at once.
  let started = false
  const startServices = async (): Promise<void> => {
    if (started) return
    started = true
    await library.start()
    analysis?.start()
    updates?.start()
    phones?.start()
    void sync?.start()
  }
  openLibrary = () => {
    if (libraryWin) return focusWindow(libraryWin)
    libraryWin = createWindow('index')
    void startServices()
  }
  let showMedia: number | null = null
  const showInLibrary = (id: number): void => {
    showMedia = id
    openLibrary?.()
    libraryWin?.webContents.send(EVT_SHOW_MEDIA)
  }
  openFiles = (paths) => {
    const id = paths.length === 1 ? findInLibrary(db, paths[0]) : null
    if (id != null) return showInLibrary(id)
    const listed = quick.open(paths)
    if (quickWin) {
      quickWin.webContents.send(EVT_QUICK)
      focusWindow(quickWin)
    } else quickWin = createWindow('quick')
    void listed.then((changed) => changed && quickWin?.webContents.send(EVT_QUICK))
  }
  const quickPath = (token: string): string => {
    const p = quick.pathOf(token)
    if (!p) throw new Error(USER_ERRORS.notFound)
    return p
  }
  /** Add a quick file's folder to the library, then show the file there as soon as the scan has found it. */
  const addQuickFolder = async (token: string): Promise<void> => {
    const path = quickPath(token)
    try {
      await library.addFolderPath(dirname(path))
    } catch (e) {
      if (!(e instanceof FolderOverlapError)) throw e
      const f = folderOf(path) // already in the library, but this file isn't yet
      if (f) void library.scan(f.id)
    }
    openLibrary?.()
    quickWin?.close()
    for (;;) {
      const scanning = library.status.scanning
      const id = findInLibrary(db, path)
      if (id != null) return showInLibrary(id)
      if (!scanning) return
      await new Promise((r) => setTimeout(r, 200))
    }
  }
  /** A photo's file, converted first when picx must (HEIC, TIFF). */
  const readable = async (r: ResolvedMedia | null): Promise<string> => {
    if (!r) throw new Error(USER_ERRORS.notFound)
    if (r.generateFrom && !existsSync(r.file) && !(await makeFullRes(r.generateFrom, r.file))) throw new Error('This photo can’t be read.')
    return r.file
  }
  const quickPhoto = (token: string): Promise<string> => readable(quick.resolve(`picx://quick/${token}`))
  const libraryPhoto = (id: number): Promise<string> => readable(resolveMediaUrl(db, userData, `picx://fullres/${id}`))
  const temp = quickTmp
  /** Edited photos made for copying, by the names given to the window; in the temp folder, gone when picx quits. */
  const preparedCopies = new Map<string, string>()
  /** What the user was asked about deleting, by token: exactly that is deleted. */
  const toTrash = new Map<string, { path: string; linked: string[] }>()
  // the real helper only: tests may put a stand-in script in its place
  const videoEditor = new VideoEditor(helper && !helper.args.length ? helper.command : null)
  app.on('before-quit', () => videoEditor.cancel())
  const helperPath = helper && app.isPackaged ? helper.command : null
  registerIpc(
    service,
    analysis,
    {
      readTextBoxes: async (id) => (textReader ? textReader.readBoxes(id) : null),
      openExternal: async (id) => {
        const m = getById(db, id)
        if (!m) throw new Error(USER_ERRORS.notFound)
        await openElsewhere(m.path)
      },
      takeShowMedia: () => {
        const id = showMedia
        showMedia = null
        return id
      },
      quickState: () => quick.state,
      quickReveal: (token) => shell.showItemInFolder(quickPath(token)),
      quickOpenElsewhere: (token) => openElsewhere(quickPath(token)),
      quickAddFolder: addQuickFolder,
      quickCopy: async (token, turns) => copyPicture(await copyPng(await quickPhoto(token), turns)),
      copyMedia: async (id) => copyPicture(await copyPng(await libraryPhoto(id))),
      quickPrintable: async (token, turns) => printJpeg(await quickPhoto(token), turns),
      printable: async (id) => printJpeg(await libraryPhoto(id)),
      quickShare: (token) => shareFile(quickPath(token)),
      shareMedia: async (id, png) => {
        const m = getById(db, id)
        if (!m) throw new Error(USER_ERRORS.notFound)
        if (!png) return shareFile(m.path)
        const file = join(temp, `${parse(m.name).name}.jpg`)
        await sharp(Buffer.from(png.buffer, png.byteOffset, png.byteLength)).flatten({ background: '#fff' }).jpeg({ quality: 92 }).toFile(file)
        shareFile(file)
      },
      prepareCopy: async (id, png) => {
        const m = getById(db, id)
        if (!m) throw new Error(USER_ERRORS.notFound)
        const token = randomUUID()
        const dir = join(temp, `copy-${token}`)
        await mkdir(dir, { recursive: true })
        const file = join(dir, `${parse(m.name).name}.jpg`)
        await writeExport(m.path, Buffer.from(png.buffer, png.byteOffset, png.byteLength), file, 'jpeg', 92)
        preparedCopies.set(token, file)
        return token
      },
      copyFiles: async (items) => {
        const paths = items.map(({ id, prepared }) => {
          const made = prepared == null ? undefined : preparedCopies.get(prepared)
          if (made) return made
          const m = getById(db, id)
          if (!m) throw new Error(USER_ERRORS.notFound)
          return m.path
        })
        await copyFiles(paths)
      },
      popupMenu: (items) => popupMenu(items),
      clipItems: async () => keeper.list(),
      clipRemove: (id) => keeper.remove(id),
      clipClear: () => keeper.clear(),
      clipCopy: (id) => clips.copy(id),
      clipSave: (id) => clips.save(id),
      clipSend: (id) => clips.send(id),
      clipSaveEdits: async (id, edits, png) => keeper.setEdits(id, edits, png && Buffer.from(png.buffer, png.byteOffset, png.byteLength)),
      copyPng: (png) => copyPicture(Buffer.from(png.buffer, png.byteOffset, png.byteLength)),
      quickInfo: async (token) => {
        const path = quickPath(token)
        const s = await stat(path)
        const base = { path, name: basename(path), size: s.size, takenAt: s.mtimeMs }
        return mediaKind(path) === 'photo' ? { ...base, ...(await readPhotoMeta(path, s.mtimeMs)) } : base
      },
      quickTrashPlan: async (token) => {
        const path = quickPath(token)
        const linked = await linkedFiles(db, path)
        toTrash.set(token, { path, linked })
        return linked.map((p) => basename(p))
      },
      quickTrash: async (token) => {
        const t = toTrash.get(token)
        toTrash.delete(token)
        if (!t) throw new Error(USER_ERRORS.notFound)
        try {
          await trashQuick(db, t.path, t.linked, trashItem)
        } finally {
          quick.remove([t.path, ...t.linked].filter((p) => !existsSync(p)))
          library.changed()
        }
      },
      ...models.handlers,
      openLibrary: () => openLibrary?.(),
      defaultViewer: (set) => defaultViewer(helperPath, set)
    },
    {
      onSettingsChanged: (now) => (now.keepClipboard ? clipWatcher.start() : clipWatcher.stop()),
      updates,
      canSelfUpdate: () => selfUpdate, phones, sync, search: new ContentSearch(db, engine), unread: () => textReader?.unread() ?? 0, video: videoEditor, tokens, onVideoProgress: (p) => broadcast(EVT_VIDEO_PROGRESS, p) }
  )
  if (received.length) openFiles([...new Set(received.splice(0))])
  else openLibrary()
  app.on('activate', () => {
    // Opening a file also activates picx; give it time to arrive before showing the library instead.
    setTimeout(() => {
      if (!libraryWin && !quickWin && Date.now() - lastReceived > 1000) openLibrary?.()
    }, 250)
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('will-quit', () => {
  if (quickTmp) removeQuickTemp(quickTmp, app.getPath('temp'))
})

app.on('before-quit', () => {
  void service?.close()
  analysis?.dispose()
  updates?.stop()
  void phones?.stop()
  void sync?.stop()
  void engine?.dispose()
})
