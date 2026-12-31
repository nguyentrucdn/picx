import type { EditParams, Look } from './edits'

export type MediaKind = 'photo' | 'video'
export type Flag = 'none' | 'pick' | 'reject'
export type MediaStatus = 'ok' | 'offline' | 'missing'
export type ThumbState = 'pending' | 'ready' | 'failed' | 'unsupported'
export type CompanionRole = 'live_video' | 'raw' | 'aae' | 'original'

export interface Folder {
  id: number
  path: string
  online: boolean
}

export interface MediaItem {
  id: number
  name: string
  kind: MediaKind
  width: number | null
  height: number | null
  takenAt: number
  rating: number
  flag: Flag
  thumbState: ThumbState
  durationMs: number | null
  companionRoles: CompanionRole[]
  status: MediaStatus
  /** Similar-photo group this item belongs to (null when ungrouped) and that group's size. */
  groupId: number | null
  groupSize: number
  /** 0 when unedited; otherwise the current edit version (keys the edited thumbnails). */
  editVersion: number
}

export interface MediaDetail extends MediaItem {
  path: string
  size: number
  cameraMake: string | null
  cameraModel: string | null
  lat: number | null
  lon: number | null
  /** The place's name (town, region, country), when picx has named it. */
  place: string | null
  orientation: number | null
  companions: { path: string; role: CompanionRole }[]
}

/** Orders for a list of photos; 'album' is the album's own order. */
export type SortOrder = `${'taken' | 'added' | 'name' | 'size' | 'rating'}_${'asc' | 'desc'}` | 'album'

export interface MediaQuery {
  text?: string
  kind?: MediaKind
  folderId?: number
  /** One directory of the library folder (`folderId`), path ending with its separator. */
  dirPath?: string
  /** With dirPath: include everything below that directory. */
  recursive?: boolean
  /** Items in the same directory as this media id (not subfolders). */
  dirOf?: number
  albumId?: number
  /** A collection (topic or saved search), without the photos the user took out of it. */
  collectionId?: number
  /** The photos the user took out of this collection. */
  removedFrom?: number
  /** Photos showing this person. */
  personId?: number
  /** Photos the user said are not this person. */
  removedFromPerson?: number
  /** With text: content-search results (a token from searchContent) to show after the name matches. */
  search?: number
  minRating?: number
  flag?: Flag
  dateFrom?: number
  dateTo?: number
  camera?: string
  /** Only photos with saved edits. */
  edited?: boolean
  /** Within the sections of a search, when it has them. */
  sort: SortOrder
  /** Collapse similar-photo groups to their best photo. */
  stacks?: boolean
}

export interface TimelineBucket {
  key: string
  count: number
  /** Heading to show instead of the month. */
  label?: string
}

export interface Album {
  id: number
  name: string
  count: number
  coverId: number | null
}

/** Photos picx gathered: a ready-made topic, or a saved search. */
export interface Collection {
  id: number
  kind: 'topic' | 'search'
  name: string
  count: number
  /** Photos the user took out of it. */
  removed: number
  coverId: number | null
  hidden: boolean
}

/** Somebody whose face is in the photos. */
export interface Person {
  id: number
  name: string | null
  count: number
  /** Photos the user said are not this person. */
  removed: number
  /** Their clearest face (picx://face/<id>). */
  faceId: number | null
  hidden: boolean
}

export interface TrashResult {
  trashed: number[]
  failed: { id: number; path: string; error: string }[]
}

export interface TrashLogEntry {
  id: number
  path: string
  companionPaths: string[]
  trashedAt: number
}

export type Decision = 'keep' | 'reject' | 'best'
export type Strictness = 'strict' | 'normal' | 'loose'

export interface GroupSummary {
  id: number
  size: number
  bestId: number
  coverIds: number[]
  takenAt: number
  needsReview: boolean
  edited: boolean
}

export interface GroupMember {
  item: MediaItem
  rank: number
  score: number
  reason: string | null
  isBest: boolean
  decision: Decision | null
  isNew: boolean
}

export interface GroupDetail {
  id: number
  members: GroupMember[]
  edited: boolean
}

export type AnalysisScope =
  | { kind: 'library' }
  | { kind: 'folder'; id: number }
  | { kind: 'album'; id: number }
  | { kind: 'ids'; ids: number[] }
  | { kind: 'group'; id: number }

export type AnalysisMode = 'auto' | 'regroup' | 'full'

export interface AnalysisStatus {
  available: boolean
  state: 'idle' | 'running' | 'paused'
  phase: 'analyzing' | 'people' | 'grouping' | null
  done: number
  total: number
  foreground: boolean
}

export type ExportFormat = 'jpeg' | 'png' | 'webp'

/** A picture copied to the clipboard lately (see the Clipboard page). */
export interface ClipItem {
  id: string
  width: number
  height: number
  /** When it was copied, ms. */
  at: number
  /** The library item it was saved as. */
  savedId?: number
  /** Edits made on the Clipboard page (the picture stays out of the library); the original is kept to edit again from. */
  edits?: EditParams
  /** Goes up with each edit: the shown picture changed. */
  editVersion?: number
}

