import type { Box } from './eraseAreas'
import type {
  Album,
  AppSettings,
  ClipItem,
  DefaultViewer,
  UserPreset,
  Watermark,
  BulkUndoEntry,
  BulkUndoRun,
  QuickInfo,
  QuickState,
  Collection,
  AnalysisMode,
  UpdateState,
  AnalysisScope,
  AnalysisStatus,
  Decision,
  ExportFormat,
  Flag,
  Folder,
  GroupDetail,
  GroupSummary,
  MediaDetail,
  MediaItem,
  MediaQuery,
  Person,
  PhoneRemoval,
  PhoneRemovalResult,
  PhoneStatus,
  PhoneSyncState,
  Strictness,
  TimelineBucket,
  TrashLogEntry,
  TrashResult
} from './types'
import type { VideoJob } from './videoEdits'
import type { EditParams, FaceSpot, Stroke } from './edits'
import type { ModelInfo } from './models'

export interface LibraryStatus {
  scanning: boolean
  seen: number
  thumbsPending: number
}

/** Methods exposed to the renderer as window.picx (invoke-style, all async). */
/** An entry of a right-click menu: a separator, or something to choose. */
export type MenuEntry =
  { separator: true } | { id: string; label: string; enabled?: boolean; submenu?: MenuEntry[] }

