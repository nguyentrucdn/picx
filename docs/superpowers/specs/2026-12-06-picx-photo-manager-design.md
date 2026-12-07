# picx — Cross-platform Photo Manager with CV Grouping — Design

Date: 2026-12-06
Status: Draft for approval

## 1. Intent

A desktop photo & video manager that runs on Windows, macOS and Linux. It is a
**full photo manager** the user lives in day to day (library, timeline,
albums, search, viewer, editor), distinguished by **local computer vision**
that groups similar photos (bursts, near-duplicates, same-scene takes) and
**suggests the best photo in each group**, so the user can cull the rest.

"picx" is the working name (the repo name).

## 2. Goals

- Index the user's existing folders **in place**; never move or rewrite
  original files.
- Fast browsing of large libraries (target: 100k items, smooth scrolling).
- View photos (zoom/pan, full screen) and play videos inline on all three OSes.
- Background CV analysis that:
  - groups similar photos,
  - picks a suggested best photo per group with a visible reason
    (e.g. "sharpest, eyes open"),
  - lets the user accept the pick and mark the others as rejected / move them
    to the OS trash.
- Non-destructive everyday editing of photos, with export to a new file.
- Albums, ratings (0–5), flags (pick / reject), search & filter by date,
  folder, camera, rating, media type.
- Good UX: UI never freezes; analysis shows live progress and can be paused.

## 3. Non-goals (for now)

- RAW editing (RAW files may be displayed via embedded preview if cheap; not
  required).
- Cloud sync, accounts, sharing, mobile apps.
- Video editing or transcoding; CV analysis of videos.
- Face recognition / "people" albums (identity clustering). Face *detection*
  for best-pick scoring is in scope; naming people is not.
- Writing metadata back into files (XMP sidecars, EXIF edits).
- Importing / copying files into a managed library.

## 4. Anti-goals (failure even if it "works")

- Any original file modified or deleted without an explicit user action.
  Deletion goes **only** to the OS trash.
- Any photo or derived data leaving the machine. All CV runs locally; no
  network calls except optional update checks.
- UI stutter or freezes while indexing / analysing.
- Idle resource hog: CV models must not stay loaded when no analysis is
  running.

## 5. Constraints

- Platforms: Windows 10+, macOS 12+ (Apple Silicon and Intel), Linux
  (Ubuntu 22.04+ class; AppImage and .deb).
- Offline-capable; models ship with the installer.
- Third-party models and libraries must have licenses permitting
  redistribution in a free app (e.g. avoid non-commercial-only model weights
  such as the official insightface pretrained packs).
- Formats in v1: JPEG, PNG, WebP, HEIC/HEIF, GIF (static first frame for CV),
  TIFF; videos MP4/MOV/M4V/WebM/MKV (playback limited to codecs Chromium in
  Electron supports; others show a thumbnail and "Open in default player").

### 5.1 Public release (user decision)

The app is a **public release** downloaded by other people. Consequences:
- **Dependencies**: only permissive licenses (MIT, BSD, Apache-2.0, ISC) or
  LGPL used via dynamic linking, so the app's own license stays open (to be
  chosen later) without rework.
- **Models**: weights must allow commercial redistribution (e.g. YuNet
  face detector, OpenCLIP weights, MIT aesthetic heads). Non-commercial
  weights (official insightface packs etc.) are excluded; if no suitable
  eyes-open model exists, train a small one on permissively licensed data.
  A `THIRD_PARTY_LICENSES` file lists every bundled component.
- **Codecs**: see 7.5; no bundled HEVC/ffmpeg.
- **Signing & updates**: signed installers on Windows (code-signing cert) and
  macOS (Developer ID + notarization); auto-update via electron-updater from
  a release feed. Signing is set up in CI by Phase 4; dev builds may be
  unsigned.
- **Privacy**: no telemetry; the only network call is the update check, which
  can be turned off. Crash reports are opt-in, local file only by default.
- **First-run onboarding**: choose folders, explain that originals are never
  modified and that analysis runs locally.

## 6. Approaches considered