export interface AppSettings {
  autoAnalysis: boolean
  groupingStrictness: Strictness
  checkUpdates: boolean
  crashReports: boolean
  /** Find people in photos (changed only through setFindPeople). */
  findPeople: boolean
  /** Keep the last pictures copied to the clipboard (the Clipboard page). */
  keepClipboard: boolean
}

export type UpdateState =
  | { state: 'idle' | 'checking' | 'none' }
  | { state: 'available'; version: string; manual: boolean; url?: string }
  | { state: 'downloading'; version: string; percent: number }
  | { state: 'ready'; version: string }
  | { state: 'error'; message: string }

/** checking: finding out what's on the phone, so it isn't known yet whether everything is copied. */
export type PhoneState = 'locked' | 'untrusted' | 'needs-archive' | 'archive-unavailable' | 'checking' | 'copying' | 'ready'

export type PhoneKind = 'iphone' | 'android'

/** A connected phone, as the sidebar and the phone screen show it. */
export interface PhoneStatus {
  id: number
  name: string
  kind: PhoneKind
  state: PhoneState
  archivePath: string | null
  /** Where picx suggests keeping the phone's photos (`~/Pictures/<name>`). */
  suggestedArchive: string
  /** Items copied (or linked) in the current run, and how many the run has. */
  done: number
  total: number
  /** Photos deleted in picx that are still on the phone. */
  pendingRemovals: number
  /** Photos whose laptop file was deleted outside picx. */
  stranded: number
  error: string | null
}

/** A photo deleted in picx that is still on the phone, as the removal list shows it. */
export interface PhoneRemoval {
  itemId: number
  /** The phone file picx showed (the edited version of an edited photo). */
  name: string
  capturedAt: number
  /** How many phone files belong to it (edited, original, Live videos, edit files) — all are removed together. */
  files: number
}

export interface PhoneRemovalResult {
  removed: number
  /** changed — the phone now has different content under that name; gone — already deleted on the phone;
   *  failed — the phone was unplugged/locked or refused (e.g. iCloud Photos). Skipped photos stay offered. */
  skipped: { itemId: number; reason: 'changed' | 'gone' | 'failed' }[]
}

/** What the quick window shows: files opened from outside the library. */
export interface QuickState {
  /** Changes when the user opens something else. */
  openId: number
  items: { token: string; name: string; kind: MediaKind; live: boolean }[]
  /** The file to show first. */
  start: string
}

export interface QuickInfo {
  path: string
  name: string
  size: number
  /** When it was taken; for videos, and photos that don't say, when the file was last changed. */
  takenAt: number
  width?: number
  height?: number
  cameraMake?: string
  cameraModel?: string
  lat?: number
  lon?: number
}

/** Whether picx opens the computer's photos and videos; null: picx can't tell or change it, only explain how. */
export type DefaultViewer = { photos: boolean; videos: boolean } | null

/** A look (light, colour and detail) the user saved in the editor. */
export interface UserPreset {
  name: string
  look: Look
}

export type WatermarkPlace = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'centre'

/** A photo's edits before the last bulk change (null: none), and the edit version that change saved. */
export interface BulkUndoEntry {
  mediaId: number
  params: EditParams | null
  versionAfter: number
}
export interface BulkUndoRun {
  label: string
  madeAt: number
  entries: BulkUndoEntry[]
}

/** A mark stamped on exported photos (never on the library's). */
export interface Watermark {
  name: string
  kind: 'text' | 'logo'
  text: string
  /** sha256 of the logo, kept as <userData>/watermarks/<sha256>.png; kind 'logo'. */
  logo: string | null
  place: WatermarkPlace
  /** The mark's width, as a share (%) of the photo's width: 2–80. */
  size: number
  /** Its gap to the edges, as a share (%) of the photo's shorter side: 0–20. */
  margin: number
  /** 5–100. */
  opacity: number
  /** A text mark's colour; it gets a soft shadow in the other. */
  colour: 'white' | 'black'
}

export const DEFAULT_WATERMARK: Omit<Watermark, 'name'> = {
  kind: 'text',
  text: '',
  logo: null,
  place: 'bottom-right',
  size: 20,
  margin: 3,
  opacity: 60,
  colour: 'white'
}

/** Sync to phone: new photos and videos in the chosen folders go to the user's iPhone. */
export interface PhoneSyncState {
  on: boolean
  error: string | null
  /** The address in the QR code; null while the phone can't connect. */
  url: string | null
  folders: string[]
  waiting: number
  /** Items the chosen folders held when they were chosen, which aren't sent unless asked. */
  existing: number
  /** New items that can't be sent: formats iPhones can't show, edits that couldn't be rendered. */
  unsupported: number
  sent: number
  /** When the phone last asked what is waiting. */
  lastSync: number | null
  /** An edited photo whose finished copy the window must render. */
  toRender: { id: number; version: number } | null
}