export interface PicxInvokeApi {
  addFolder(): Promise<Folder | null>
  addFolderPath(path: string): Promise<Folder>
  removeFolder(id: number): Promise<void>
  listFolders(): Promise<Folder[]>
  queryMedia(q: MediaQuery, offset: number, limit: number): Promise<MediaItem[]>
  /** Photos that look like these words: `token` goes in MediaQuery.search (null: content search can't run). */
  /** unread: photos whose words (text in photos) aren't read yet. */
  searchContent(text: string): Promise<{ token: number | null; unanalyzed: number; unread?: number }>
  countMedia(q: MediaQuery): Promise<number>
  timeline(q: MediaQuery): Promise<TimelineBucket[]>
  getMedia(id: number): Promise<MediaDetail | null>
  setRating(ids: number[], rating: number): Promise<void>
  setFlag(ids: number[], flag: Flag): Promise<void>
  listCameras(): Promise<string[]>
  listAlbums(): Promise<Album[]>
  createAlbum(name: string): Promise<Album>
  renameAlbum(id: number, name: string): Promise<void>
  deleteAlbum(id: number): Promise<void>
  addToAlbum(albumId: number, ids: number[]): Promise<void>
  removeFromAlbum(albumId: number, ids: number[]): Promise<void>
  listCollections(): Promise<Collection[]>
  /** Keep a search's words as a collection over the whole library. */
  saveSearch(text: string, name: string): Promise<Collection>
  renameCollection(id: number, name: string): Promise<void>
  setCollectionHidden(id: number, hidden: boolean): Promise<void>
  deleteCollection(id: number): Promise<void>
  /** wholeGroups: also every photo in their groups of similar photos. */
  excludeFromCollection(id: number, mediaIds: number[], wholeGroups: boolean): Promise<void>
  putBackInCollection(id: number, mediaIds: number[]): Promise<void>
  listPeople(): Promise<Person[]>
  namePerson(id: number, name: string): Promise<void>
  mergePeople(into: number, from: number[]): Promise<void>
  setPersonHidden(id: number, hidden: boolean): Promise<void>
  excludeFromPerson(id: number, mediaIds: number[], wholeGroups: boolean): Promise<void>
  putBackInPerson(id: number, mediaIds: number[]): Promise<void>
  /** Turn People on or off; erase (when off) removes all face data, names and corrections. */
  setFindPeople(on: boolean, erase?: boolean): Promise<void>
  /** Recompute which photos are in each collection. */
  refreshCollections(): Promise<void>
  trash(ids: number[]): Promise<TrashResult>
  listTrashLog(): Promise<TrashLogEntry[]>
  /** Open the file in another app than picx. */
  openExternal(id: number): Promise<void>
  revealInFolder(id: number): Promise<void>
  getStatus(): Promise<LibraryStatus>
  listGroups(
    filter: { needsReview?: boolean },
    offset: number,
    limit: number
  ): Promise<GroupSummary[]>
  countGroups(filter: { needsReview?: boolean }): Promise<number>
  getGroup(id: number): Promise<GroupDetail | null>
  setDecision(ids: number[], decision: Decision | null): Promise<void>
  groupTogether(ids: number[]): Promise<void>
  removeFromGroup(mediaId: number, groupId: number): Promise<void>
  ungroup(groupId: number): Promise<void>
  resetGroup(groupId: number): Promise<void>
  getStrictness(): Promise<Strictness>
  setStrictness(s: Strictness): Promise<void>
  analyze(scope: AnalysisScope, mode: AnalysisMode): Promise<void>
  pauseAnalysis(): Promise<void>
  resumeAnalysis(): Promise<void>
  cancelAnalysis(): Promise<void>
  getAnalysisStatus(): Promise<AnalysisStatus>
  reportActivity(): Promise<void>
  rejectedIds(): Promise<number[]>
  /** derivativesReady: false when the edited thumb/preview must be re-rendered (e.g. the file changed). */
  getEdits(
    id: number
  ): Promise<{ params: EditParams; version: number; derivativesReady: boolean } | null>
  saveEdits(id: number, params: EditParams, previewJpeg: Uint8Array): Promise<number>
  revertEdits(id: number): Promise<void>
  /** The user's own editor presets. */
  listPresets(): Promise<UserPreset[]>
  savePresets(list: UserPreset[]): Promise<UserPreset[]>
  /** Where the text lines are on a photo (0–1 of it), reading it now if needed; null without the text model. */
  readTextBoxes(id: number): Promise<Box[] | null>
  /** Keep this as the bulk change to undo (replacing the last one); an empty list changes nothing. */
  recordBulkRun(label: string, entries: BulkUndoEntry[]): Promise<void>
  getBulkRun(): Promise<BulkUndoRun | null>
  clearBulkRun(): Promise<void>
  /** The user's named watermarks, for exports. */
  listWatermarks(): Promise<Watermark[]>
  /** Keep this list (cleaned); logos no watermark uses are deleted. */
  saveWatermarks(list: Watermark[]): Promise<Watermark[]>
  /** Pick a picture to be a watermark's logo; its sha256, or null when cancelled. */
  chooseWatermarkLogo(): Promise<string | null>
  /** The watermark last chosen for export (null: none, or it no longer exists). */
  getExportWatermark(): Promise<string | null>
  setExportWatermark(name: string | null): Promise<void>
  /** Whether videos can be trimmed, rotated and muted here. */
  canEditVideo(): Promise<boolean>
  /** Save an edited video as a new file beside the (first) original; null when cancelled. Progress arrives through onVideoProgress. */
  saveVideo(job: VideoJob): Promise<{ path: string } | null>
  /** Ask for a music file to put under a video; it plays from picx://probe/<token>. */
  chooseMusic(): Promise<{ token: string; name: string } | null>
  cancelVideo(): Promise<void>
  /** Save a frame of a video (PNG) as a photo beside it. */
  saveFrame(id: number, png: Uint8Array, atMs: number): Promise<{ path: string }>
  /** Folder picker for exports; null when cancelled. */
  chooseExportFolder(): Promise<string | null>
  /** Write rendered PNG bytes as a new file (next to the original when dir is null). Never overwrites. */
  exportImage(
    id: number,
    png: Uint8Array,
    opts: { format: ExportFormat; quality?: number; dir: string | null }
  ): Promise<{ path: string }>
  /** Reveal a file this session exported. */
  revealExport(path: string): Promise<void>
  getSettings(): Promise<AppSettings>
  updateSettings(patch: Partial<AppSettings>): Promise<AppSettings>
  openCrashFolder(): Promise<void>
  cacheUsage(): Promise<{ bytes: number; files: number }>
  cleanCache(): Promise<{ removed: number; freedBytes: number }>
  countMissing(): Promise<number>
  removeMissing(): Promise<number>
  getUpdateStatus(): Promise<UpdateState>
  /** The user pressed "Check now" (works even with automatic checks off). */
  checkForUpdates(): Promise<void>
  downloadUpdate(): Promise<void>
  installUpdate(): Promise<void>
  openReleasePage(): Promise<void>
  appInfo(): Promise<{ version: string; platform: string; canSelfUpdate: boolean }>
  /** Photos "keep best, delete others" would move to the trash: in every group, or in one. */
  keepBestPlan(groupId?: number): Promise<{ groups: number; ids: number[] }>
  /** Linked files (Live Photo videos, RAW files, sidecars) that would go to the trash with these items. */
  trashSummary(
    ids: number[]
  ): Promise<{ live: number; raw: number; original: number; other: number }>
  /** Index of a media item in a query's order, or −1. */
  mediaPosition(q: MediaQuery, id: number): Promise<number>
  /** Directories of a library folder that hold items, with direct counts. */
  listDirs(folderId: number): Promise<{ path: string; count: number }[]>
  /** Library folder and directory of an item. */
  locateMedia(id: number): Promise<{ folderId: number; dir: string } | null>
  /** Open a directory of a library folder in Finder / Explorer. */
  openFolder(folderId: number, dirPath: string): Promise<void>
  /** Connected phones. */
  phoneStatus(): Promise<PhoneStatus[]>
  /** Where to keep a phone's photos: the given folder, or (null) one the user picks. Resolves to the folder, or null if cancelled. */
  setPhoneArchive(phoneId: number, path: string | null): Promise<string | null>
  /** Copy again the phone photos whose laptop files were deleted outside picx. */
  copyAgain(phoneId: number): Promise<void>
  /** Photos deleted in picx that are still on the phone. */
  phoneRemovals(phoneId: number): Promise<PhoneRemoval[]>
  /** Permanently delete these photos from the connected phone (after checking each one is the photo picx copied). */
  removeFromPhone(phoneId: number, itemIds: number[]): Promise<PhoneRemovalResult>
  /** Send to phone (a page on the iPhone, opened by QR code, saves new photos over Wi-Fi). */
  phoneSync(): Promise<PhoneSyncState>
  setPhoneSync(on: boolean): Promise<void>
  setPhoneSyncFolder(path: string, on: boolean): Promise<void>
  /** Also send what the chosen folders held when they were chosen. */
  phoneSyncExisting(): Promise<void>
  /** A new QR code; phones set up with the old one can no longer connect. */
  phoneSyncNewCode(): Promise<void>
  /** The finished copy (PNG) of an edited photo to send, or null if it couldn't be rendered. */
  phoneSyncRendered(id: number, version: number, png: Uint8Array | null): Promise<void>
  getPathForFile(file: File): string
  /** The library photo to show because the user opened its file (once). */
  takeShowMedia(): Promise<number | null>
  /** Quick window: files opened from outside the library. */
  quickState(): Promise<QuickState | null>
  quickReveal(token: string): Promise<void>
  quickOpenElsewhere(token: string): Promise<void>
  /** Add the file's folder to the library and show the file there. */
  quickAddFolder(token: string): Promise<void>
  /** Copy the photo as shown: turned this many quarters clockwise. */
  quickCopy(token: string, turns: number): Promise<void>
  quickInfo(token: string): Promise<QuickInfo>
  /** Names of the linked files that would go to the trash with this one. */
  quickTrashPlan(token: string): Promise<string[]>
  /** Move to the trash what quickTrashPlan said for this file. */
  quickTrash(token: string): Promise<void>
  /** Copy a library photo's original, or an edited one already rendered. */
  copyMedia(id: number): Promise<void>
  copyPng(png: Uint8Array): Promise<void>
  /** Copy library items as files, to paste in Finder, File Explorer or another app: originals, or what prepareCopy made. */
  copyFiles(items: { id: number; prepared?: string }[]): Promise<void>
  /** A copy of an edited photo, from its rendering, for copyFiles: names it. */
  prepareCopy(id: number, png: Uint8Array): Promise<string>
  /** The system's own menu, here and now: what was chosen, or null. */
  popupMenu(items: MenuEntry[]): Promise<string | null>
  /** The last pictures copied to the clipboard, newest first (while Settings › keepClipboard is on). */
  clipItems(): Promise<ClipItem[]>
  clipRemove(id: string): Promise<void>
  clipClear(): Promise<void>
  /** Put the picture back on the clipboard. */
  clipCopy(id: string): Promise<void>
  /** Save it into the picx Clipboard folder, which joins the library; the library item. */
  clipSave(id: string): Promise<number>
  /** Edits made to it on the Clipboard page, with the picture they make (PNG); null and null take them off. */
  clipSaveEdits(id: string, edits: EditParams | null, png: Uint8Array | null): Promise<void>
  /** AI models in the catalog, with what is downloaded. */
  listModels(): Promise<ModelInfo[]>
  /** Fetch the latest catalog from the picx repo first (falls back to the last good copy). */
  refreshModels(): Promise<ModelInfo[]>
  /** Download and check a model; progress and the result arrive through onModels and listModels. */
  addModel(id: string): Promise<void>
  /** Cancel its download, or delete it and the styled pictures made with it. */
  removeModel(id: string): Promise<void>
  /** How many photos' edits use this style. */
  modelUsage(id: string): Promise<number>
  /** Ask for a picture whose look "your own style" copies; returns its ref, or null when cancelled. */
  pickStylePicture(): Promise<string | null>
  /** Open a listed model's licence or source page in the browser (only the catalog's own links). */
  openModelLink(id: string, which: 'licence' | 'source'): Promise<void>
  /** The faces on a library photo (its id) or Clipboard picture (`clip-<id>`), for accessories; [] when none or unknown. */
  /** strict: an error when the engine can't tell, instead of none. */
  findFaces(target: string, strict?: boolean): Promise<FaceSpot[]>
  /** Have the erase model fill in what these strokes cover; the patch is then at picx://erase/<target>/<hash>. */
  makeErasure(
    target: string,
    strokes: Stroke[]
  ): Promise<
    { hash: string; box: { x: number; y: number; w: number; h: number } } | { missing: string }
  >
  /** A PNG enlarged 2 or 4 times by the downloaded enlarging model. */
  enlargeImage(png: Uint8Array, scale: 2 | 4): Promise<Uint8Array>
  /** Save it and have Send to phone send it; 'off' (nothing done) while Send to phone is off. */
  clipSend(id: string): Promise<'waiting' | 'off'>
  /** A photo as a JPEG to print, as shown: turned this many quarters, or a library photo's original. */
  quickPrintable(token: string, turns: number): Promise<Uint8Array>
  printable(id: number): Promise<Uint8Array>
  /** macOS's Share menu, for the file itself; for an edited photo, for the given rendering. */
  quickShare(token: string): Promise<void>
  shareMedia(id: number, png?: Uint8Array): Promise<void>
  /** Show the library window. */
  openLibrary(): Promise<void>
  /** Whether picx opens the computer's photos and videos; with `set`, after asking the system to make it so. */
  defaultViewer(set?: 'photos' | 'videos'): Promise<DefaultViewer>
}

