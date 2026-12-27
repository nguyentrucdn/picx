# Bulk edits (the rest of the list) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rate/flag, apply preset, rotate/flip, Auto-enhance, remove text and logos, and undo the last bulk change, for a selection of photos.

**Architecture:** Every look-changing action is a new kind in `batchEdit` (`src/renderer/src/editor/batch.ts`), which also records each photo's previous edits in a one-run `bulk_undo` table in the library database. Ratings and flags call the existing `setRating` / `setFlag`. Text removal turns stored text boxes (new `photo_text.boxes` column) or one corner-anchored box into ordinary erase-brush strokes, reviewed in a full-window screen before saving.

**Tech Stack:** Electron, React, TypeScript, better-sqlite3, vitest, Playwright; engine models via the existing fake-model setup in `e2e/editor-ai.spec.ts` / `e2e/editor-ai2.spec.ts`.

**Spec:** `docs/superpowers/specs/2026-12-27-bulk-edits-design.md`

## Global Constraints

- Originals are never written; all changes are edits through `saveEdits` / `revertEdits`.
- No new main-process file deletion (`tests/main/trash.test.ts`).
- Schema: one new migration appended to `src/main/db/schema.ts`: table `bulk_undo` and column `photo_text.boxes`.
- One undo run kept; a new run replaces it; kept across restarts.
- Keys on the grid: `0`–`5` rate, `P` pick, `X` reject, `U` no flag; only when `reviewKeyAllowed` and no viewer/editor open.
- Auto-enhance values: `deblur: 60`, `restore: 70`, `haze: -40`, `colorize: 100`; black and white = mean HSV saturation of a 200 px copy < 0.06. Only "Light and colour" ticked by default.
- Remove text and logos: at most 100 photos ("Choose up to 100 photos at a time."); text boxes grown by 25% of their height on every side; "Only near the edges" = within 20% of the width/height of an edge, default off.
- Boxes and erase strokes share one space: 0–1 of the photo as the engine's `_load` reads it (`read_text` and `erase` both use it); stroke `r` is a share of the long side.
- Undo labels: "Auto-fix", "Paste edits", "Remove edits", "Apply preset <name>", "Rotate left", "Rotate right", "Flip horizontal", "Flip vertical", "Auto-enhance", "Remove text and logos". Menu entry: "Undo <label> (<N> photo|photos)".

## Review Focus

1. Undo after the user opened one of the photos in the editor and saved → that photo is skipped and counted, the rest restored (Task 2 e2e).
2. A bulk run where every photo fails (e.g. engine down) → no undo run is recorded, and an older run is not replaced by an empty one (Task 1 unit).
3. Rotate a selection that includes photos with no edits → each gets a fresh edit with only the rotation; undo puts them back to "no edits" (Task 2 e2e).
4. Same-spot box drawn on a landscape photo applied to a portrait one → it lands in the same corner, inside the photo (Task 5 unit).
5. Remove text on a photo whose stored text predates boxes (`boxes` null) → it is read again when the review opens, not shown as "Nothing found" (Task 6 unit).

---

## File Structure

- `src/main/library/bulkUndo.ts` (new): record / get / clear the undo run.
- `src/main/db/schema.ts`: the migration.
- `src/shared/api.ts`, `src/main/ipc.ts`: new IPC methods.
- `src/renderer/src/editor/batch.ts`: new kinds, undo recording, `undoLastBulk()`.
- `src/renderer/src/components/MoreMenu.tsx`: submenus.
- `src/renderer/src/components/EditActions.tsx`, `SelectionActions.tsx`: entries, keys.
- `src/shared/enhance.ts` (new, pure): `isMonochrome`, `enhancePlan`.
- `src/renderer/src/components/EnhanceDialog.tsx` (new).
- `src/shared/eraseAreas.ts` (new, pure): `grow`, `nearEdge`, `anchorBox`, `placeBox`, `boxStrokes`.
- `src/main/textReader.ts`: store boxes; `readTextBoxes(id)`.
- `src/renderer/src/components/RemoveMarksView.tsx` (new): the review window.

