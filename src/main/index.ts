import { app, crashReporter, shell, BrowserWindow } from 'electron'
import { existsSync, readFileSync } from 'fs'
import { join, sep } from 'path'
import { is } from '@electron-toolkit/utils'
import { autoUpdater } from 'electron-updater'
import icon from '../../resources/icon.png?asset'
import { EVT_ANALYSIS_STATUS, EVT_GROUPS_CHANGED, EVT_LIBRARY_CHANGED, EVT_PHONE_STATUS, EVT_STATUS, EVT_UPDATE_STATUS } from '@shared/api'
import { AnalysisService } from './analysis'
import { ContentSearch } from './contentSearch'
import { getSettings } from './settings'
import { EngineSupervisor, resolveEngineCommand } from './engine/supervisor'
import { openDb } from './db/db'
import { registerIpc } from './ipc'
import { LibraryService } from './libraryService'
import { ProbeTokens } from './mediaUrl'
import { handlePicxProtocol, registerSchemePrivileges } from './protocol'
import { findUp } from './util/projectRoot'
import { canSelfUpdate, UpdateService } from './updates'
import { createVideoProber } from './video/probe'
import { resolveHelperCommand } from './phone/helper'
import { PhoneService } from './phone/service'
import { listFolders } from './library/folders'
import { spawn } from 'child_process'

if (process.env.PICX_USER_DATA) app.setPath('userData', process.env.PICX_USER_DATA)
process.env.PICX_RESOURCES ??= app.isPackaged
  ? process.resourcesPath
  : join(findUp(app.getAppPath(), join('resources', 'heic')), 'resources')

registerSchemePrivileges()

// One instance per library: a second launch focuses the existing window and exits.
const isPrimary = app.requestSingleInstanceLock()
if (!isPrimary) app.quit()
app.on('second-instance', () => {
  const w = BrowserWindow.getAllWindows().find((x) => x.isVisible())
  if (w) {
    if (w.isMinimized()) w.restore()
    w.focus()
  }
})

let service: LibraryService | null = null
let engine: EngineSupervisor | null = null
let analysis: AnalysisService | null = null
let updates: UpdateService | null = null
let phones: PhoneService | null = null

function createWindow(): BrowserWindow {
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
    if (process.platform !== 'darwin') app.quit()
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  else win.loadFile(join(__dirname, '../renderer/index.html'))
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
  handlePicxProtocol(db, userData, tokens)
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
  analysis = new AnalysisService(db, engine, {
    autoEnabled: () => process.env.PICX_AUTO_ANALYSIS !== '0' && getSettings(db).autoAnalysis
  })
  analysis.on('status', (s) => broadcast(EVT_ANALYSIS_STATUS, s))
  analysis.on('groupsChanged', () => {
    broadcast(EVT_GROUPS_CHANGED)
    service?.changed()
  })
  service.thumbs.on('progress', (remaining: number) => {
    if (remaining === 0) analysis?.onThumbsDrained()
  })
  // Updates (§5.1): the only network call, off when the user turns it off; never in dev builds.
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
  registerIpc(service, analysis, {}, { updates, canSelfUpdate: () => selfUpdate, phones, search: new ContentSearch(db, engine) })
  createWindow()
  await service.start()
  analysis.start()
  updates.start()
  phones.start()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  void service?.close()
  analysis?.dispose()
  updates?.stop()
  void phones?.stop()
  void engine?.dispose()
})
