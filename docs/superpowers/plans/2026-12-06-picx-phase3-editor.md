# picx Phase 3 — Photo Editor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Non-destructive everyday photo editing — crop, rotate/straighten, flip, light and colour adjustments, presets — with a live GPU preview, undo/redo, before/after, edited thumbnails in the library, and full-resolution export to a new file.

**Architecture:** Edits are stored per photo as a validated JSON parameter set (`edits` table, migration v4). One WebGL2 pipeline (`EditRenderer`, renderer process) draws both the live preview and the full-resolution export, so what you see is what you export. On save the renderer also renders an edited 2048 px preview + 320 px thumb and hands them to main, which caches them under an edit-specific key; `picx://thumb|preview` serve the edited versions. Export: renderer renders at full size to an `OffscreenCanvas`, main writes the bytes with sharp (re-attaching the original's EXIF with orientation reset) to a new, never-overwriting file name.

**Tech Stack:** WebGL2 (GLSL ES 3.00), existing Electron/React/sharp stack.

**Spec:** `docs/superpowers/specs/2026-12-06-picx-photo-manager-design.md` (§9 Editor, §2 goals, anti-goals)

## Global Constraints

- Originals are never written. Export always creates a new file; name `<stem>-edited.<ext>`, then `<stem>-edited-2.<ext>`, … if taken.
- Photos only; videos are not editable (button hidden). RAW is not editable.
- Edit parameters and ranges (all default 0 / false / null):
  | key | range | meaning |
  |---|---|---|
  | `exposure` | −3 … +3 (EV) | multiply linear RGB by 2^ev |
  | `contrast` | −100 … 100 | S-curve around 0.5 in perceptual space |
  | `highlights` | −100 … 100 | lift/compress tones above 0.5 luminance |
  | `shadows` | −100 … 100 | lift/compress tones below 0.5 luminance |
  | `temperature` | −100 … 100 | warm (+) / cool (−) white balance |
  | `tint` | −100 … 100 | magenta (+) / green (−) |
  | `vibrance` | −100 … 100 | saturation weighted toward low-saturation pixels |
  | `saturation` | −100 … 100 | −100 = monochrome |
  | `rotate90` | 0 … 3 | quarter turns clockwise |
  | `straighten` | −45 … 45 (deg) | fine rotation, auto-cropped to the largest inscribed rect |
  | `flipH`, `flipV` | bool | |
  | `crop` | `{x,y,w,h}` normalised to the rotated+straightened image, or null | |
  | `preset` | string id or null | label only; presets set the numeric values |
- Presets (fixed values): Vivid (contrast 20, vibrance 35, saturation 10), Warm (temperature 30, tint 5, vibrance 10), Cool (temperature −30, vibrance 10), Mono (saturation −100, contrast 15), Fade (contrast −25, shadows 25, saturation −20), Punch (contrast 35, highlights −20, shadows 20, vibrance 20).
- Export formats JPEG (quality 92 default), PNG, WebP (quality 90); sizes Original / long edge 4096 / 2048.
- Edited derivatives cache key: `<content_hash>-e<edit_version>`; edit_version increments on every save.
- Copy (exact): Edit button "Edit"; editor buttons "Done", "Cancel", "Reset", "Export…"; export dialog title "Export photo".

## Review Focus

1. **Huge originals** (50 MP JPEG, > `MAX_TEXTURE_SIZE`): export must downscale to the GPU limit with a visible note ("Exported at 8192 px — the largest size this computer’s graphics can process.") rather than fail or crash. Test in Task 6.
2. **Lost WebGL context** (GPU reset, sleep/wake): editor shows "Preview paused — click to restore" and recreates the context; no data loss. Test in Task 4 (simulate with `WEBGL_lose_context`).
3. **File changed on disk while edits exist** (content hash changes): edits stay attached (keyed by media id), derivatives are regenerated on next open; export reads the current file. Test in Task 2.
4. **Export target not writable / disk full**: error shown, nothing partial left behind. Test in Task 6.
5. **EXIF orientation + crop**: crop rectangles are in display orientation; an Orientation-6 JPEG edited and exported comes out upright with orientation tag 1. Test in Task 6.

---

### Task 1: Edit parameters model and geometry (shared, pure)

**Files:** `src/shared/edits.ts`; **Test:** `tests/shared/edits.test.ts`
**Interfaces (produces):** `type EditParams` per Global Constraints; `DEFAULT_EDITS`; `normalizeEdits(x: unknown): EditParams` (clamps ranges, drops unknown keys, invalid → default); `isIdentity(p): boolean`; `PRESETS: Record<string, Partial<EditParams>>`; `outputSize(srcW, srcH, p): {w, h}`; `straightenInscribedScale(w, h, deg): number` (scale so the rotated image fully covers the frame); `geometryMatrix(srcW, srcH, p): Float32Array` (3×3 mapping output UV → source UV including rotate90, flips, straighten, crop).
- [ ] Tests: clamping and unknown-key removal; identity detection; `outputSize` for rotate90=1 swaps; crop {0.25,0.25,0.5,0.5} halves both; straighten 10° on 4000×3000 keeps aspect and scale > 1 such that corners stay inside; `geometryMatrix` maps output centre to source centre and output (0,0) to the expected source corner for rotate90/flip combos. FAIL → implement → PASS → commit.

### Task 2: Storage, edited derivatives and protocol

**Files:** `src/main/db/schema.ts` (migration v4), `src/main/library/edits.ts`, `src/main/mediaUrl.ts`, `src/main/ipc.ts`, `src/shared/{types,api}.ts`, `engine/tests/fixtures/schema.sql`; **Test:** `tests/library/edits.test.ts`, `tests/main/protocol.test.ts`
**Interfaces:** migration v4 `CREATE TABLE edits (media_id INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE, params TEXT NOT NULL, version INTEGER NOT NULL, updated_at INTEGER NOT NULL)`; `getEdits(db, id): {params, version} | null`; `saveEdits(db, id, params): number /*new version*/` (identity params delete the row); `MediaItem.editVersion: number` (0 = unedited); `editedThumbPath/editedPreviewPath(userData, hash, version)`; `saveEditedDerivatives(userData, hash, version, previewJpeg: Buffer)` (writes preview + 320 px webp thumb via sharp); `resolveMediaUrl` serves edited derivatives for `thumb`/`preview` when `editVersion > 0` and the files exist, else the originals; new host `picx://fullres/<id>` = original for browser formats, else a full-resolution JPEG made on demand by main (HEIC via the OS decoder, TIFF via sharp) cached at `<userData>/cache/fullres/<hash>.jpg`. IPC: `getEdits(id)`, `saveEdits(id, params, previewJpeg: Uint8Array)`, `revertEdits(id)`.
- [ ] Tests: save/get/version increments; identity params remove the row and `editVersion` returns to 0; protocol serves edited thumb when present, falls back otherwise; a changed `content_hash` keeps the edits row (review focus 3). Update the schema fixture. FAIL → implement → PASS → commit.

### Task 3: WebGL pipeline

**Files:** `src/renderer/src/editor/shaders.ts`, `src/renderer/src/editor/renderer.ts`; **Test:** `e2e/editor-pipeline.spec.ts`
**Interfaces:** `class EditRenderer { constructor(canvas: HTMLCanvasElement | OffscreenCanvas); setSource(img: ImageBitmap): void; render(p: EditParams, outW: number, outH: number): void; readPixels(): Uint8Array; maxTextureSize: number; onContextLost(cb); dispose() }`. Fragment pipeline in this order: sRGB→linear, white balance (temperature/tint as per-channel gains in linear), exposure, sRGB encode, highlights/shadows (luminance masks), contrast curve, vibrance, saturation (Rec.709 luma), clamp. Geometry via `geometryMatrix` uniform, bilinear sampling, outside-image = transparent black (never visible thanks to inscribed crop).
- [ ] Tests (Playwright evaluates in the app window on a generated 4×4 test image): identity output equals input within ±1; exposure +1 maps sRGB 0.5 to 0.686 ±0.01; saturation −100 gives R=G=B; temperature +100 gives R > input R and B < input B; rotate90=1 moves the top-left pixel to the top-right; flipH mirrors. FAIL → implement → PASS → commit.

### Task 4: Editor UI

**Files:** `src/renderer/src/editor/Editor.tsx`, `Sliders.tsx`, `CropOverlay.tsx`, `useEditHistory.ts`, `assets/main.css`, `Viewer.tsx` (Edit button, `E` key), `SelectionActions.tsx` (Edit when one photo selected)
**Interfaces / behaviour:** full-window editor over the viewer. Canvas preview renders at screen resolution from `picx://preview/<id>` (2048 px) while dragging and from `picx://fullres/<id>` once loaded (≤ 4096 px for preview). Right panel: Presets row; Light (Exposure, Contrast, Highlights, Shadows); Colour (Temperature, Tint, Vibrance, Saturation); Geometry (Crop with aspect Free/Original/1:1/4:3/16:9, Rotate left/right, Flip H/V, Straighten). Double-click a slider label resets it. Keys: `\` hold for before, Cmd/Ctrl+Z undo, Shift+Cmd/Ctrl+Z redo, `C` crop mode, Esc cancel crop / close (confirm discard when dirty: "Discard your changes?"), Enter apply crop. `useEditHistory` (unit-tested): coalesces slider drags into one undo step on pointer-up; cap 200 steps. Done = save (renders edited preview 2048 px, sends to main) and closes; Cancel discards. Context loss → overlay "Preview paused — click to restore".
- [ ] **Test:** `tests/renderer/editHistory.test.ts` (push/undo/redo/coalesce/cap). Manual: edit, Done, grid thumb shows edit; reopen restores sliders; undo/redo; before/after; crop with aspect; context loss via `WEBGL_lose_context` shows overlay and restores. Commit.

### Task 5: Library integration

**Files:** `Thumb.tsx` (EDITED badge), `Viewer.tsx` (shows edited preview; "Revert to original" in info panel), `InfoPanel.tsx`, `src/main/library/media.ts` (editVersion in items; `MediaQuery.edited?: boolean` filter), `SearchBar.tsx` (Edited filter)
- [ ] Tests (vitest): `edited: true` filter; trash of an edited photo removes its edits row (cascade) and edited cache files are left for cache cleanup (phase 4). e2e: edit → grid tile shows "EDITED", viewer shows edited preview, revert restores. Commit.

### Task 6: Export

**Files:** `src/renderer/src/editor/ExportDialog.tsx`, `src/renderer/src/editor/exportImage.ts`, `src/main/export.ts`, IPC `exportImage(id, bytes, {format, dir|null})`, `chooseExportFolder()`; **Test:** `tests/main/export.test.ts`, `e2e/editor-export.spec.ts`
**Interfaces:** `exportTargetPath(dir, stem, ext): Promise<string>` (never an existing file); `writeExport(originalPath, bytes, target, format, quality): Promise<{path}>` — sharp re-encodes PNG input to the requested format, copies the original's EXIF/ICC with orientation set to 1, writes to `<target>.tmp` then renames; on error removes the temp and throws `PICX_EXPORT_FAILED: <reason>`. Renderer: `renderFullRes(id, params, maxSide|null)` → `{bytes, width, height, downscaled: boolean}` using an OffscreenCanvas `EditRenderer` limited to `min(maxTextureSize, 16384)`.
- [ ] Tests: target naming never overwrites (`-edited`, `-edited-2`); unwritable directory → error, no temp left; EXIF orientation written as 1 and other EXIF (Make/Model/DateTimeOriginal) preserved (review focus 5). e2e: export an Orientation-6 JPEG with crop → output upright, expected size; huge image path reports `downscaled` when forced with a small `maxSide`. Commit.

### Task 7: Final checks

- [ ] `npm test`, `npm run engine:test`, `npm run build`, `npx playwright test`; `npm run dist` on macOS and verify edit + export in the packaged app. Commit.