| # | Approach | Trade-off |
|---|---|---|
| 1 | Electron + TypeScript, CV via ONNX Runtime in Node | One language; consistent video; but CV pre/post-processing hand-written, slower to iterate |
| 2 | Tauri (Rust) + React | Lightest (~60–120 MB idle); but WebKitGTK video on Linux is weak, and Rust CV tooling is thin |
| 3 | Python + Qt (PySide6) | Best CV ecosystem in one process; UI harder to make modern; painful 3-OS packaging |
| **4** | **Electron UI + Python CV engine (hybrid)** | **Chosen.** Best UX (Chromium UI, consistent video, WebGL editor) + best CV tooling. Cost: two languages, per-OS Python build, IPC plumbing; heaviest only while analysis runs |

The user chose **option 4** after weighing CV integration, resource use and UX.
Resource mitigation is part of the design: the Python engine is started on
demand and exits when idle, so day-to-day browsing costs the same as option 1.

## 7. Architecture

```
┌───────────────────────── Electron app ─────────────────────────┐
│ Renderer (React + TS)            Main process (Node + TS)      │
│  - library grid / timeline  ◄──►  - folder scanner + watcher   │
│  - viewer / video player   IPC    - SQLite (library DB)        │
│  - groups review                  - thumbnail/preview cache    │
│  - editor (WebGL)                 - OS image/video decoders    │
│                                   - engine supervisor          │
└───────────────────────────────────────────┬────────────────────┘
                                             │ JSON-RPC over stdio
                                  ┌──────────▼───────────┐
                                  │ Python CV engine     │
                                  │ (PyInstaller onedir) │
                                  │ onnxruntime, opencv- │
                                  │ headless, numpy,     │
                                  │ pillow               │
                                  └──────────────────────┘
```

### 7.1 Process roles

- **Renderer**: pure UI. No filesystem or DB access; talks to main via a typed
  IPC API exposed through a preload script (contextIsolation on, nodeIntegration
  off).
- **Main process**: owns the library: scanning, watching, metadata, the
  database, thumbnail/preview generation, export, trash. Supervises the
  engine (spawn, restart on crash with backoff, idle shutdown).
- **Python CV engine**: a separate process doing analysis and grouping. Started
  when there is analysis work; exits after ~60 s idle. Runs at below-normal OS
  priority. Crashing on a bad file must not affect the app: the supervisor
  marks that file as `analysis_failed` and continues.

### 7.2 Data

One SQLite database in the OS app-data directory, WAL mode, `busy_timeout` set.

- **Main process** is the only writer of library tables: `folders`, `media`
  (path, size, mtime, content hash, type, dimensions, EXIF date/camera/GPS,
  orientation, duration for video), `albums`, `album_items`, `ratings/flags`,
  `edits` (JSON edit stack per photo), `trash_log`.
- **Engine** opens the same DB and is the only writer of analysis tables:
  `analysis` (per media: embedding blob, perceptual hash, sharpness, exposure
  score, face count, eyes-open score, aesthetic score, model version),
  `groups`, `group_members` (with rank and `best` flag + reason string).
- Engine reads `media` to find work; main reads analysis tables to display.
  This avoids shipping large embedding arrays over IPC.
- Every analysis row records `model_version`; bumping it re-queues analysis.

Thumbnail cache (e.g. 256 px and ~2048 px previews, JPEG/WebP) lives in the
app-data dir keyed by content hash. HEIC and other non-browser formats are
always shown via the generated preview.

### 7.3 Files & watching

- User adds folders (recursive). Main scans them, inserts/updates `media`,
  computes a fast content hash (e.g. size + hash of first/last chunks) for
  relinking.
- File watcher picks up adds/changes/deletes while running; a reconciliation
  scan runs at launch.
- Moved/renamed files outside the app: matched by content hash and relinked
  so ratings, albums, edits and analysis survive.
- Offline folders (unplugged drive, NAS down): items stay in the library,
  shown as offline; nothing is purged automatically.
- On volumes without an OS trash (some network shares), the app refuses to
  delete and says so; it never falls back to permanent deletion.

### 7.4 Linked files (builder's call)

- `media` has a primary file plus **companions**: iPhone Live Photos
  (HEIC/JPEG + MOV with matching content identifier / same base name),
  RAW+JPEG pairs (same base name, same folder), and AAE sidecars.
- The grid shows one item (with a Live/RAW badge); companions are never shown
  as separate items; RAW files are indexed only as companions in v1.
- Trash, relink and counts act on the item as a whole: rejecting a photo
  trashes its companions too (the confirmation lists them).

### 7.5 Decoding & codecs for a public release (builder's call)

