# Export selection and watermarks

## Why

The user sends photos to clients and posts them online. Both mean exporting many photos at once, often smaller (online)
or larger (client prints from small files), and often with their mark on them: a big "PROOF" on client previews, a
small corner logo or "© name" on posts, nothing on client finals. Today picx exports one photo at a time from the
editor, with no watermark.

## Goals

- Export any selection of photos in one go: format, quality, size, enlarge 2× / 4×, folder; with progress and Stop.
- Named watermarks, kept in Settings: text or a PNG logo, placed by corner (or centre), margin, opacity and size as a
  share of the photo's width. Pick one (or none) in the export dialog; the last choice is remembered.
- The same dialog and the same code path for one photo (editor) and many (selection).

## Non-goals

- Watermarks stored on photos as an edit, or shown in the library or viewer. Library photos stay clean.
- Removing watermarks (a separate project: text boxes + erase).
- Exporting videos (they are skipped and counted).
- Bulk Auto-enhance, presets, ratings (separate items on the bulk-edit list).
- Tiled / repeated watermarks across the whole photo (could come later as a placement).

## Anti-goals

- A mark that looks different on export from its preview in Settings.
- A 4× enlarged export with a crisp mark on a soft photo, or a mark that is tiny on big exports and huge on small ones.
- A failed photo stopping the whole batch, or overwriting any existing file.

## Approaches

- **A. Stamp in the window, on the canvas the export is already drawn on (chosen).** One `exportOne()` shared by the
  editor's export and Export selection: render full size → stamp the watermark → enlarge → write. Text uses the
  browser's fonts like Markup; the Settings preview uses the same drawing function, so it matches the output.
- B. Stamp in the main process with sharp just before writing. Rejected: sharp draws text through SVG with
  platform-dependent fonts, so the mark wouldn't match the preview, and the preview would need a second renderer.
- C. Watermark as an edit on each photo. Rejected: the user wants it per export, and library photos to stay clean.

## Design

### Watermarks (data)

`src/shared/types.ts`:

```ts
type WatermarkPlace = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'centre'
interface Watermark {
  name: string                     // unique, trimmed, case-insensitive like presets
  kind: 'text' | 'logo'
  text: string                     // kind 'text': up to 200 characters
  logo: string | null              // kind 'logo': sha256 of the stored PNG
  place: WatermarkPlace
  size: number                     // width of the mark as % of the photo's width, 2–80 (default 20)
  margin: number                   // gap to the edges as % of the photo's shorter side, 0–20 (default 3)
  opacity: number                  // 5–100 (default 60)
  colour: 'white' | 'black'        // kind 'text' (default white, with a soft shadow for legibility)
}
```

- Stored in the `settings` table under `watermarks` as JSON, through `listWatermarks` / `saveWatermarks` in a new
  `src/main/library/watermarks.ts`, copying the pattern of `src/main/library/presets.ts`: names unique and trimmed,
  values clamped, nonsense dropped.
- The last choice in the export dialog (a watermark name or none) is stored under `export_watermark`; a name that no
  longer exists reads as none.
- Logos: `chooseWatermarkLogo()` opens a file dialog (PNG, JPEG, WebP), copies the file into
  `<userData>/watermarks/<sha256>.png` (converted to PNG with sharp, longest side capped at 4096) and returns the hash.
  Served at `picx://watermark/<sha256>`. A logo file no longer used by any watermark is deleted on save.

### Drawing

`src/renderer/src/editor/watermark.ts`: `drawWatermark(ctx, width, height, wm, logo?: ImageBitmap)`.

- Mark width = `size%` of the photo's width; a text mark's font size is chosen so the text's width matches it, a logo
  keeps its shape. A mark taller than 40% of the photo is scaled down to fit.
- Placed in its corner with `margin%` of the shorter side; centre ignores margin.
- Drawn at `opacity`; text in a system sans-serif, bold, with a soft shadow in the opposite colour.
- Used by both the export and the Settings preview.

### Export pipeline

`src/renderer/src/editor/exportOne.ts`:

```ts
exportOne(id, params, opts: { format, quality, maxSide | exactWidth, enlarge: 1|2|4, dir, watermark: Watermark | null })
  → { path, note }
```

1. `renderFullRes(id, params, maxSide)` as today.
2. If a watermark: decode the PNG to a canvas, `drawWatermark`, encode back to PNG. Stamped **before** enlarging, so an
   enlarged copy enlarges the mark with the photo.
3. Enlarge as today (`enlargeScale` + `window.picx.enlargeImage`).
4. `window.picx.exportImage(id, bytes, { format, quality, dir })` as today: never overwrites, copies EXIF.

`ExportDialog` calls `exportOne` for its single photo; its look stays, plus a Watermark picker.

### Export selection

- An **Export…** entry in the selection bar's ⋯ menu and the right-click menu (`EditActions` entries), enabled when
  the selection has at least one photo.
- Opens `ExportDialog` in many mode: title "Export N photos"; videos and photos not yet readable are left out and said
  so ("2 videos are left out").
- Size: Original, Long edge 4096, 2048, **1600** (new, also in the single dialog), or Exact width. Exact width applies
  to each photo; the height follows each photo's shape.
- Folder: Next to each original (default) or a chosen folder.
- Each photo is exported with its own saved edits (`getEdits`; none = as taken).
- Runs one after another, with "N of M", a progress bar and Stop (stops after the current photo). A photo that fails is
  counted and the batch goes on. At the end: "N exported", plus failures and notes (graphics limit, too big to
  enlarge), and Show in folder for a chosen folder.

### Settings › Watermarks

A new section in `SettingsView`: the list of watermarks (name, kind) with Add, Edit, Delete. Editing shows the fields
above and a live preview drawn with `drawWatermark` on two sample shapes (landscape and portrait) so size and margin
can be judged.

## Constraints

- The export folder must be one chosen in this session or the original's (`exportRequest`); unchanged.
- The graphics limit (`renderFullRes`) and `MAX_ENLARGED` (16384 px) still apply per photo.
- Enlarging needs the upscale model; without it the Enlarge control is disabled as today.
- No change to the library database schema beyond two settings keys.

## Tests

- Unit: `watermarks.ts` keeps, cleans and clamps (like `tests/main/presets.test.ts`); logo import and clean-up;
  `drawWatermark` places and sizes the mark (pixel checks on an OffscreenCanvas where available, else the maths
  split into a pure `watermarkBox()` function and tested).
- e2e: export 3 photos + 1 video with a text watermark to a folder: 3 files, the video counted as left out, the mark's
  corner differs from the unmarked export; Stop after the first; the single export with a watermark.

## Left to the builder

- Exact styling of the Settings section and the dialog's extra rows.
- Whether the PNG decode/encode in step 2 goes through an OffscreenCanvas or `renderFullRes` gains a hook to draw
  before encoding (preferred if simple: one encode fewer).
- Shadow strength and the font stack.