---

### Task 1: Undo store

**Files:** Create `src/main/library/bulkUndo.ts`; modify `src/main/db/schema.ts`, `src/shared/api.ts`, `src/main/ipc.ts`, `src/preload` (no change needed: `INVOKE_METHODS` drives it); test `tests/main/bulkUndo.test.ts`.

**Interfaces:**
- Produces:
  - `interface BulkUndoEntry { mediaId: number; params: EditParams | null; versionAfter: number }`
  - `interface BulkUndoRun { label: string; madeAt: number; entries: BulkUndoEntry[] }`
  - main: `recordBulkRun(db, label: string, entries: BulkUndoEntry[]): void` (no-op when entries is empty), `getBulkRun(db): BulkUndoRun | null`, `clearBulkRun(db): void`
  - IPC: `recordBulkRun(label, entries): Promise<void>`, `getBulkRun(): Promise<BulkUndoRun | null>`, `clearBulkRun(): Promise<void>`
  - Migration: `CREATE TABLE bulk_undo (media_id INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE, params TEXT, version_after INTEGER NOT NULL, label TEXT NOT NULL, made_at INTEGER NOT NULL); ALTER TABLE photo_text ADD COLUMN boxes TEXT;`

- [ ] **Step 1: Failing tests** (`openDb` + `insert` helpers as in `tests/library/*.test.ts`):
  - `'a run is recorded and read back'`: record "Paste edits" with entries `[{ mediaId: a, params: {...DEFAULT_EDITS, exposure: 1}, versionAfter: 7 }, { mediaId: b, params: null, versionAfter: 8 }]` → `getBulkRun` equals `{ label: 'Paste edits', madeAt: <number>, entries: <same, params normalized> }`.
  - `'a new run replaces the old one'`: record A then B → only B's entries and label.
  - `'an empty run changes nothing'`: record A, then `recordBulkRun(db, 'X', [])` → still A.
  - `'removed photos leave the run'`: delete media row `a` → entries only `b`; delete `b` → `getBulkRun` is `null`.
  - `'clear'`: `clearBulkRun` → `null`.
  - `tests/library/schemaDump.test.ts` updated for the new table and column if it snapshots the schema.
