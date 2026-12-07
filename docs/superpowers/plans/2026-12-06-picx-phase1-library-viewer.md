# picx Phase 1 — Library & Viewer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An installable cross-platform Electron app that indexes user folders in place and lets the user browse (timeline / folders / albums), search, view photos and play videos, rate/flag, and send items (with companions) to the OS trash.

**Architecture:** Electron main process (Node/TS) owns the SQLite library DB, folder scanning/watching, metadata, thumbnail/preview cache and trash. The React renderer is pure UI and talks to main only through a typed preload API (`window.picx`). Media bytes reach the renderer through a custom `picx://` protocol addressed by media id (never by path). No CV in this phase; the Python engine arrives in Phase 2.

**Tech Stack:** Electron 45, electron-vite 6, React 19 + TypeScript, `node:sqlite` (DatabaseSync), sharp 0.35, exifr 7, chokidar 6, zustand, @tanstack/react-virtual, vitest, Playwright (`_electron`), electron-builder.

**Spec:** `docs/superpowers/specs/2026-12-06-picx-photo-manager-design.md` (sections 2–5.1, 7, 9, 10 phase 1)

## Global Constraints

- Platforms: Windows 10+, macOS 12+ (arm64 + x64), Linux (AppImage + .deb).
- Never modify, move or delete an original file except through the explicit trash action; trash uses `shell.trashItem` only, never `fs.unlink`/`rm`. If trashing fails, report it and leave the file.
- No network calls (Phase 1 has no update check).
- Renderer: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`; no fs/DB access in renderer.
- No bundled ffmpeg, libde265 or pillow-heif. HEIC is decoded by OS tools only: macOS `sips`, Windows WIC via PowerShell, Linux `heif-convert` if on PATH.
- Dependencies: MIT/BSD/Apache-2.0/ISC, or LGPL dynamically linked (sharp's libvips is LGPL, dynamically linked: OK).
- Photo formats: JPEG, PNG, WebP, HEIC/HEIF, GIF, TIFF. Video: MP4, MOV, M4V, WebM, MKV. Companion-only: RAW (`.cr2 .cr3 .nef .arw .dng .raf .orf .rw2`), `.aae`.
- Library target: 100k items with smooth scrolling.
- All DB/library code lives in main; DB file `<userData>/library.db`, WAL mode, `busy_timeout = 5000`.
- Cache: thumbs `<userData>/cache/thumbs/<hh>/<hash>.webp` (max 320 px long edge, q80); previews `<userData>/cache/previews/<hh>/<hash>.jpg` (max 2048 px long edge, q85, EXIF orientation applied). `<hh>` = first 2 hex chars of content hash.
- Env overrides for tests: `PICX_USER_DATA` (userData dir).

## Review Focus

1. **Huge folders** (tens of thousands of files, 10k in one directory): scanning must not block the main process for long; DB writes batched (500 rows per transaction) and the scanner awaits between batches. Test in Task 6: scanning 3,000 generated files emits ≥ 6 progress events and `listMedia` can run between batches.
2. **Broken files** (zero-byte `.jpg`, truncated JPEG, text file renamed `.png`, HEIC with no OS decoder): item still indexed, `thumb_state = 'failed'` (or `'unsupported'`), grid shows a placeholder, scan and queue continue. Tests in Tasks 5 and 8.
3. **Non-ASCII / space / emoji paths** (`ảnh đẹp 📷/IMG 1.jpg`) and Windows backslash paths: protocol URLs carry ids only. Test in Tasks 3 and 9.
4. **Drive unplugged / folder deleted mid-session**: items become `offline`, nothing removed; folder returns → `ok`. Test in Task 6.
5. **Overlapping folders** (user adds `/Photos` then `/Photos/2024`, or the reverse): no duplicate media. Test in Task 2/6.

---

## File Structure

```
package.json, electron.vite.config.ts, electron-builder.yml, tsconfig.json,
tsconfig.node.json, tsconfig.web.json, vitest.config.ts, playwright.config.ts
src/shared/types.ts          Folder, MediaItem, MediaDetail, MediaQuery, TimelineBucket, Album, TrashResult …
src/shared/api.ts            PicxApi interface + IPC channel names
src/shared/formats.ts        extension → kind/role classification
src/main/index.ts            app bootstrap, window, wiring
src/main/paths.ts            userData/cache path helpers
src/main/db/db.ts            openDb(), migrations
src/main/db/schema.ts        migration SQL list
src/main/library/folders.ts  folder add/remove/overlap rules
src/main/library/media.ts    media upsert/query/timeline/rating/flag
src/main/library/albums.ts   albums CRUD
src/main/scan/walk.ts        recursive directory walk
src/main/scan/hash.ts        contentHash()
src/main/scan/pairing.ts     companion pairing
src/main/scan/metadata.ts    exifr extraction
src/main/scan/scanner.ts     reconcile folder ↔ DB, relink, offline
src/main/scan/watcher.ts     chokidar → debounced rescans
src/main/thumbs/heic.ts      OS HEIC decoders
src/main/thumbs/render.ts    makeThumb/makePreview via sharp
src/main/thumbs/queue.ts     concurrency-limited job queue + state updates
src/main/video/probe.ts      hidden-window video frame + metadata
src/main/trash.ts            trash with companions + log
src/main/protocol.ts         picx:// handler
src/main/ipc.ts              ipcMain handlers implementing PicxApi
src/preload/index.ts         contextBridge → window.picx
src/renderer/index.html, video-probe.html
src/renderer/src/main.tsx, App.tsx, store.ts
src/renderer/src/lib/layout.ts         buildRows() for timeline grid
src/renderer/src/components/{Sidebar,Onboarding,TimelineGrid,Thumb,Viewer,VideoPlayer,InfoPanel,SearchBar,AlbumsView,FoldersView,TrashLogView,StatusBar}.tsx
resources/heic/wic-to-jpeg.ps1
tests/fixtures/make.ts        fixture generator (sharp + piexifjs)
tests/**/*.test.ts            vitest
e2e/smoke.spec.ts             Playwright Electron
scripts/make-video-fixture.mjs  generates e2e/fixtures/clip.webm via Electron MediaRecorder
.github/workflows/build.yml
```

---

### Task 1: Scaffold the app

**Files:**
- Create: everything under the root config list above, `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/index.html`, `src/renderer/src/main.tsx`, `src/renderer/src/App.tsx`, `.gitignore`
- Test: `tests/smoke/sqlite.test.ts`

**Interfaces:**
- Produces: npm scripts `dev`, `build`, `test` (vitest run), `e2e` (playwright), `dist` (electron-builder); path alias `@shared` → `src/shared`.

- [ ] **Step 1:** Scaffold with `npm create @quick-start/electron@latest . -- --template react-ts` (or equivalent manual electron-vite layout if the generator refuses a non-empty dir), Electron `^45`. Add `vitest`, `@playwright/test`, `zustand`, `@tanstack/react-virtual`, `sharp`, `exifr`, `chokidar`, dev `piexifjs`. Set BrowserWindow webPreferences per Global Constraints. Honour `PICX_USER_DATA` via `app.setPath('userData', …)` before `ready`.
- [ ] **Step 2: Write test** `tests/smoke/sqlite.test.ts`: opens `new DatabaseSync(':memory:')` from `node:sqlite`, creates a table, inserts and selects a row.
- [ ] **Step 3:** Run `npm test` → PASS.
- [ ] **Step 4:** Verify `node:sqlite` works inside Electron: in `src/main/index.ts` temporarily log `new (require('node:sqlite').DatabaseSync)(':memory:')` success, run `npm run dev`, confirm the log and a blank window, then remove the log. If it fails, switch the whole plan to `better-sqlite3` behind the same `openDb()` signature and add `electron-builder install-app-deps` as `postinstall`.
- [ ] **Step 5:** `npm run build` succeeds. Commit `chore: scaffold electron-vite react app`.

### Task 2: Database schema, folders and media repository

**Files:**
- Create: `src/main/db/db.ts`, `src/main/db/schema.ts`, `src/main/library/folders.ts`, `src/main/library/media.ts`, `src/shared/types.ts`
- Test: `tests/library/folders.test.ts`, `tests/library/media.test.ts`

**Interfaces:**
- Produces:
  - `openDb(file: string): Db` (`Db` = `DatabaseSync`), runs migrations using `PRAGMA user_version`, sets WAL + busy_timeout + `foreign_keys=ON`.
  - Schema v1:
    ```sql
    folders(id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, added_at INTEGER NOT NULL, online INTEGER NOT NULL DEFAULT 1)
    media(id INTEGER PRIMARY KEY, folder_id INTEGER NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
      path TEXT NOT NULL UNIQUE, name TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('photo','video')),
      size INTEGER NOT NULL, mtime_ms INTEGER NOT NULL, content_hash TEXT NOT NULL,
      width INTEGER, height INTEGER, orientation INTEGER, taken_at INTEGER NOT NULL,
      camera_make TEXT, camera_model TEXT, lat REAL, lon REAL, duration_ms INTEGER,
      status TEXT NOT NULL DEFAULT 'ok' CHECK(status IN ('ok','offline','missing')),
      thumb_state TEXT NOT NULL DEFAULT 'pending' CHECK(thumb_state IN ('pending','ready','failed','unsupported')),
      rating INTEGER NOT NULL DEFAULT 0 CHECK(rating BETWEEN 0 AND 5),
      flag TEXT NOT NULL DEFAULT 'none' CHECK(flag IN ('none','pick','reject')),
      indexed_at INTEGER NOT NULL)
    INDEX media(taken_at), media(content_hash, size), media(folder_id)
    companions(id INTEGER PRIMARY KEY, media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
      path TEXT NOT NULL UNIQUE, role TEXT NOT NULL CHECK(role IN ('live_video','raw','aae')), size INTEGER, mtime_ms INTEGER)
    albums(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL)
    album_items(album_id INTEGER REFERENCES albums(id) ON DELETE CASCADE, media_id INTEGER REFERENCES media(id) ON DELETE CASCADE,
      position INTEGER NOT NULL, PRIMARY KEY(album_id, media_id))
    trash_log(id INTEGER PRIMARY KEY, path TEXT NOT NULL, companion_paths TEXT NOT NULL, trashed_at INTEGER NOT NULL)
    ```
  - `src/shared/types.ts`: `Folder {id,path,online}`, `MediaItem {id,name,kind,width,height,takenAt,rating,flag,thumbState,durationMs,companionRoles: string[], status}`, `MediaDetail = MediaItem & {path,size,cameraMake,cameraModel,lat,lon,orientation,companions:{path,role}[]}`, `MediaQuery {text?, kind?: 'photo'|'video', folderId?, albumId?, minRating?, flag?, dateFrom?, dateTo?, camera?, sort: 'taken_desc'|'taken_asc'}`, `TimelineBucket {key: string /* 'YYYY-MM' */, count: number}`.
  - `folders.ts`: `addFolder(db, path): {folder: Folder, absorbed: number[]}` — throws `FolderOverlapError('already-included')` if path is inside an existing folder; if it contains existing folders, their media are re-parented to the new folder and the old folder rows deleted (ids returned in `absorbed`). Paths normalised with `path.resolve`, compared case-insensitively on win32/darwin. `removeFolder(db, id)` (cascade; files untouched). `listFolders(db)`. `setFolderOnline(db, id, online)`.
  - `media.ts`: `upsertMedia(db, row: MediaRow): number`, `getByPath`, `findRelinkCandidate(db, hash, size): MediaRow | null` (status `missing` or `offline` only), `listMedia(db, q, offset, limit): MediaItem[]`, `countMedia(db, q): number`, `timeline(db, q): TimelineBucket[]` (local-time month), `getDetail(db, id): MediaDetail`, `setRating(db, ids, rating)`, `setFlag(db, ids, flag)`, `setStatus`, `setThumbState`. Queries exclude `status = 'missing'`. `text` matches name, folder path, camera model (LIKE, case-insensitive).

- [ ] **Step 1: Write failing tests**
  - `addFolder` twice with the same path → second throws `already-included`; child of existing → throws; parent of existing with 2 media → `absorbed` has old id and `listMedia({folderId: parent})` returns those 2.
  - `listMedia` sorts by `taken_at` desc; `kind:'video'` filters; `minRating:3` filters; `text:'canon'` matches camera_model `Canon EOS R6`; `status='missing'` rows excluded; `countMedia` equals list length.
  - `timeline` returns `[{key:'2026-12',count:2},{key:'2026-11',count:1}]` for fixtures on those dates.
  - `setRating(db,[id],6)` throws (CHECK), `setFlag` round-trips.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm test` → PASS. Commit `feat: library database and repositories`.

