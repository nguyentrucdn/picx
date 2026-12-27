# Export selection and watermarks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Export many photos at once (size, format, enlarge, folder) with an optional named watermark, through one export path shared with the editor's single-photo export.

**Architecture:** Watermarks are a JSON list in the `settings` table (main process), with logos copied into `<userData>/watermarks/` and served at `picx://watermark/<sha256>`. The renderer stamps the mark on the full-resolution render before enlarging, in a new `exportOne()` that both the editor's `ExportDialog` and a new many-photo mode of it call.

**Tech Stack:** Electron, React, TypeScript, better-sqlite3 (`Db`), sharp (main), OffscreenCanvas (renderer), vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-27-export-selection-watermarks-design.md`

## Global Constraints

- Library photos are never changed; watermarks exist only in exported files.
- Exports never overwrite: `exportTargetPath` naming (`<stem>-edited.<ext>`, `-edited-2`, …) is unchanged.
- Export folder: the original's (`dir: null`) or one chosen this session (`exportRequest`); unchanged.
- The mark is stamped **before** enlarging.
- Watermark ranges: `size` 2–80 (% of photo width, default 20), `margin` 0–20 (% of shorter side, default 3), `opacity` 5–100 (default 60), `text` ≤ 200 chars, `name` trimmed ≤ 40 chars, unique case-insensitively, at most 50 watermarks. A mark is never taller than 40% of the photo.
- Logo: PNG/JPEG/WebP in, stored as PNG with longest side ≤ 4096 at `<userData>/watermarks/<sha256>.png`.
- New size preset "Long edge 1600 px" in every export dialog.
- Copy: dialog title "Export photo" (one) / "Export N photos" (many); "N videos are left out" (1: "1 video is left out"); picker label "Watermark", first option "None".
- No library schema change beyond settings keys `watermarks` and `export_watermark`.

## Review Focus

1. Two selected photos with the same file name exported to one chosen folder → second becomes `-edited-2`, nothing overwritten (Task 4 e2e).
2. A watermark's logo file missing from disk at export → that photo exports without the mark and the end note says "1 photo was exported without its watermark (logo missing)" (Task 3 unit + Task 4 e2e).
3. A tiny photo (e.g. 40×30) → mark is at least 1 px wide and high and stays inside the photo; no zero/negative font size (Task 2 test).
4. The remembered watermark was deleted or renamed in Settings → the dialog opens with "None" (Task 1 test).
5. A selection that is only videos → no dialog; note "Only photos can be exported this way." (Task 4 e2e).

---

## File Structure

- `src/shared/types.ts` — `Watermark`, `WatermarkPlace` types.
- `src/main/library/watermarks.ts` (new) — clean/list/save watermarks, last choice, logo import and clean-up.
- `src/main/ipc.ts`, `src/shared/api.ts`, `src/preload/index.ts` — the new IPC methods.
- `src/main/index.ts` — `picx://watermark/<sha256>` route.
- `src/renderer/src/editor/watermark.ts` (new) — `watermarkBox()` (pure), `drawWatermark()`, `loadWatermarkLogo()`.
- `src/renderer/src/editor/exportOne.ts` (new) — the shared export path.
- `src/renderer/src/editor/ExportDialog.tsx` — uses `exportOne`; 1600 size; Watermark picker; many mode.
- `src/renderer/src/components/EditActions.tsx` — "Export…" entry.
- `src/renderer/src/components/WatermarksSettings.tsx` (new), `SettingsView.tsx` — Settings › Watermarks.

---

### Task 1: Watermark storage and IPC

**Files:**
- Modify: `src/shared/types.ts` (next to `UserPreset`, ~line 281)
- Create: `src/main/library/watermarks.ts`
- Modify: `src/shared/api.ts` (interface + `INVOKE_METHODS`), `src/preload/index.ts`, `src/main/ipc.ts` (next to `listPresets`, ~line 280), `src/main/index.ts` (route list passed to `handlePicxProtocol`, ~line 190)
- Test: `tests/main/watermarks.test.ts`