- [ ] **Step 2: Run** `npx vitest run tests/main/bulkUndo.test.ts` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `bulkUndo.ts` (one `transaction`: `DELETE FROM bulk_undo` then inserts; params as JSON, read back through `normalizeEdits`), the migration, and the IPC methods.
- [ ] **Step 4: Run** `npx vitest run tests/main/bulkUndo.test.ts tests/library/schemaDump.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `feat: keep the last bulk change to undo`

### Task 2: Preset, rotate/flip and undo in the bulk menu

**Files:** Modify `src/renderer/src/editor/batch.ts`, `src/renderer/src/components/MoreMenu.tsx`, `src/renderer/src/components/EditActions.tsx`, `src/renderer/src/components/SelectionActions.tsx` (right-click conversion of submenus); test `e2e/bulk-edits.spec.ts` (new; set up like `e2e/editing.spec.ts`: photos `a.jpg`, `b.jpg`, `c.jpg`, video `v.webm`).

**Interfaces:**
- Consumes: Task 1 IPC; `withLook`, `applyQuickEdit`, `listPresets`.
- Produces:
  - `type BatchEdit = { kind: 'auto' } | { kind: 'paste'; look: Look } | { kind: 'remove' } | { kind: 'preset'; name: string; look: Look } | { kind: 'turn'; turn: 'left' | 'right' | 'flipH' | 'flipV' } | { kind: 'change'; label: string; change: (p: EditParams, id: number) => Promise<EditParams | null> }` — `change` returning null skips the photo (counted in `skipped`).
  - `batchEdit(ids, what, progress): Promise<{ done: number; failed: number; skipped: number }>` — records the undo run (label per Global Constraints; `change` uses its own `label`) with each changed photo's previous params and the version `applyQuickEdit` returned (0 for remove).
  - `undoLastBulk(progress): Promise<{ restored: number; skipped: number }>` — restores entries whose current `getEdits(id)?.version ?? 0` equals `versionAfter`; params null → `revertEdits`; then `clearBulkRun`.
  - `MenuEntry` gains `submenu?: MenuEntry[]`; `MoreMenu` shows a submenu's entries indented under its label; the right-click menu maps it to `MenuAction.submenu`.
  - `turnEdits(p: EditParams, turn): EditParams` in `batch.ts` — the same change the viewer's rotate/flip makes (reuse its code path; move it into this function if it is inline in `Viewer.tsx`).

- [ ] **Step 1: Failing e2e** in `e2e/bulk-edits.spec.ts`:
  - `'apply a preset to a selection; videos are left out'`: save preset "Crisp" (`sharpness: 40`) via `savePresets`; select a, b, v → ⋯ → Apply preset › Crisp → "2 photos changed." → a and b have `sharpness: 40`.
  - `'rotate right twice and flip'`: select a, c → Rotate right ×2, Flip horizontal → c (had no edits) has `rotate90: 2` and its flip set, and nothing else non-default.
  - `'undo the last bulk change'`: after the flip → ⋯ shows "Undo Flip horizontal (2 photos)" → click → "2 photos put back" → c's flip cleared, rotation 2 kept.
  - `'undo skips a photo edited since'`: paste a look on a, b → open b in the editor, change exposure, save → Undo Paste edits → note "1 photo put back; 1 edited since was left as it is." → b keeps the new exposure.
  - `'undo back to no edits'`: c reverted (Remove edits) and edited fresh by Rotate right → undo → `getEdits(c)` is null.
  - `'no presets yet'`: with no presets, Apply preset shows a disabled "No presets yet".
- [ ] **Step 2: Run** `npm run build && npx playwright test e2e/bulk-edits.spec.ts` — Expected: FAIL (no entries).
- [ ] **Step 3: Implement** the kinds, recording, `undoLastBulk`, submenus, and entries: "Apply preset" (submenu), "Rotate left", "Rotate right", "Flip horizontal", "Flip vertical", and the undo entry (label from `getBulkRun()`, refreshed when the menu opens). Preset asks "already has edits" like paste; turns don't ask.
- [ ] **Step 4: Run** `npx playwright test e2e/bulk-edits.spec.ts e2e/editing.spec.ts e2e/copy.spec.ts e2e/export-selection.spec.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `feat: apply a preset, rotate and flip a selection, and undo the last bulk change`

### Task 3: Rate and flag a selection

**Files:** Modify `src/renderer/src/components/EditActions.tsx` (entries), `src/renderer/src/components/SelectionActions.tsx` (keys in its existing `keydown` effect); test `e2e/bulk-edits.spec.ts`.

**Interfaces:** Consumes `window.picx.setRating(ids, n)`, `setFlag(ids, f)`, `reviewKeyAllowed`, `MenuEntry.submenu` (Task 2).

- [ ] **Step 1: Failing e2e:**
  - `'rate and flag by menu'`: select a, b, v → Rate › 4 stars → note "3 items rated 4 stars" → all three `rating: 4`; Flag › Pick → "3 items flagged Pick".
  - `'rate and flag by keys'`: select a, b → press `2` → both rating 2; `x` → reject; `u` → none; `0` → rating 0. With focus in the search field, `3` changes nothing.