### Task 3: Walk, classify, hash

**Files:**
- Create: `src/shared/formats.ts`, `src/main/scan/walk.ts`, `src/main/scan/hash.ts`, `tests/fixtures/make.ts`
- Test: `tests/scan/walk.test.ts`, `tests/scan/hash.test.ts`

**Interfaces:**
- Produces:
  - `classify(path): {kind:'photo'|'video'} | {role:'raw'|'aae'} | null` (case-insensitive extension; `.mov` is a video here; pairing decides live_video).
  - `walk(root: string, opts?: {signal?: AbortSignal}): AsyncGenerator<{path: string, size: number, mtimeMs: number}>` — skips hidden files/dirs (leading `.`), `@eaDir`, `$RECYCLE.BIN`, `System Volume Information`, symlinked dirs; yields only classifiable files; unreadable subdirs are skipped, not fatal.
  - `contentHash(path, size): Promise<string>` — sha1 hex of `size` (decimal string) + first 64 KiB + last 64 KiB.
  - `tests/fixtures/make.ts`: `makeJpeg(path, {width,height,color,exif?:{DateTimeOriginal?:string, Make?:string, Model?:string, Orientation?:number}})` using sharp + piexifjs; `makeTree(root, spec)` helper.
- [ ] **Step 1: Write failing tests:** walk over a tree containing `ảnh đẹp 📷/IMG 1.jpg`, `.hidden/a.jpg`, `notes.txt`, `b.CR2`, `c.MP4` yields exactly `IMG 1.jpg`, `b.CR2`, `c.MP4`; unreadable dir (chmod 000, skip on win32) doesn't throw. Hash: equal content → equal hash; one byte change in the middle of a > 128 KiB file with same size → same hash (documented trade-off), change in the first 64 KiB → different.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit `feat: folder walk, classification, content hash`.