export interface PicxEventsApi {
  onLibraryChanged(cb: () => void): () => void
  onStatus(cb: (s: LibraryStatus) => void): () => void
  onAnalysisStatus(cb: (s: AnalysisStatus) => void): () => void
  onGroupsChanged(cb: () => void): () => void
  onUpdateStatus(cb: (s: UpdateState) => void): () => void
  onPhoneStatus(cb: (s: PhoneStatus[]) => void): () => void
  onPhoneSync(cb: (s: PhoneSyncState) => void): () => void
  onQuick(cb: () => void): () => void
  onVideoProgress(cb: (done: number) => void): () => void
  onShowMedia(cb: () => void): () => void
  onClipItems(cb: () => void): () => void
  onModels(cb: () => void): () => void
}

export type PicxApi = PicxInvokeApi & PicxEventsApi

export const INVOKE_METHODS = [
  'addFolder',
  'addFolderPath',
  'removeFolder',
  'listFolders',
  'queryMedia',
  'countMedia',
  'timeline',
  'getMedia',
  'setRating',
  'setFlag',
  'listCameras',
  'listAlbums',
  'createAlbum',
  'renameAlbum',
  'deleteAlbum',
  'addToAlbum',
  'removeFromAlbum',
  'trash',
  'listTrashLog',
  'openExternal',
  'revealInFolder',
  'getStatus',
  'listGroups',
  'countGroups',
  'getGroup',
  'setDecision',
  'groupTogether',
  'removeFromGroup',
  'ungroup',
  'resetGroup',
  'getStrictness',
  'setStrictness',
  'analyze',
  'pauseAnalysis',
  'resumeAnalysis',
  'cancelAnalysis',
  'getAnalysisStatus',
  'reportActivity',
  'rejectedIds',
  'getEdits',
  'saveEdits',
  'revertEdits',
  'chooseExportFolder',
  'exportImage',
  'revealExport',
  'getSettings',
  'updateSettings',
  'openCrashFolder',
  'appInfo',
  'cacheUsage',
  'cleanCache',
  'countMissing',
  'removeMissing',
  'getUpdateStatus',
  'checkForUpdates',
  'downloadUpdate',
  'installUpdate',
  'openReleasePage',
  'keepBestPlan',
  'trashSummary',
  'mediaPosition',
  'listDirs',
  'locateMedia',
  'openFolder',
  'phoneStatus',
  'setPhoneArchive',
  'copyAgain',
  'phoneRemovals',
  'removeFromPhone',
  'searchContent',
  'phoneSync',
  'setPhoneSync',
  'setPhoneSyncFolder',
  'phoneSyncExisting',
  'phoneSyncNewCode',
  'phoneSyncRendered',
  'listCollections',
  'saveSearch',
  'renameCollection',
  'setCollectionHidden',
  'deleteCollection',
  'excludeFromCollection',
  'putBackInCollection',
  'refreshCollections',
  'listPeople',
  'namePerson',
  'mergePeople',
  'setPersonHidden',
  'excludeFromPerson',
  'putBackInPerson',
  'setFindPeople',
  'takeShowMedia',
  'quickState',
  'quickReveal',
  'quickOpenElsewhere',
  'quickAddFolder',
  'quickCopy',
  'quickInfo',
  'quickTrashPlan',
  'quickTrash',
  'copyMedia',
  'copyPng',
  'copyFiles',
  'prepareCopy',
  'popupMenu',
  'clipItems',
  'clipRemove',
  'clipClear',
  'clipCopy',
  'clipSave',
  'clipSend',
  'clipSaveEdits',
  'quickPrintable',
  'printable',
  'quickShare',
  'shareMedia',
  'listPresets',
  'savePresets',
  'readTextBoxes',
  'recordBulkRun',
  'getBulkRun',
  'clearBulkRun',
  'listWatermarks',
  'saveWatermarks',
  'chooseWatermarkLogo',
  'getExportWatermark',
  'setExportWatermark',
  'canEditVideo',
  'saveVideo',
  'chooseMusic',
  'cancelVideo',
  'saveFrame',
  'openLibrary',
  'defaultViewer',
  'listModels',
  'refreshModels',
  'addModel',
  'removeModel',
  'modelUsage',
  'pickStylePicture',
  'openModelLink',
  'findFaces',
  'makeErasure',
  'enlargeImage'
] as const satisfies readonly (keyof PicxInvokeApi)[]