Because the app is released publicly, we bundle **no patent-encumbered
codecs of our own** (HEVC, H.264 encoders/decoders beyond what Electron
itself ships):

- **HEIC/HEIF photos** are decoded with the **operating system's** decoder
  through a small native module: macOS ImageIO, Windows WIC (works when the
  OS's HEIF/HEVC extensions are installed), Linux system libheif if present.
  If the OS can't decode, the item shows a placeholder with a hint
  ("Install HEIF support for Windows" etc.). No bundled libde265/pillow-heif.
- **Video** thumbnails and duration/dimensions come from Electron's own
  media stack (hidden `<video>` + canvas in a utility process), plus a
  container parser for metadata. **No bundled ffmpeg.** Videos Chromium can't
  decode show a generic thumbnail and "Open in default player".
- **The CV engine never decodes originals.** It analyses the ~2048 px preview
  JPEG that the main process already generated (with EXIF orientation
  applied). This keeps every codec question in one place and makes analysis
  faster.
- A legal check of codec/patent and model licensing is recommended before
  the first public release; the design keeps that surface small.

## 8. CV: grouping and best pick

### 8.1 Per-photo analysis

For each photo (videos skipped in v1):

1. Load the cached preview JPEG generated by main (already oriented), downscale.
2. **Perceptual hash** (pHash/dHash) — near-duplicate detection.
3. **CLIP image embedding** (small ONNX model, e.g. ViT-B/32 class) —
   "same scene" similarity.
4. **Quality signals:**
   - sharpness (variance of Laplacian; on face regions when faces exist,
     whole image otherwise),
   - exposure (histogram clipping / mid-tone balance),
   - faces: detection (permissively licensed ONNX detector, e.g. YuNet) +
     eyes-open estimate per face (landmark- or classifier-based),
   - aesthetic score (small MLP head on the CLIP embedding).

### 8.2 Grouping

- Two photos are candidates when **either**:
  - perceptual-hash distance ≤ near-duplicate threshold (any time apart), or
  - CLIP cosine similarity ≥ scene threshold **and** capture times within a
    window (default 2 minutes; fall back to file mtime, then same folder).
- Groups = connected components / agglomerative clustering over candidate
  pairs, capped so one giant chain doesn't swallow a whole event.
- Groups are recomputed incrementally as new photos are analysed.
- Thresholds live in config; a single user-facing **"grouping strictness"**
  slider (loose / normal / strict) maps to them.

### 8.3 Best pick

- Weighted score from the quality signals. When faces are present, eyes-open
  and face sharpness dominate; otherwise sharpness, exposure and aesthetic.
- Store a human-readable reason ("sharpest; all eyes open").
- The user can override the pick; overrides are stored and never recomputed
  away.

### 8.4 Review decisions survive regrouping (builder's call)

- Groups are disposable, engine-owned output; **user decisions are stored per
  photo**, not per group, in a main-owned table `review_decisions`
  (media_id, decision = keep | reject | best, decided_at).
- After any recomputation (new photos, strictness change, model bump) the UI
  re-applies decisions to the new groups: a group whose members all have
  decisions counts as reviewed; a "best" decision overrides the engine's pick
  for whichever group that photo lands in.
- A reviewed group that gains new members returns to the Similar queue with
  the new photos highlighted; prior decisions are pre-filled.
- Changing strictness never discards decisions.

### 8.5 Manual group editing (user requirement)

The user can change groups by hand at any time:
- **Remove** a photo from a group (it becomes ungrouped, or joins another
  group it matches).
- **Add** a photo (or several) to an existing group: drag onto a stack, or
  "Add to group…" from the context menu.
- **Create** a group from a selection; **merge** two groups; **ungroup** all.

Manual edits are stored as **constraints** in a main-owned table
`group_constraints` (media_a, media_b, kind = must_link | cannot_link):
- removing X from group G → cannot_link X with each remaining member of G;
- adding X to G → must_link X with G's members;
- create/merge → must_link among the selected photos.

The engine reads these constraints and honours them in every grouping run
(constrained clustering), so manual edits survive regrouping, strictness
changes and new photos. Manually edited groups show a small "edited" marker;
"Reset to automatic" clears that group's constraints.

### 8.6 On-demand analysis (user requirement)

Besides the automatic background analysis, the user can trigger analysis
anytime with **"Analyse now"** on:
- the whole library, a folder, an album, a selection of photos, or one group;
- with options: *regroup only* (reuse cached per-photo results; fast) or
  *full re-analysis* (recompute per-photo signals, ignoring cache).

A user-triggered run starts the engine immediately, runs at normal priority
(not paused by user activity), shows its own progress, and can be cancelled.
Results update the grid and the Similar view live. Manual constraints
(8.5) and review decisions (8.4) are always respected.

### 8.7 Performance targets (builder's call)

- CPU-only ONNX inference in v1 (quantized small models), so one build per
  OS/arch. GPU/NPU execution providers (CoreML, DirectML) are a later
  optimisation.
- Target: first full analysis of 100k photos completes overnight on a
  mid-range laptop; newly added photos are analysed within minutes.
- Installer target ≤ ~400 MB per platform.

## 9. UX

Main areas (left sidebar): **Library** (timeline grouped by day/month),
**Folders**, **Albums**, **Similar** (groups to review), **Trash log**.

```
┌─────────┬──────────────────────────────────────────────┐
│ Library │  Dec 2026                       [search ▾]   │
│ Folders │  ▣ ▣ ▣ ▣▣₃ ▣ ▣ ▣ ▣                           │
│ Albums  │  ▣ ▣ ▣ ▣ ▣ ▣ ▣                               │
│ Similar │  Nov 2026                                    │
│ ─────── │  ▣ ▣ ▣▣₅ ▣ ▣ ▣ ▣ ▣                           │
│ Analysing 3,200/10,000 ⏸                               │
└─────────┴──────────────────────────────────────────────┘
```

- **Grid**: virtualized; groups appear as a stack with a count badge
  (▣▣₃), showing the best pick on top; click to expand.
- **Similar review**: one group at a time, side-by-side, best pick
  highlighted with its reason; keys to keep / reject / change pick / next
  group; "Move rejected to trash" with confirmation.
- **Viewer**: full screen, zoom/pan, arrow-key navigation, EXIF panel,
  rating/flag shortcuts. Videos play inline with standard controls.
- **Editor**: crop, rotate (90° + straighten), flip, exposure, contrast,
  highlights, shadows, white balance (temp/tint), saturation, vibrance,
  a handful of presets/filters. Live WebGL preview, before/after toggle,
  reset, undo/redo. Edits stored as a JSON stack; the grid shows the edited
  version. **Export** renders full resolution (same shader pipeline, offscreen)
  to JPEG/PNG/WebP next to the original or to a chosen folder, never
  overwriting the original.
- **Analysis status**: unobtrusive indicator with progress, pause/resume;
  analysis auto-pauses while the user is actively scrolling/editing.

## 10. Phasing

1. **Foundation — library & viewer**: Electron shell, folders, scanner,
   watcher, DB, thumbnails (incl. HEIC + video via OS/Electron decoders), virtualized grid,
   timeline, viewer, video playback, ratings/flags, albums, search/filter,
   trash. Cross-OS packaging set up from the start (CI building all three).
2. **CV engine**: Python engine, packaging per OS, supervisor, per-photo
   analysis, grouping, best pick, stacks in grid, Similar review screen.
3. **Editor**: WebGL pipeline, adjustments, crop/rotate, presets, export.
4. **Polish**: performance on 100k libraries, settings, onboarding, auto-update.

Each phase ends with a usable, installable app.

## 11. Decided vs. left to the builder

**Decided with the user:**
- Full photo manager (not just a culling tool).
- Index folders in place; non-destructive edits; originals never modified.
- No RAW editing for now.
- Architecture option 4: Electron UI + Python CV engine.
- Public release (5.1).
- User can add/remove photos to/from groups manually (8.5).
- User can trigger analysis anytime, on any scope (8.6).

**Builder's proposals (accepted unless the user objects):**
- All CV local; deletion via OS trash only.
- React + TypeScript + Vite in the renderer; electron-builder for installers.
- SQLite with the two-writer split above; JSON-RPC over stdio to the engine.
- Engine on demand with idle shutdown and low priority.
- Default thresholds, time window, scoring weights, cache sizes.

**Left to the builder:**
- Exact model choices (within the license constraint) and their ONNX exports.
- State management, component library, styling.
- SQLite library for Node, hashing details, watcher library.
- Test strategy details, CI provider.
