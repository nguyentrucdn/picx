import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { statSync } from 'fs'
import { basename, dirname, extname, join } from 'path'
import type { ProbeTokens } from './mediaUrl'
import { channel, USER_ERRORS, type InvokeMethod, type PicxInvokeApi } from '@shared/api'
import type { AppSettings } from '@shared/types'
import {
  addToAlbum, AlbumExistsError, createAlbum, deleteAlbum, listAlbums, removeFromAlbum, renameAlbum
} from './library/albums'
import {
  addSavedSearch, CollectionExistsError, deleteCollection, excludeFromCollection, listCollections, putBackInCollection, renameCollection,
  setCollectionHidden
} from './library/collections'
import { FolderOverlapError, libraryDirAllowed, listFolders } from './library/folders'
import {
  countMedia, getById, getDetail, listCameras, listDirs, listMedia, locateMedia, mediaPosition, setFlag, setRating, timeline
} from './library/media'
import type { AnalysisService } from './analysis'
import {
  countGroups, getGroup, getStrictness, groupTogether, keepBestPlan, listGroups, removeFromGroup, resetGroup, setDecision, setStrictness,
  ungroup
} from './library/groups'
import { excludeFromPerson, listPeople, mergePeople, namePerson, putBackInPerson, setFindPeople, setPersonHidden } from './library/people'
import { revertEdits } from './library/edits'
import { listPresets, savePresets } from './library/presets'
import { clearBulkRun, getBulkRun, recordBulkRun } from './library/bulkUndo'
import { getExportWatermark, importLogo, listWatermarks, saveWatermarks, setExportWatermark } from './library/watermarks'
import type { LibraryService } from './libraryService'
import { EXPORT_EXT, exportRequest, exportTargetPath, writeExport } from './export'
import { editStateFor, saveEditsAndDerivatives } from './paths'
import { cacheUsage, cleanCache, countMissing, removeMissing } from './cacheUpkeep'
import { getSettings, updateSettings } from './settings'
import { RELEASES, type UpdateService } from './updates'
import { listTrashLog, trashMedia, trashSummary } from './trash'
import { trashItem } from './trashItem'
import type { ContentSearch } from './contentSearch'
import type { PhoneService } from './phone/service'
import type { PhoneSync } from './phone/sync'
import { saveFrame } from './video/frame'
import type { VideoEditor } from './video/edit'

type Handlers = { [K in InvokeMethod]?: (...args: Parameters<PicxInvokeApi[K]>) => ReturnType<PicxInvokeApi[K]> | Awaited<ReturnType<PicxInvokeApi[K]>> }

function userError(err: unknown): never {
  if (err instanceof FolderOverlapError) throw new Error(USER_ERRORS.alreadyIncluded)
  if (err instanceof CollectionExistsError) throw new Error(USER_ERRORS.collectionExists)
  if (err instanceof AlbumExistsError) throw new Error(USER_ERRORS.albumExists)
  throw err
}

export interface IpcHooks {
  onSettingsChanged?(now: AppSettings, before: AppSettings): void
  canSelfUpdate?(): boolean
  updates?: UpdateService
  phones?: PhoneService
  sync?: PhoneSync
  search?: ContentSearch
  /** Photos whose words aren't read yet (0 when no text model is downloaded). */
  unread?(): number
  video?: VideoEditor
  tokens?: ProbeTokens
  onVideoProgress?(done: number): void
}