### Task 4: Companion pairing

**Files:**
- Create: `src/main/scan/pairing.ts`
- Test: `tests/scan/pairing.test.ts`

**Interfaces:**
- Produces: `pairFiles(files: WalkEntry[]): {primaries: Array<WalkEntry & {kind}>, companions: Map<string /*primary path*/, Array<WalkEntry & {role}>>}`. Rules, within the same directory and same base name (case-insensitive, extension stripped):
  - photo (`.heic/.heif/.jpg/.jpeg`) + `.mov` → mov becomes `live_video` companion of the photo, only if the mov is ≤ 10 MB (longer clips stay standalone videos);
  - RAW + any photo → RAW is `raw` companion of the photo; RAW with no photo partner → dropped (not indexed in v1);
  - `.aae` → companion of the photo with the same base name (also matches `IMG_1234O.aae` → `IMG_1234`); orphan aae dropped;
  - if both `.heic` and `.jpg` exist for one base name, both stay primaries.
- [ ] **Step 1: Failing tests** for each rule above, plus `IMG_1.HEIC` + `img_1.mov` pairs (case-insensitive), and a 50 MB `.mov` beside a photo stays a primary video.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit `feat: pair live photos, raw and aae companions`.

### Task 5: Metadata extraction

**Files:**
- Create: `src/main/scan/metadata.ts`
- Test: `tests/scan/metadata.test.ts`