- [ ] **Step 2: Run** `npx playwright test e2e/bulk-edits.spec.ts -g "rate and flag"` — Expected: FAIL.
- [ ] **Step 3: Implement.** Rate submenu: "No stars", "1 star", "2 stars"…"5 stars"; Flag submenu: "Pick", "Reject", "No flag". Notes: "N item(s) rated K star(s)" / "rated no stars", "N item(s) flagged Pick|Reject" / "N item(s) unflagged". Refresh the grid as `setRating` callers do today.
- [ ] **Step 4: Run** `npx playwright test e2e/bulk-edits.spec.ts e2e/viewer.spec.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `feat: rate and flag a selection`

### Task 4: Auto-enhance…

**Files:** Create `src/shared/enhance.ts`, `src/renderer/src/components/EnhanceDialog.tsx`; modify `EditActions.tsx`; tests `tests/shared/enhance.test.ts`, `e2e/bulk-enhance.spec.ts` (new; fake models as `e2e/editor-ai2.spec.ts` for `deblur`, `restore`, and as `e2e/editor-ai.spec.ts` for `colorize`; plus `depth` for haze).

**Interfaces:**
- Consumes: `batchEdit` `change` kind (Task 2), `autoLookOf`, `withLook`, `findFaces`, `useStyleModels`, `DownloadRow`.
- Produces:
  - `isMonochrome(rgba: Uint8ClampedArray): boolean` — mean HSV saturation < 0.06.
  - `type EnhanceFix = 'light' | 'shake' | 'faces' | 'haze' | 'colour'`
  - `enhancePlan(fixes: Set<EnhanceFix>, facts: { faces: boolean; mono: boolean }): { set: Partial<Pick<EditParams, 'deblur' | 'restore' | 'haze' | 'colorize'>>; light: boolean; skipped: EnhanceFix[] }`
  - `MODEL_FOR: Record<Exclude<EnhanceFix, 'light'>, ModelUse>` = `{ shake: 'deblur', faces: 'restore', haze: 'depth', colour: 'colorize' }`

- [ ] **Step 1: Failing unit tests:** `isMonochrome` true for an all-(120,120,120) array and for (100,102,99) noise, false for (200,40,40); `enhancePlan` with all fixes and `{ faces: false, mono: false }` → `set` `{ deblur: 60, haze: -40 }`, `light: true`, `skipped: ['faces', 'colour']`; with `{ faces: true, mono: true }` → adds `restore: 70, colorize: 100`, `skipped: []`; with only `light` → `set {}`, `light: true`.
- [ ] **Step 2: Run** `npx vitest run tests/shared/enhance.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `enhance.ts`.
- [ ] **Step 4: Run** it — Expected: PASS.
- [ ] **Step 5: Failing e2e** `e2e/bulk-enhance.spec.ts` (photos: `grey.png` 160×120 (128,128,128), `red.png` 160×120 (200,40,40), `face.jpg` from `engine/tests/fixtures`):
  - `'colourise only the black-and-white photo'`: select grey + red → ⋯ → Auto-enhance… → untick Light and colour, tick Colourise → the colourise model shows "Download"; click it; Start enabled once ready → Start → note contains "1 photo changed." and "Colourise skipped on 1 colour photo." → grey has `colorize: 100`, red has no edits.
  - `'restore faces only where there are faces'`: select face + red, tick Restore faces → face has `restore: 70`, red untouched, note "Restore faces skipped on 1 photo without faces."
  - `'other edits stay'`: red with `exposure: 0.5` saved; Auto-enhance with Fix shake → red has `deblur: 60` and `exposure: 0.5`.
  - `'undo puts them back'`: after the previous → Undo Auto-enhance (1 photo) → red has `deblur: 0`, `exposure: 0.5`.