export type InvokeMethod = (typeof INVOKE_METHODS)[number]

export const channel = (m: InvokeMethod): string => `picx:${m}`
export const EVT_LIBRARY_CHANGED = 'picx:event:libraryChanged'
export const EVT_STATUS = 'picx:event:status'
export const EVT_ANALYSIS_STATUS = 'picx:event:analysisStatus'
export const EVT_GROUPS_CHANGED = 'picx:event:groupsChanged'
export const EVT_UPDATE_STATUS = 'picx:event:updateStatus'
export const EVT_PHONE_STATUS = 'picx:event:phoneStatus'
export const EVT_PHONE_SYNC = 'picx:event:phoneSync'
export const EVT_CLIP_ITEMS = 'picx:event:clipItems'
export const EVT_MODELS = 'picx:event:models'
export const EVT_VIDEO_PROGRESS = 'picx:event:videoProgress'
export const EVT_QUICK = 'picx:event:quick'
export const EVT_SHOW_MEDIA = 'picx:event:showMedia'

/** Errors crossing IPC lose their class; we encode a code in the message. */
export const USER_ERRORS = {
  alreadyIncluded: 'PICX_ALREADY_INCLUDED',
  albumExists: 'PICX_ALBUM_EXISTS',
  collectionExists: 'PICX_COLLECTION_EXISTS',
  notFound: 'PICX_NOT_FOUND',
  notAFolder: 'PICX_NOT_A_FOLDER'
} as const