**Interfaces:**
- Produces: `readPhotoMeta(path, mtimeMs): Promise<{takenAt: number, width?, height?, orientation?, cameraMake?, cameraModel?, lat?, lon?}>` via exifr (`tiff, exif, gps`, `translateValues:false`). `takenAt`: `DateTimeOriginal` → `CreateDate` → `mtimeMs`; EXIF local time interpreted in the machine's local zone. width/height from EXIF or `sharp(path).metadata()` fallback; swapped when orientation ∈ {5,6,7,8}. Never throws: on any error returns `{takenAt: mtimeMs}`.
- [ ] **Step 1: Failing tests:** fixture with `DateTimeOriginal '2024:07:01 10:20:30'`, Make `Canon`, Model `Canon EOS R6`, Orientation 6, 400×300 → `takenAt == new Date(2024,6,1,10,20,30).getTime()`, width 300, height 400; no-EXIF PNG → `takenAt == mtimeMs`; zero-byte `.jpg` → `{takenAt: mtimeMs}` without throwing.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit `feat: photo metadata extraction`.

### Task 6: Scanner (reconcile, relink, offline)

**Files:**
- Create: `src/main/scan/scanner.ts`
- Test: `tests/scan/scanner.test.ts`

**Interfaces:**
- Consumes: Tasks 2–5.
- Produces: `scanFolder(db, folder: Folder, opts: {onProgress?(p:{seen:number, added:number, updated:number}):void, signal?, probeVideo?(path): Promise<{width,height,durationMs}|null>}): Promise<ScanResult {added:number[], updated:number[], relinked:number[], missing:number[]}>`.
  Behaviour:
  - folder root not accessible → `setFolderOnline(false)`, all its media `status='offline'`, return empty result. Accessible → online, offline media of that folder return to `ok` if still present.
  - new path: if `findRelinkCandidate(hash,size)` → update that row's path/folder/status (keeps rating, flag, albums) and add to `relinked`; else insert with `thumb_state='pending'`.
  - existing path with changed size or mtime → rehash, re-read meta, `thumb_state='pending'`, add to `updated`.
  - DB paths under this folder not seen → `status='missing'`.
  - companions replaced per primary on each scan.
  - Writes in transactions of 500 entries, `await setImmediate` between batches, `onProgress` after each batch.
  - videos: `probeVideo` if given, else width/height/duration null; `takenAt = mtimeMs`.
