import { contextBridge, ipcRenderer, webUtils } from 'electron'
import {
  INVOKE_METHODS, channel, EVT_ANALYSIS_STATUS, EVT_GROUPS_CHANGED, EVT_LIBRARY_CHANGED, EVT_STATUS, EVT_UPDATE_STATUS, EVT_PHONE_STATUS, EVT_PHONE_SYNC, EVT_CLIP_ITEMS, EVT_MODELS, EVT_QUICK, EVT_SHOW_MEDIA, EVT_VIDEO_PROGRESS, type LibraryStatus,
  type PicxApi
} from '@shared/api'
import type { AnalysisStatus, PhoneStatus, PhoneSyncState, UpdateState } from '@shared/types'

const api: Record<string, unknown> = {}
for (const m of INVOKE_METHODS) api[m] = (...args: unknown[]) => ipcRenderer.invoke(channel(m), ...args)

function subscribe<T>(evt: string, cb: (v: T) => void): () => void {
  const fn = (_: unknown, v: T): void => cb(v)
  ipcRenderer.on(evt, fn)
  return () => ipcRenderer.removeListener(evt, fn)
}

api.onLibraryChanged = (cb: () => void) => subscribe(EVT_LIBRARY_CHANGED, cb)
api.onStatus = (cb: (s: LibraryStatus) => void) => subscribe(EVT_STATUS, cb)
api.onAnalysisStatus = (cb: (s: AnalysisStatus) => void) => subscribe(EVT_ANALYSIS_STATUS, cb)
api.onGroupsChanged = (cb: () => void) => subscribe(EVT_GROUPS_CHANGED, cb)
api.onUpdateStatus = (cb: (s: UpdateState) => void) => subscribe(EVT_UPDATE_STATUS, cb)
api.onPhoneStatus = (cb: (s: PhoneStatus[]) => void) => subscribe(EVT_PHONE_STATUS, cb)
api.onPhoneSync = (cb: (s: PhoneSyncState) => void) => subscribe(EVT_PHONE_SYNC, cb)
api.onClipItems = (cb: () => void) => subscribe(EVT_CLIP_ITEMS, cb)
api.onModels = (cb: () => void) => subscribe(EVT_MODELS, cb)
api.onVideoProgress = (cb: (done: number) => void) => subscribe(EVT_VIDEO_PROGRESS, cb)
api.onQuick = (cb: () => void) => subscribe(EVT_QUICK, cb)
api.onShowMedia = (cb: () => void) => subscribe(EVT_SHOW_MEDIA, cb)
api.getPathForFile = (file: File) => webUtils.getPathForFile(file)

contextBridge.exposeInMainWorld('picx', api as unknown as PicxApi)