- [ ] **Step 6: Run** `npm run build && npx playwright test e2e/bulk-enhance.spec.ts` — Expected: FAIL.
- [ ] **Step 7: Implement** `EnhanceDialog` (rows: Light and colour, Fix shake, Restore faces, Clear haze, Colourise; a `DownloadRow` under each ticked fix whose model isn't ready; Start disabled until ready) and run through `batchEdit({ kind: 'change', label: 'Auto-enhance', change })`, where `change` loads a 200 px preview (`loadBitmap`, as `batchEdit` does for auto), computes `mono` and, if `faces` is ticked, `faces = (await findFaces(String(id))).length > 0`, applies `withLook(p, autoLookOf(b))` when `light`, then `{ ...p, ...set }`; returns null when nothing would change. Report lines: "N photo(s) changed." then one per skipped fix: "Fix shake…" never skips; "Restore faces skipped on N photo(s) without faces."; "Colourise skipped on N colour photo(s)."
- [ ] **Step 8: Run** `npx playwright test e2e/bulk-enhance.spec.ts e2e/bulk-edits.spec.ts` — Expected: PASS.
- [ ] **Step 9: Commit** `feat: Auto-enhance a selection`

### Task 5: Area maths

**Files:** Create `src/shared/eraseAreas.ts`; test `tests/shared/eraseAreas.test.ts`.

**Interfaces:**
- Produces (all boxes `{ x, y, w, h }` in 0–1 of the photo):
  - `grow(box, photoW, photoH): Box` — by 25% of the box's height (in px) on every side, clamped to the photo.
  - `nearEdge(box): boolean` — box lies entirely within 0.2 of the left, right, top or bottom edge.
  - `anchorBox(box): Anchor` where `Anchor = { corner: 'tl' | 'tr' | 'bl' | 'br'; dx: number; dy: number; w: number; h: number }` (dx/dy from that corner, all as shares of width/height of the photo it was drawn on).
  - `placeBox(a: Anchor, photoW: number, photoH: number, drawnW: number, drawnH: number): Box` — same corner, same offset and size **in pixels scaled by the photo's shorter side ratio** (`k = min(photoW, photoH) / min(drawnW, drawnH)`), clamped inside.
  - `boxStrokes(box, photoW, photoH): Stroke[]` — strokes in engine units covering the box.

- [ ] **Step 1: Failing tests:**
  - `grow`: box `{x:.5,y:.5,w:.1,h:.1}` on 1000×1000 → `{x:.475,y:.475,w:.15,h:.15}`; at the edge it is clamped to 0–1.
  - `nearEdge`: `{x:.85,y:.4,w:.1,h:.1}` true; `{x:.4,y:.4,w:.2,h:.2}` false.
  - `anchorBox`/`placeBox`: a box drawn bottom-right on 4000×3000 at 100 px from the right and bottom, 400×100 px, placed on 3000×4000 → bottom-right, 100 px from the right and bottom edges, 400×100 px (k = 1); placed on 2000×1500 → k = 0.5: 50 px offsets, 200×50 px; always inside 0–1.
  - `boxStrokes` coverage: rasterize the strokes like the engine's `_brushed` (lines of width 2r with round ends) on a 1000×800 grid for boxes 300×40, 40×300 and 100×100 px → ≥ 99% of the box's pixels covered, and covered pixels outside the box ≤ 35% of the box's area. (Write the rasterizer as a test helper.)
- [ ] **Step 2: Run** `npx vitest run tests/shared/eraseAreas.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** `boxStrokes`: one stroke along the box's longer side through its centre, `r = 0.6 × shorter side (px)`, endpoints inset by `0.5 × shorter side` from the ends (a single point when the box is near-square, with `r = 0.71 × longer side`); `r` and points converted to engine units (`r / max(photoW, photoH)`, points ÷ width/height); `amount: 1`.
- [ ] **Step 4: Run** it — Expected: PASS.
- [ ] **Step 5: Commit** `feat: areas to erase, as brush strokes`

### Task 6: Text boxes

**Files:** Modify `src/main/textReader.ts`, `src/main/ipc.ts`, `src/shared/api.ts`; test `tests/main/textReader.test.ts` (extend its fake engine).

**Interfaces:**
- Consumes: the `photo_text.boxes` column (Task 1).
- Produces:
  - stored `boxes`: JSON `[{x,y,w,h}]` from `read_text`'s `lines[].box` (`[l, t, w, h]` in 0–1), `[]` when no text.
  - `TextReader.readBoxes(id: number): Promise<Box[] | null>` — the stored boxes when `boxes` is not null and the content hash matches; otherwise reads the photo now (same engine call), stores text and boxes, returns them; null when the text model isn't ready or the photo can't be read.
  - IPC `readTextBoxes(id: number): Promise<Box[] | null>`; `Box` type in `src/shared/eraseAreas.ts` (Task 5).

- [ ] **Step 1: Failing tests:** the fake engine's `read_text` returns `{ text: 'Hello', lines: [{ text: 'Hello', score: 0.9, box: [0.1, 0.8, 0.3, 0.05] }] }`:
  - `'boxes are stored with the text'`: after the loop reads photo A → `photo_text.boxes` parses to `[{ x: 0.1, y: 0.8, w: 0.3, h: 0.05 }]`.
  - `'readBoxes reads a photo read before boxes were kept'`: row with `boxes` NULL → `readBoxes(A)` calls the engine once and returns the box; a second call doesn't call it again.
  - `'readBoxes reads an unread photo at once'`, `'… is null without the text model'`.
- [ ] **Step 2: Run** `npx vitest run tests/main/textReader.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** (share the engine call and the upsert between the loop and `readBoxes`).
- [ ] **Step 4: Run** `npx vitest run tests/main/textReader.test.ts tests/main/contentSearch.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `feat: keep where the text in a photo is`

### Task 7: Remove text and logos…

**Files:** Create `src/renderer/src/components/RemoveMarksView.tsx`; modify `EditActions.tsx`, `src/renderer/src/store.ts` (a `removingMarks: number[] | null` state shown over the app, like `editing`), `App.tsx`; test `e2e/remove-marks.spec.ts` (fake `erase` model as `e2e/editor-ai.spec.ts`; fake `text` model as `e2e/search-places-text.spec.ts`).

**Interfaces:**
- Consumes: `readTextBoxes` (Task 6), `grow`, `nearEdge`, `anchorBox`, `placeBox`, `boxStrokes` (Task 5), `batchEdit` `change` kind (Task 2), `Erasure` (`src/shared/edits.ts`).
- Produces: ⋯ entry "Remove text and logos…"; on apply, each photo with ticked areas gets one new `Erasure { id: <random>, strokes: boxes.flatMap(boxStrokes) }` appended to `erasures`, through `batchEdit({ kind: 'change', label: 'Remove text and logos', … })`.

- [ ] **Step 1: Failing e2e** (photos: `stamp.png` 400×300 grey with "2003 05 17" drawn bottom-right in orange by sharp from SVG; `plain.png` 400×300 grey; `tall.png` 300×400 grey):
  - `'find text: review, untick, erase'`: select stamp + plain → ⋯ → Remove text and logos… → header "1 area on 1 photo will be erased"; plain shows "Nothing found" → Erase → stamp's edits have one erasure whose strokes cover the stamp's area; plain has no edits; note "1 photo changed."
  - `'untick an area'`: open again on stamp → click its area → header "0 areas…"; Erase disabled.
  - `'same spot on photos of other shapes'`: select plain + tall → Same spot → draw a box at the bottom-right of plain → both show one area in their bottom-right corner → Erase → both get an erasure.
  - `'only near the edges'` hides a box in the middle (photo with text drawn in the centre).
  - `'more than 100'`: select 101 items via `useApp.setState` → note "Choose up to 100 photos at a time."
  - `'undo removes the erasures'`: Undo Remove text and logos → stamp has no edits.
- [ ] **Step 2: Run** `npm run build && npx playwright test e2e/remove-marks.spec.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** the view: tabs "Find text" / "Same spot", switch "Only near the edges", grid of photo previews with area outlines (`data-testid="mark-area"`, toggled by click), a large view on click, header count, Erase / Cancel. Text model or erase model missing → `DownloadRow` in place of the tab's content / disabled Erase.
- [ ] **Step 4: Run** `npx playwright test e2e/remove-marks.spec.ts e2e/bulk-edits.spec.ts e2e/editor-ai.spec.ts` — Expected: PASS.
- [ ] **Step 5: Full check** `npm run build && npx vitest run --exclude tests/library/groupsPerf.test.ts && npx vitest run tests/library/groupsPerf.test.ts && npm run e2e` — Expected: all pass (1 pre-existing skip).
- [ ] **Step 6: Commit** `feat: remove text and logos from a selection`