- [ ] **Step 1: Failing tests:**
  - first scan of 3 photos + 1 live pair (HEIC + small MOV) → 4 primaries, 1 companion row; `added.length == 4`.
  - rescan unchanged → all arrays empty.
  - rename a file on disk (same bytes) after rating it 4 → `relinked` has its id, rating still 4, old path gone.
  - delete a file → in `missing`, excluded from `listMedia`.
  - rename the folder root away → folder offline, media `offline`, still in `listMedia`; rename back + rescan → `ok`.
  - modify a file's bytes → in `updated`, `thumb_state` back to `pending`.
  - 3,000 tiny generated files → ≥ 6 progress callbacks; a `listMedia` call issued from inside `onProgress` succeeds.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit `feat: folder scanner with relink and offline handling`.

### Task 7: Watcher

**Files:**
- Create: `src/main/scan/watcher.ts`
- Test: `tests/scan/watcher.test.ts`

**Interfaces:**
- Produces: `class LibraryWatcher { constructor(opts:{debounceMs?: number /*default 1500*/, rescan(folderId:number):Promise<void>}); watch(folder: Folder): void; unwatch(folderId): void; close(): Promise<void> }` — chokidar with `ignoreInitial:true`, `awaitWriteFinish:{stabilityThreshold:1000}`; any add/change/unlink under a folder schedules one debounced `rescan(folderId)`; rescans of the same folder never overlap (a change during a rescan queues exactly one more).
- [ ] **Step 1: Failing test:** with `debounceMs: 200`, writing 5 files quickly triggers `rescan` exactly once; a write during a slow (500 ms) rescan causes exactly one follow-up.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit `feat: debounced folder watcher`.

### Task 8: Thumbnails and previews (incl. OS HEIC)

**Files:**
- Create: `src/main/paths.ts`, `src/main/thumbs/heic.ts`, `src/main/thumbs/render.ts`, `src/main/thumbs/queue.ts`, `resources/heic/wic-to-jpeg.ps1`
- Test: `tests/thumbs/render.test.ts`, `tests/thumbs/heic.test.ts`, `tests/thumbs/queue.test.ts`

**Interfaces:**
- Produces:
  - `paths.ts`: `thumbPath(userData, hash)`, `previewPath(userData, hash)` per Global Constraints.
  - `heic.ts`: `getHeicDecoder(): HeicDecoder | null` where `HeicDecoder { decodeToJpeg(src: string, dest: string): Promise<void> }`; darwin → `sips -s format jpeg <src> --out <dest>`; win32 → `powershell -NoProfile -ExecutionPolicy Bypass -File wic-to-jpeg.ps1 <src> <dest>` (script uses `System.Windows.Media.Imaging.BitmapDecoder`; exits non-zero if no HEIF codec); linux → `heif-convert -q 92 <src> <dest>` if on PATH, else null. Commands run via `execFile` (no shell) with 30 s timeout.
  - `render.ts`: `renderThumbAndPreview(srcPath, kind:'photo', userData, hash): Promise<'ready'|'failed'|'unsupported'>` — HEIC/HEIF goes through the decoder into a temp JPEG first (`'unsupported'` if no decoder or decoder fails with no-codec), then sharp `.rotate()` (applies EXIF orientation), `.resize({width:2048,height:2048,fit:'inside',withoutEnlargement:true}).jpeg({quality:85})` → preview, and from that preview `.resize(320,320,'inside').webp({quality:80})` → thumb. GIF uses first frame. Any sharp error → `'failed'`. Writes to temp name then renames (no half files).
  - `queue.ts`: `class ThumbQueue { constructor(db, userData, opts:{concurrency?: number /*4*/, renderVideo?(item):Promise<'ready'|'failed'>}); enqueuePending(): void /* loads all thumb_state='pending' */; on('ready'|'progress', cb); idle(): Promise<void> }` — writes thumb_state per item; skips rendering when both cache files for the hash already exist.