**Interfaces:**
- Produces:
  - `type WatermarkPlace = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'centre'`
  - `interface Watermark { name: string; kind: 'text' | 'logo'; text: string; logo: string | null; place: WatermarkPlace; size: number; margin: number; opacity: number; colour: 'white' | 'black' }`
  - `DEFAULT_WATERMARK: Omit<Watermark, 'name'>` in `types.ts`: `{ kind: 'text', text: '', logo: null, place: 'bottom-right', size: 20, margin: 3, opacity: 60, colour: 'white' }`
  - main: `listWatermarks(db): Watermark[]`, `saveWatermarks(db, list: unknown, logoDir: string): Promise<Watermark[]>` (also deletes unused logo files), `getExportWatermark(db): string | null` (null when the name is not in the list), `setExportWatermark(db, name: string | null): void`, `importLogo(file: string, logoDir: string): Promise<string>` (returns sha256)
  - IPC (`window.picx`): `listWatermarks(): Promise<Watermark[]>`, `saveWatermarks(list: Watermark[]): Promise<Watermark[]>`, `chooseWatermarkLogo(): Promise<string | null>` (file dialog then `importLogo`), `getExportWatermark(): Promise<string | null>`, `setExportWatermark(name: string | null): Promise<void>`
  - `picx://watermark/<64 hex>` → the PNG, 404 when absent; any other path under `watermark/` → 404.

- [ ] **Step 1: Write the failing tests** in `tests/main/watermarks.test.ts` (use `openDb` + `tmpDir` as in `tests/main/presets.test.ts`):
  - `'watermarks are kept, cleaned and clamped'`: save `[{ name: ' Proof ', kind: 'text', text: 'PROOF', size: 500, margin: -1, opacity: 0, place: 'nowhere' }, { name: 'proof', kind: 'text', text: 'x' }, { name: '' }, null, 7]` → `listWatermarks` equals `[{ ...DEFAULT_WATERMARK, name: 'proof', text: 'x' }]` (later duplicate wins, like presets); a separate save of `{ name: 'A', size: 500, margin: -1, opacity: 0, place: 'nowhere' }` lists as `size: 80, margin: 0, opacity: 5, place: 'bottom-right'`; a 300-char text is cut to 200; a `logo` value that is not 64 lowercase hex becomes `null`; junk JSON in the `watermarks` row lists as `[]`.
  - `'the export choice reads as none once its watermark is gone'`: save `[A, B]`, `setExportWatermark(db, 'B')` → `'B'`; save `[A]` → `getExportWatermark` is `null`; `setExportWatermark(db, null)` → `null`.
  - `'logos are imported as PNG and removed when unused'`: write a 5000×100 JPEG with sharp, `importLogo` → 64-hex hash; file `<logoDir>/<hash>.png` exists, sharp metadata `format: 'png', width: 4096`; importing the same file again returns the same hash; `saveWatermarks` with no watermark using it deletes the file; a file not ending `.png` in `logoDir` is left alone.
- [ ] **Step 2: Run** `npx vitest run tests/main/watermarks.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `src/main/library/watermarks.ts` following `presets.ts` (`clean()` + `INSERT … ON CONFLICT`). Hash = sha256 of the PNG bytes sharp produces (`.rotate().resize({ width: 4096, height: 4096, fit: 'inside', withoutEnlargement: true }).png()`); write via temp file + rename.
- [ ] **Step 4: Run** `npx vitest run tests/main/watermarks.test.ts` — Expected: PASS.
- [ ] **Step 5: Wire IPC and the route.** `logoDir = join(userData, 'watermarks')`; `chooseWatermarkLogo` uses `dialog.showOpenDialog` with `filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]`, like `chooseExportFolder`. Route: a function `(url) => Promise<Response | null>` appended to the routes passed to `handlePicxProtocol`, answering only `^picx://watermark/` with `content-type: image/png`, `access-control-allow-origin: *`.
- [ ] **Step 6: Run** `npm run build && npx vitest run` — Expected: typecheck passes, all unit tests pass.
- [ ] **Step 7: Commit** `git add -A src tests && git commit -m "feat: named watermarks kept in settings, with imported logos"`