export function registerIpc(svc: LibraryService, analysis: AnalysisService, extra: Handlers = {}, hooks: IpcHooks = {}): void {
  const db = svc.db
  const sync = (): PhoneSync => {
    if (!hooks.sync) throw new Error(USER_ERRORS.notFound)
    return hooks.sync
  }
  const exported = new Set<string>()
  const chosenDirs = new Set<string>()
  const pathOf = (id: number): string => {
    const m = getById(db, id)
    if (!m) throw new Error(USER_ERRORS.notFound)
    return m.path
  }
  const handlers: Handlers = {
    addFolder: async () => {
      const win = BrowserWindow.getFocusedWindow()
      const r = win
        ? await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] })
        : await dialog.showOpenDialog({ properties: ['openDirectory'] })
      if (r.canceled || !r.filePaths[0]) return null
      return svc.addFolderPath(r.filePaths[0]).catch(userError)
    },
    addFolderPath: (path) => svc.addFolderPath(path).catch(userError),
    removeFolder: (id) => svc.removeFolder(id),
    listFolders: () => listFolders(db),
    phoneStatus: () => hooks.phones?.status() ?? [],
    setPhoneArchive: async (phoneId, path) => {
      const phones = hooks.phones
      if (!phones) throw new Error(USER_ERRORS.notFound)
      let dir = path
      if (dir == null) {
        const suggested = phones.status().find((p) => p.id === phoneId)?.suggestedArchive
        const win = BrowserWindow.getFocusedWindow()
        const opts: Electron.OpenDialogOptions = {
          properties: ['openDirectory', 'createDirectory'],
          defaultPath: suggested ? dirname(suggested) : undefined,
          buttonLabel: 'Keep photos here'
        }
        const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
        if (r.canceled || !r.filePaths[0]) return null
        dir = r.filePaths[0]
      }
      await phones.setArchive(phoneId, dir)
      return dir
    },
    copyAgain: (phoneId) => hooks.phones?.copyAgain(phoneId) ?? Promise.resolve(),
    phoneRemovals: (phoneId) => hooks.phones?.removals(phoneId) ?? [],
    removeFromPhone: (phoneId, itemIds) => hooks.phones?.removeFromPhone(phoneId, itemIds) ?? Promise.resolve({ removed: 0, skipped: [] }),
    phoneSync: () => sync().state(),
    setPhoneSync: (on) => (on ? sync().turnOn() : sync().turnOff()),
    setPhoneSyncFolder: (path, on) => {
      if (on && !listFolders(db).some((f) => f.path === path)) throw new Error(USER_ERRORS.notFound)
      sync().setFolder(path, on)
    },
    phoneSyncExisting: () => sync().sendExisting(),
    phoneSyncNewCode: () => sync().newCode(),
    phoneSyncRendered: (id, version, png) => sync().rendered(id, version, png),
    queryMedia: (q, offset, limit) => listMedia(db, q, offset, Math.min(limit, 2000)),
    searchContent: async (text) => ({
      ...(await (hooks.search?.search(text) ?? Promise.resolve({ token: null, unanalyzed: 0 }))),
      unread: hooks.unread?.() ?? 0
    }),
    countMedia: (q) => countMedia(db, q),
    mediaPosition: (q, id) => mediaPosition(db, q, id),
    listDirs: (folderId) => listDirs(db, folderId),
    locateMedia: (id) => locateMedia(db, id),
    timeline: (q) => timeline(db, q),
    getMedia: (id) => getDetail(db, id),
    setRating: (ids, rating) => {
      setRating(db, ids, rating)
      svc.changed()
    },
    setFlag: (ids, flag) => {
      setFlag(db, ids, flag)
      svc.changed()
    },
    listCameras: () => listCameras(db),
    listPeople: () => listPeople(db),
    namePerson: (id, name) => {
      namePerson(db, id, name)
      svc.changed()
    },
    mergePeople: (into, from) => {
      mergePeople(db, into, from)
      svc.changed()
    },
    setPersonHidden: (id, hidden) => {
      setPersonHidden(db, id, hidden)
      svc.changed()
    },
    excludeFromPerson: (id, ids, wholeGroups) => {
      excludeFromPerson(db, id, ids, wholeGroups)
      svc.changed()
    },
    putBackInPerson: (id, ids) => {
      putBackInPerson(db, id, ids)
      svc.changed()
    },
    setFindPeople: async (on, erase) => {
      setFindPeople(db, on, erase)
      svc.changed()
      if (on) await analysis.analyze({ kind: 'library' }, 'auto')
    },
    listCollections: () => listCollections(db),
    saveSearch: async (text, name) => {
      if (!hooks.search) throw new Error(USER_ERRORS.notFound)
      let id = 0
      try {
        id = addSavedSearch(db, text, name, await hooks.search.embed(text))
      } catch (e) {
        userError(e)
      }
      await hooks.search.refresh().catch(() => undefined) // it fills at the next analysis
      svc.changed()
      return listCollections(db).find((c) => c.id === id)!
    },
    renameCollection: (id, name) => {
      renameCollection(db, id, name)
      svc.changed()
    },
    setCollectionHidden: (id, hidden) => {
      setCollectionHidden(db, id, hidden)
      svc.changed()
    },
    deleteCollection: (id) => {
      deleteCollection(db, id)
      svc.changed()
    },
    excludeFromCollection: (id, ids, wholeGroups) => {
      excludeFromCollection(db, id, ids, wholeGroups)
      svc.changed()
    },
    putBackInCollection: (id, ids) => {
      putBackInCollection(db, id, ids)
      svc.changed()
    },
    refreshCollections: async () => {
      await hooks.search?.refresh().catch(() => undefined) // no engine: show what there is
      svc.changed()
    },
    listAlbums: () => listAlbums(db),
    createAlbum: async (name) => {
      try {
        return createAlbum(db, name)
      } catch (e) {
        return userError(e)
      } finally {
        svc.changed()
      }
    },
    renameAlbum: async (id, name) => {
      try {
        renameAlbum(db, id, name)
      } catch (e) {
        userError(e)
      }
      svc.changed()
    },
    deleteAlbum: (id) => {
      deleteAlbum(db, id)
      svc.changed()
    },
    addToAlbum: (albumId, ids) => {
      addToAlbum(db, albumId, ids)
      svc.changed()
    },
    removeFromAlbum: (albumId, ids) => {
      removeFromAlbum(db, albumId, ids)
      svc.changed()
    },
    revealInFolder: (id) => shell.showItemInFolder(pathOf(id)),
    openFolder: async (folderId, dirPath) => {
      // Only directories inside a library folder, and only ones that exist.
      const folder = listFolders(db).find((f) => f.id === folderId)
      if (!folder || !libraryDirAllowed(folder.path, dirPath)) throw new Error(USER_ERRORS.notFound)
      if (!statSync(dirPath, { throwIfNoEntry: false })?.isDirectory()) throw new Error(USER_ERRORS.notFound)
      const err = await shell.openPath(dirPath)
      if (err) throw new Error(err)
    },
    trash: async (ids) => {
      const r = await trashMedia(db, ids, trashItem)
      svc.changed()
      return r
    },
    listTrashLog: () => listTrashLog(db),
    trashSummary: (ids) => trashSummary(db, ids),
    keepBestPlan: (groupId) => keepBestPlan(db, groupId),
    getStatus: () => svc.status,
    getEdits: (id) => editStateFor(db, svc.userData, id),
    saveEdits: async (id, params, previewJpeg) => {
      if (!getById(db, id)) throw new Error(USER_ERRORS.notFound)
      const version = await saveEditsAndDerivatives(db, svc.userData, id, params, Buffer.from(previewJpeg))
      svc.changed()
      return version
    },
    canEditVideo: () => hooks.video?.available ?? false,
    saveVideo: async (job) => {
      if (!hooks.video) throw new Error(USER_ERRORS.notFound)
      const path = await hooks.video.save(job, { clips: job.clips.map((c) => pathOf(c.id)), music: job.music ? (hooks.tokens?.get(job.music.token) ?? null) : null }, (p) => hooks.onVideoProgress?.(p))
      if (path) exported.add(path)
      return path ? { path } : null
    },
    chooseMusic: async () => {
      const win = BrowserWindow.getFocusedWindow()
      const opts = { properties: ['openFile' as const], filters: [{ name: 'Music', extensions: ['mp3', 'm4a', 'aac', 'wav', 'aif', 'aiff', 'flac'] }] }
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
      if (r.canceled || !r.filePaths[0] || !hooks.tokens) return null
      return { token: hooks.tokens.register(r.filePaths[0]), name: basename(r.filePaths[0]) }
    },
    cancelVideo: () => hooks.video?.cancel(),
    saveFrame: async (id, png, atMs) => {
      const m = getById(db, id)
      if (!m) throw new Error(USER_ERRORS.notFound)
      const path = await saveFrame(m.path, Buffer.from(png.buffer, png.byteOffset, png.byteLength), m.takenAt, atMs)
      exported.add(path)
      return { path }
    },
    listPresets: () => listPresets(db),
    savePresets: (list) => savePresets(db, list),
    recordBulkRun: (label, entries) => recordBulkRun(db, label, entries),
    getBulkRun: () => getBulkRun(db),
    clearBulkRun: () => clearBulkRun(db),
    listWatermarks: () => listWatermarks(db),
    saveWatermarks: (list) => saveWatermarks(db, list, join(svc.userData, 'watermarks')),
    chooseWatermarkLogo: async () => {
      const win = BrowserWindow.getFocusedWindow()
      const opts = {
        properties: ['openFile'] as 'openFile'[],
        filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
      }
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
      if (r.canceled || !r.filePaths[0]) return null
      return importLogo(r.filePaths[0], join(svc.userData, 'watermarks'))
    },
    getExportWatermark: () => getExportWatermark(db),
    setExportWatermark: (name) => setExportWatermark(db, name),
    chooseExportFolder: async () => {
      const win = BrowserWindow.getFocusedWindow()
      const opts = { properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[] }
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
      if (r.canceled || !r.filePaths[0]) return null
      chosenDirs.add(r.filePaths[0])
      return r.filePaths[0]
    },
    exportImage: async (id, png, opts) => {
      const m = getById(db, id)
      if (!m) throw new Error(USER_ERRORS.notFound)
      const req = exportRequest(opts, dirname(m.path), chosenDirs)
      if (!statSync(req.dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error('PICX_EXPORT_FAILED: That folder no longer exists.')
      const target = await exportTargetPath(req.dir, basename(m.path, extname(m.path)), EXPORT_EXT[req.format])
      // no copy of the (possibly huge) rendered image: view the IPC buffer as-is
      const bytes = Buffer.from(png.buffer, png.byteOffset, png.byteLength)
      const r = await writeExport(m.path, bytes, target, req.format, req.quality)
      exported.add(r.path)
      return r
    },
    revealExport: async (path) => {
      if (exported.has(path)) shell.showItemInFolder(path)
    },
    revertEdits: (id) => {
      revertEdits(db, id)
      svc.changed()
    },
    listGroups: (filter, offset, limit) => listGroups(db, filter, offset, Math.min(limit, 500)),
    countGroups: (filter) => countGroups(db, filter),
    getGroup: (id) => getGroup(db, id),
    setDecision: (ids, decision) => {
      setDecision(db, ids, decision)
      svc.changed()
      analysis.emit('groupsChanged')
    },
    groupTogether: async (ids) => {
      groupTogether(db, ids)
      await analysis.analyze({ kind: 'library' }, 'regroup')
    },
    removeFromGroup: async (mediaId, groupId) => {
      removeFromGroup(db, mediaId, groupId)
      await analysis.analyze({ kind: 'library' }, 'regroup')
    },
    ungroup: async (groupId) => {
      ungroup(db, groupId)
      await analysis.analyze({ kind: 'library' }, 'regroup')
    },
    resetGroup: async (groupId) => {
      resetGroup(db, groupId)
      await analysis.analyze({ kind: 'library' }, 'regroup')
    },
    getSettings: () => getSettings(db),
    updateSettings: async (patch) => {
      const before = getSettings(db)
      const after = updateSettings(db, patch)
      if (after.groupingStrictness !== before.groupingStrictness) await analysis.analyze({ kind: 'library' }, 'regroup')
      hooks.onSettingsChanged?.(after, before)
      return after
    },
    cacheUsage: () => cacheUsage(svc.userData),
    cleanCache: () => cleanCache(db, svc.userData),
    countMissing: () => countMissing(db),
    removeMissing: () => {
      const n = removeMissing(db)
      if (n) svc.changed()
      return n
    },
    getUpdateStatus: () => hooks.updates?.state ?? { state: 'idle' },
    checkForUpdates: async () => {
      await hooks.updates?.check(true)
    },
    downloadUpdate: async () => {
      await hooks.updates?.download()
    },
    installUpdate: async () => hooks.updates?.install(),
    openReleasePage: async () => {
      const s = hooks.updates?.state
      await shell.openExternal(s?.state === 'available' && s.url?.startsWith(RELEASES + '/') ? s.url : RELEASES)
    },
    openCrashFolder: async () => {
      await shell.openPath(app.getPath('crashDumps'))
    },
    appInfo: () => ({ version: app.getVersion(), platform: process.platform, canSelfUpdate: hooks.canSelfUpdate?.() ?? false }),
    getStrictness: () => getStrictness(db),
    setStrictness: async (s) => {
      setStrictness(db, s)
      await analysis.analyze({ kind: 'library' }, 'regroup')
    },
    analyze: (scope, mode) => analysis.analyze(scope, mode, true),
    pauseAnalysis: () => analysis.pause(),
    resumeAnalysis: () => analysis.resume(),
    cancelAnalysis: () => analysis.cancel(),
    getAnalysisStatus: () => analysis.status,
    reportActivity: () => analysis.reportActivity(),
    rejectedIds: () =>
      (db.prepare("SELECT rd.media_id AS id FROM review_decisions rd JOIN media m ON m.id = rd.media_id WHERE rd.decision = 'reject' AND m.status = 'ok'").all() as { id: number }[]).map((r) => r.id),
    ...extra
  }
  for (const [name, fn] of Object.entries(handlers)) {
    ipcMain.handle(channel(name as InvokeMethod), (_e, ...args) => (fn as (...a: unknown[]) => unknown)(...args))
  }
}