- [ ] **Step 1: Failing tests:** 4000×3000 JPEG with Orientation 6 → preview is 1536×2048, thumb long edge 320; zero-byte jpg → `'failed'`; text file renamed `.png` → `'failed'`; on darwin, a HEIC fixture made with `sips -s format heic` → `'ready'` (test `skipIf(process.platform!=='darwin')`); with decoder forced null → HEIC `'unsupported'`; queue over 10 items with one broken → 9 `ready`, 1 `failed`, `idle()` resolves; second run with existing cache renders nothing (spy).
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit `feat: thumbnail/preview cache with OS HEIC decoding`.

### Task 9: picx:// protocol, IPC API, preload, video probe, app wiring

**Files:**
- Create: `src/shared/api.ts`, `src/main/protocol.ts`, `src/main/ipc.ts`, `src/main/video/probe.ts`, `src/renderer/video-probe.html`, `src/preload/index.ts`; Modify: `src/main/index.ts`
- Test: `tests/main/protocol.test.ts`

**Interfaces:**
- Consumes: Tasks 2–8.
- Produces:
  - URLs: `picx://thumb/<id>`, `picx://preview/<id>`, `picx://original/<id>` (original supports HTTP Range so `<video>` can seek; implement by `net.fetch(pathToFileURL(path))` passing through the request's `Range` header). Unknown id or missing file → 404. Register scheme as privileged `{standard:true, secure:true, stream:true, supportFetchAPI:true}`.
  - Pure helper for tests: `resolveMediaUrl(db, userData, url): {file: string, mime: string} | null`.
  - `PicxApi` (exposed as `window.picx`):
    ```ts
    addFolder(): Promise<Folder | null>            // opens dialog
    addFolderPath(path: string): Promise<Folder>    // also used by drag-drop and e2e
    removeFolder(id: number): Promise<void>
    listFolders(): Promise<Folder[]>
    queryMedia(q: MediaQuery, offset: number, limit: number): Promise<MediaItem[]>
    countMedia(q: MediaQuery): Promise<number>
    timeline(q: MediaQuery): Promise<TimelineBucket[]>
    getMedia(id: number): Promise<MediaDetail>
    setRating(ids: number[], rating: number): Promise<void>
    setFlag(ids: number[], flag: 'none'|'pick'|'reject'): Promise<void>
    listAlbums(): Promise<Album[]>; createAlbum(name): Promise<Album>; renameAlbum(id,name); deleteAlbum(id);
    addToAlbum(albumId, ids); removeFromAlbum(albumId, ids)
    trash(ids: number[]): Promise<TrashResult>
    listTrashLog(): Promise<TrashLogEntry[]>
    openExternal(id: number): Promise<void>        // shell.openPath
    revealInFolder(id: number): Promise<void>      // shell.showItemInFolder
    onLibraryChanged(cb: () => void): () => void   // throttled to ≤ 2/s
    onStatus(cb: (s: {scanning: boolean, seen: number, thumbsPending: number}) => void): () => void
    ```
  - `probe.ts`: `createVideoProber(): {probe(id): Promise<{width,height,durationMs}|null>, renderThumb(item): Promise<'ready'|'failed'>, close()}` — one hidden `BrowserWindow({show:false})` loading `video-probe.html`, which loads `picx://original/<id>` into a `<video>`, seeks to `min(1, duration/10)` s, draws to canvas, returns JPEG data URL + metadata; main writes preview/thumb with sharp. 15 s timeout per item → `'failed'`. Unplayable codec → `'unsupported'`.
  - `index.ts` wiring: on ready → openDb, register protocol, IPC, start watcher for each folder, scan all folders (launch reconciliation), then ThumbQueue; after each scan, enqueue pending thumbs; emit `libraryChanged`/`status`.
- [ ] **Step 1: Failing tests** for `resolveMediaUrl`: id with path `C:\\ảnh đẹp 📷\\IMG 1.jpg`-style and posix unicode path resolves; `picx://thumb/999` → null; `picx://original/abc` → null; `picx://../etc/passwd` → null.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** `npm run dev`, in devtools console call `await picx.addFolderPath('<fixtures dir>')`, then `await picx.queryMedia({sort:'taken_desc'},0,50)` returns items and `fetch('picx://thumb/1')` is 200. Commit `feat: media protocol, IPC api and wiring`.

### Task 10: App shell, sidebar, onboarding, folders, status bar

**Files:**
- Create: `src/renderer/src/store.ts`, `components/Sidebar.tsx`, `Onboarding.tsx`, `FoldersView.tsx`, `StatusBar.tsx`; Modify: `App.tsx`
- Test: e2e in Task 15

**Interfaces:**
- Produces: zustand store `useApp` with `{view: 'library'|'folders'|'albums'|'trash', query: MediaQuery, selection: Set<number>, viewerIndex: number|null, setView, setQuery, select(id, mode:'single'|'toggle'|'range'), openViewer(index), closeViewer}`.
- [ ] **Step 1:** Sidebar items: Library, Folders, Albums, Similar (disabled, tooltip "Coming in a later version"), Trash log. Onboarding shows when `listFolders()` is empty: heading "Add your photo folders", text "picx indexes your folders where they are. Your original files are never changed, and everything runs on this computer.", button "Add folder", and drop zone (folder drag-drop → `addFolderPath`). FoldersView lists folders with online/offline badge, "Add folder", "Remove from library" (confirm: "Files on disk are not touched."); shows the `already-included` error as "This folder is already in your library." StatusBar shows "Scanning… N files" / "Making thumbnails… N left" / "Up to date".
- [ ] **Step 2:** `npm run dev`; add a fixtures folder via the button; verify sidebar, status updates, folder listed. Commit `feat: app shell, onboarding, folders view`.

### Task 11: Virtualized timeline grid

**Files:**
- Create: `src/renderer/src/lib/layout.ts`, `components/TimelineGrid.tsx`, `components/Thumb.tsx`
- Test: `tests/renderer/layout.test.ts`

**Interfaces:**
- Produces: `buildRows(buckets: TimelineBucket[], columns: number): Row[]` with `Row = {type:'header', key: string, label: string /* 'December 2026' */} | {type:'cells', startIndex: number, count: number}` where `startIndex` is the global item index in query order. Grid uses `@tanstack/react-virtual` over rows (header 40 px, cell row = tile size 180 px + 4 px gap; columns = floor(width / 184)); items fetched in pages of 500 by global index via `queryMedia(q, pageStart, 500)` and cached in a Map (LRU 20 pages). Thumb shows `picx://thumb/<id>` when `thumbState==='ready'`, a neutral placeholder with file name otherwise; badges: video duration, LIVE, RAW, star rating, pick/reject flag. Click selects; shift/cmd-ctrl modify; double-click/Enter opens viewer. Grid refetches on `onLibraryChanged`.
- [ ] **Step 1: Failing tests:** buckets `[{2026-12,5},{2026-11,3}]`, columns 2 → `[header Dec, cells 0..2, cells 2..2, cells 4..1, header Nov, cells 5..2, cells 7..1]`; empty buckets → `[]`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Manual: generate 20k fixture files (`tests/fixtures/make.ts --bulk 20000 <dir>`), add folder, scroll fast top-to-bottom; no blank frames longer than a placeholder flash. Commit `feat: virtualized timeline grid`.

### Task 12: Viewer, video player, info panel, rating shortcuts

**Files:**
- Create: `components/Viewer.tsx`, `components/VideoPlayer.tsx`, `components/InfoPanel.tsx`

**Interfaces:**
- Consumes: `getMedia`, `setRating`, `setFlag`, `openExternal`, `revealInFolder`.
- Produces: full-window overlay. Photo source: `picx://original/<id>` for jpeg/png/webp/gif, else `picx://preview/<id>`. Zoom: wheel/pinch (1×–8×, centred on cursor), double-click toggles fit/100 %, drag to pan when zoomed. Keys: ←/→ prev/next (across the current query), Esc close, `0`–`5` rating, `P` pick, `X` reject, `U` unflag, `I` info panel, Space play/pause video. Video: `<video controls src="picx://original/<id>">`; on `error` show "This video format can't be played here." with "Open in default player". Info panel: name, date, dimensions, size, camera, GPS (text), folder path with "Show in folder", companions list.
- [ ] **Step 1:** Implement. **Step 2:** Manual check with fixtures: rotate-6 JPEG displays upright, HEIC shows via preview, webm plays and seeks. Commit `feat: photo viewer and video player`.

### Task 13: Search & filter, albums

**Files:**
- Create: `components/SearchBar.tsx`, `components/AlbumsView.tsx`, `src/main/library/albums.ts`
- Test: `tests/library/albums.test.ts`

**Interfaces:**
- Produces: `albums.ts`: `listAlbums(db): Album[] /* {id,name,count,coverId|null} */`, `createAlbum(db,name)` (trimmed, non-empty, unique — duplicate throws `AlbumExistsError`), `renameAlbum`, `deleteAlbum` (media untouched), `addToAlbum(db, albumId, ids)` (idempotent, appends positions), `removeFromAlbum`. `MediaQuery.albumId` orders by position. SearchBar: text box (300 ms debounce) + filters: type, min rating, flag, date range, camera (distinct values from DB via an extra `listCameras()` API returning `string[]`). Albums: grid of album cards; open album shows TimelineGrid with `albumId`; selection context menu "Add to album…", "Remove from album".
- [ ] **Step 1: Failing tests:** create/rename/delete; duplicate name throws; addToAlbum twice → count 1; album query returns position order; deleting an album keeps media.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit `feat: search filters and albums`.

### Task 14: Trash with companions

**Files:**
- Create: `src/main/trash.ts`, `components/TrashLogView.tsx`
- Test: `tests/main/trash.test.ts`

**Interfaces:**
- Produces: `trashMedia(db, ids, trashItem: (p:string)=>Promise<void>): Promise<TrashResult {trashed: number[], failed: {id:number, path:string, error:string}[]}>` — for each id, trash companions then primary; on any failure for an item stop that item, record it in `failed`, leave its DB row; on success delete the media row and insert `trash_log`. Never calls fs delete. Renderer confirm dialog: "Move N items to the trash?" listing companion counts ("includes 3 Live Photo videos, 2 RAW files"); failures shown as "Couldn't move to trash: <name> — this drive may not have a trash. Nothing was deleted."
- [ ] **Step 1: Failing tests** with a fake `trashItem`: item with live + raw companions → fake called 3 times, row deleted, log has `companion_paths` of 2; fake throws for one item → that item in `failed`, row kept, others trashed; source contains no `unlink`/`rm(` (grep assertion over `src/main`).
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Wire `shell.trashItem` in ipc; commit `feat: trash with companions and log`.

### Task 15: End-to-end smoke test

**Files:**
- Create: `playwright.config.ts`, `e2e/smoke.spec.ts`, `scripts/make-video-fixture.mjs`, `e2e/fixtures/clip.webm` (generated, committed)

- [ ] **Step 1:** `scripts/make-video-fixture.mjs` (run with `npx electron scripts/make-video-fixture.mjs`) records 2 s of an animated canvas with MediaRecorder to `e2e/fixtures/clip.webm`. Commit the file.
- [ ] **Step 2: Write test** `smoke.spec.ts`: build first (`npm run build`), launch `_electron.launch({args:['out/main/index.js'], env:{PICX_USER_DATA: tmp}})`; onboarding visible; `window.picx.addFolderPath(fixtureDir)` (fixtures: 5 JPEGs with dates across 2 months, 1 live pair, clip.webm, 1 broken jpg); wait for status "Up to date"; grid shows 2 month headers and 8 tiles, one with LIVE badge, broken one shows placeholder; double-click first tile → viewer image loaded (`naturalWidth > 0`); press `5` → info panel shows 5 stars; Esc; open video tile → `video.readyState >= 1`.
- [ ] **Step 3:** `npm run e2e` → PASS. Commit `test: e2e smoke`.

### Task 16: Packaging and CI

**Files:**
- Create: `electron-builder.yml`, `.github/workflows/build.yml`, `THIRD_PARTY_LICENSES.md`

- [ ] **Step 1:** `electron-builder.yml`: `appId: app.picx.desktop`, `productName: picx`, `asarUnpack: ['**/node_modules/sharp/**','**/node_modules/@img/**']`, `extraResources: [{from: resources/heic, to: heic}]`, mac `dmg` (arm64, x64), win `nsis`, linux `AppImage` + `deb`; signing disabled for now (`mac.identity: null`). `heic.ts` locates the ps1 via `process.resourcesPath` when packaged.
- [ ] **Step 2:** `npm run dist` locally produces a dmg; install it, add a folder, verify thumbnails (incl. HEIC) and video playback in the packaged app.
- [ ] **Step 3:** Workflow: matrix `macos-latest, windows-latest, ubuntu-latest`; `npm ci`, `npm test`, `npm run build`, `xvfb-run -a npm run e2e` on Linux / `npm run e2e` elsewhere, `npx electron-builder --publish never`; upload `dist/*` artifacts.
- [ ] **Step 4:** `THIRD_PARTY_LICENSES.md` generated with `npx license-checker --production --summary` output plus libvips (LGPL-3.0) note; fail CI if any production dependency is GPL/AGPL (`license-checker --failOn 'GPL;AGPL'`).
- [ ] **Step 5:** Commit `build: packaging and CI for macOS, Windows, Linux`.

---

**Later plans (written when this phase ships):** Phase 2 CV engine & Similar review (spec §7.1–7.2, §8), Phase 3 editor (§9 editor), Phase 4 polish/signing/auto-update (§5.1, §10).