### Task 2: Drawing a watermark

**Files:**
- Create: `src/renderer/src/editor/watermark.ts`
- Test: `tests/renderer/watermark.test.ts`

**Interfaces:**
- Consumes: `Watermark` (Task 1).
- Produces:
  - `watermarkBox(photoW: number, photoH: number, wm: Watermark, markAspect: number): { x: number; y: number; w: number; h: number }` — pure; `markAspect` = mark width ÷ height (logo's natural, or measured text).
  - `drawWatermark(ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D, photoW: number, photoH: number, wm: Watermark, logo: ImageBitmap | null): boolean` — false when a logo watermark has no logo (nothing drawn).
  - `loadWatermarkLogo(wm: Watermark): Promise<ImageBitmap | null>` — fetches `picx://watermark/<logo>`; null for text marks, a null logo or a failed fetch.

- [ ] **Step 1: Write the failing tests** for `watermarkBox`:
  - `'size is a share of the width'`: 1000×800, size 20, aspect 4, bottom-right, margin 3 → `{ w: 200, h: 50, x: 1000 - 200 - 24, y: 800 - 50 - 24 }` (margin = 3% of 800 = 24).
  - `'each corner and the centre'`: top-left → `x: 24, y: 24`; centre → `x: 400, y: 375` (margin ignored).
  - `'never taller than 40% of the photo'`: 1000×200, size 80, aspect 1 → `h: 80, w: 80`.
  - `'a tiny photo still gets a mark inside it'`: 40×30, size 2, aspect 10 → `w >= 1 && h >= 1`, `x >= 0`, `y >= 0`, `x + w <= 40`, `y + h <= 30`.
  - Values may be fractional; assert with `toBeCloseTo` where they are.
- [ ] **Step 2: Run** `npx vitest run tests/renderer/watermark.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `watermarkBox` (clamp `w, h` to ≥ 1, and the box inside the photo), then `drawWatermark`: text — font `bold <px> system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`, measure at 100 px to get the aspect, then draw at `h`; fill `colour`, `shadowColor` the opposite colour at 50% alpha, `shadowBlur = h * 0.15`; `globalAlpha = opacity / 100`; restore context state after. Logo — `drawImage(logo, x, y, w, h)` at the same alpha.
- [ ] **Step 4: Run** `npx vitest run tests/renderer/watermark.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -am "feat: draw a watermark in its place"` (add the new files).

### Task 3: One export path, with a watermark, for the editor

**Files:**
- Create: `src/renderer/src/editor/exportOne.ts`
- Modify: `src/renderer/src/editor/ExportDialog.tsx`, `src/renderer/src/editor/Editor.tsx:1459` (pass `items={[item]}` with `params` and `aspect`)
- Test: `tests/renderer/exportOne.test.ts`, `e2e/export-watermark.spec.ts` (new; set up like `e2e/editor-export.spec.ts`)

**Interfaces:**
- Consumes: `drawWatermark`, `loadWatermarkLogo` (Task 2); `listWatermarks`, `getExportWatermark`, `setExportWatermark` (Task 1); existing `renderFullRes`, `enlargeScale`, `window.picx.enlargeImage`, `window.picx.exportImage`.
- Produces:
  - `type ExportSize = { longEdge: number } | { width: number } | null` (null = original)
  - `interface ExportOptions { format: ExportFormat; quality: number; size: ExportSize; enlarge: 1 | 2 | 4; dir: string | null; watermark: Watermark | null }`
  - `exportOne(item: MediaItem, params: EditParams, opts: ExportOptions, logo: ImageBitmap | null): Promise<{ path: string; notes: ExportNote[] }>`
  - `type ExportNote = 'graphics-limit' | 'enlarge-capped' | 'too-big-to-enlarge' | 'no-watermark'`
  - `maxSideFor(size: ExportSize, outW: number, outH: number): number | null` — pure; `{ width }` → the long edge that gives that width for this shape.
  - `ExportDialog` props become `{ items: MediaItem[]; params?: EditParams; aspect?: number; onClose(): void }`; `params`/`aspect` are given in the editor (one item, unsaved edits).

- [ ] **Step 1: Write the failing unit tests** for `maxSideFor`: `null` → `null`; `{ longEdge: 1600 }` → `1600`; `{ width: 800 }` with 2000×1000 → `800`; with 1000×2000 → `1600`.
- [ ] **Step 2: Run** `npx vitest run tests/renderer/exportOne.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `exportOne.ts`: `renderFullRes(item.id, params, maxSideFor(size, outputSize(item.width, item.height, params)))` → if `watermark`: `createImageBitmap(new Blob([bytes]))` onto an `OffscreenCanvas`, `drawWatermark`, `convertToBlob({ type: 'image/png' })`; a `false` result adds `'no-watermark'` and keeps the unmarked bytes → enlarge as `ExportDialog` does today → `exportImage`. Move the current `run()` body here; the dialog keeps only state and display.
- [ ] **Step 4: Run** `npx vitest run tests/renderer/exportOne.test.ts` — Expected: PASS.
- [ ] **Step 5: Update `ExportDialog`** for one item: add `{ label: 'Long edge 1600 px', value: 1600 }` after 2048; a `data-testid="export-watermark"` select ("None" + `listWatermarks()` names) starting at `getExportWatermark()`; on Export, `setExportWatermark(choice)`, load the logo once with `loadWatermarkLogo`, call `exportOne`. Notes map to today's sentences plus `'no-watermark'` → "Exported without its watermark (logo missing)."
- [ ] **Step 6: Write the e2e** `e2e/export-watermark.spec.ts` (skip without WebGL, `PICX_USER_DATA` temp dir, one 400×300 mid-grey JPEG):
  - `'a white text watermark lands in the bottom-right corner'`: `saveWatermarks([{ ...DEFAULT_WATERMARK, name: 'Me', text: 'ME', size: 40, opacity: 100 }])`; open editor → Export… → pick "Me" in `export-watermark` → PNG → `export-go`; sharp `extract` of the bottom-right 160×60 region has max red channel > 230, the top-left 160×60 region stays grey (all channels 110–150).
  - `'the choice is remembered'`: reopen Export… → `export-watermark` value is "Me".
  - `'a missing logo exports without the mark and says so'`: save a logo watermark with `logo: 'a'.repeat(64)`, export → `export-note` contains "without its watermark".
- [ ] **Step 7: Run** `npm run build && npx playwright test e2e/export-watermark.spec.ts e2e/editor-export.spec.ts` — Expected: PASS (the existing export tests still pass).
- [ ] **Step 8: Commit** `git commit -am "feat: export with a watermark; one export path"` (add new files).

### Task 4: Export a selection

**Files:**
- Modify: `src/renderer/src/editor/ExportDialog.tsx` (many mode), `src/renderer/src/components/EditActions.tsx` (entry + dialog), `src/renderer/src/editor/batch.ts` (reuse `editable()`)
- Test: `e2e/export-selection.spec.ts` (new)

**Interfaces:**
- Consumes: `exportOne`, `ExportOptions` (Task 3); `editable(ids)` from `batch.ts`; `window.picx.getEdits`, `window.picx.getMedia`.
- Produces: an "Export…" `MenuEntry` in `EditActions` entries (selection bar ⋯ and right-click, and the viewer which already uses `EditActions`).

- [ ] **Step 1: Write the e2e** (library: `a/x.jpg`, `b/x.jpg` (same name), `c/y.jpg`, one short video `v.mp4` from an existing fixture used by `e2e/video-edit.spec.ts`; stub `dialog.showOpenDialog` to a temp `out` folder as in `e2e/editor-styles-ui.spec.ts:196`):
  - `'exports the photos of a selection into a chosen folder'`: select all → ⋯ → "Export…" → heading "Export 3 photos", text "1 video is left out" → choose folder → `export-go` → `export-done` text "3 photos exported" → `out` holds `x-edited.jpg`, `x-edited-2.jpg`, `y-edited.jpg` and no `.picx-tmp`.
  - `'each photo keeps its own edits'`: save a crop on `y.jpg` beforehand → its export has the cropped size; the others the original size.
  - `'stop after the first'`: with `enlarge` unavailable and a 4096 long edge, click "Stop" as soon as `batch-progress` shows "1 of 3" → `export-done` says "1 photo exported" (accept 1 or 2: assert fewer than 3 files).
  - `'a missing logo is counted, the rest go on'`: logo watermark with a missing logo → 3 files written; note "3 photos were exported without their watermark (logo missing)".
  - `'only videos: no dialog'`: select only the video → ⋯ → "Export…" → note "Only photos can be exported this way." and no `export-dialog`.
- [ ] **Step 2: Run** `npm run build && npx playwright test e2e/export-selection.spec.ts` — Expected: FAIL (no "Export…" entry).
- [ ] **Step 3: Implement.** `EditActions`: entry `{ label: 'Export…', onClick }` → `editable(ids)`; no ids → `note('Only photos can be exported this way.')`; else open `ExportDialog` with the `MediaItem`s and the count left out. `ExportDialog` many mode: title "Export N photos"; folder default "Next to each original"; on Export, loop with the same Stop/progress as `EditActions` (`data-testid="batch-progress"`, "N of M"), each photo with `normalizeEdits((await getEdits(id))?.params ?? DEFAULT_EDITS)`; a throw counts as failed and continues. Done view: `export-done` "N photo(s) exported", then one line per note kind with its count, failures "N couldn’t be exported", and Show in folder when a folder was chosen. Exact width in many mode applies `{ width }` per photo.
- [ ] **Step 4: Run** `npx playwright test e2e/export-selection.spec.ts e2e/editing.spec.ts e2e/copy.spec.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -am "feat: export a selection of photos"` (add new files).

### Task 5: Settings › Watermarks

**Files:**
- Create: `src/renderer/src/components/WatermarksSettings.tsx`
- Modify: `src/renderer/src/components/SettingsView.tsx` (new `<section>` with `<h2>Watermarks</h2>` after "Library")
- Test: `e2e/settings-watermarks.spec.ts` (new)

**Interfaces:**
- Consumes: Task 1 IPC; `drawWatermark`, `loadWatermarkLogo` (Task 2); `DEFAULT_WATERMARK`.

- [ ] **Step 1: Write the e2e:**
  - `'add, edit and delete a text watermark'`: Settings → "Add watermark" → name "Proof", text "PROOF", place "Centre" → Save → listed as "Proof · Text"; `listWatermarks()` returns it with `place: 'centre'`; Edit → opacity 30 → Save → stored 30; Delete → confirm → list empty.
  - `'a logo watermark'`: stub `dialog.showOpenDialog` to a PNG fixture → "Add watermark" → kind "Logo" → "Choose logo…" → preview canvas (`data-testid="watermark-preview"`) is visible → Save → stored `logo` is 64 hex and `picx://watermark/<logo>` fetches with status 200.
  - `'a name is used once'`: adding a second "proof" shows "There is already a watermark called proof." and does not save.
- [ ] **Step 2: Run** `npm run build && npx playwright test e2e/settings-watermarks.spec.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** the list (name, "Text"/"Logo") with Add / Edit / Delete (`Confirm`), and a form: Name, Kind (Text / Logo), Text or "Choose logo…", Place (5 options), Size, Margin, Opacity sliders (ranges from Global Constraints), Colour (text only). Preview: two canvases, 240×160 and 120×180, mid-grey, drawn with `drawWatermark` on every change. Saving calls `saveWatermarks` with the whole list.
- [ ] **Step 4: Run** `npx playwright test e2e/settings-watermarks.spec.ts e2e/settings.spec.ts` — Expected: PASS.
- [ ] **Step 5: Full check** `npm run build && npx vitest run && npm run e2e` — Expected: all pass (WebGL-dependent specs may skip where there is no WebGL, as today).
- [ ] **Step 6: Commit** `git commit -am "feat: Settings › Watermarks"` (add new files).
