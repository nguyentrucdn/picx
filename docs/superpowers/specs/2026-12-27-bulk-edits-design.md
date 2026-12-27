# Bulk edits: the rest of the list

## Why

The user edits photos to send to clients and post online, often many at once. picx already has Auto-fix, Copy/Paste
edits, Remove edits and Export for a selection. This finishes the bulk set: rate and flag, apply a preset, rotate and
flip, Auto-enhance with the AI fixes, remove text and logos, and undo the last bulk change.

## Goals

1. **Rate and flag a selection**: stars 0–5 and Pick / Reject / no flag, from the ⋯ menu and right-click menu, and with
   keys on the grid selection.
2. **Apply preset** to a selection.
3. **Rotate left / right, flip horizontal / vertical** a selection.
4. **Auto-enhance…** a selection with chosen fixes, each applied only where it makes sense.
5. **Remove text and logos…** from a selection (under a hundred photos at a time), reviewed before saving.
6. **Undo last bulk change** to how photos look.

## Non-goals

- More than one level of undo; undo for ratings/flags, album changes or trash.
- Removing marks from videos; tiled or rotated watermark detection; text in languages the reader doesn't read.
- Automatic fix-shake detection.
- Bulk crop or straighten.

## Anti-goals

- Wiping text the user wanted (signs, shirts) without them seeing it first.
- An undo that silently overwrites edits the user made by hand after the bulk change.
- An AI fix that runs without its model and reports success.
- Any change to an original file.

## Approaches

- **Undo, chosen: A, in the library database.** Each bulk run first stores every photo's previous edits under a run
  id; undo restores them. B (renderer localStorage, like Copy edits) was rejected: small, clearable, and can't safely
  tell whether a photo was edited since.
- **Erasing found areas, chosen: A, as ordinary erase-brush strokes.** A box becomes thick strokes covering it, through
  the existing erase pipeline (LaMa, `picx://erase`, `Erasure`), editable later in the editor. B (a new rectangle
  erasure kind) was rejected: new storage and drawing, and the editor couldn't edit it.
- Everything that changes how photos look goes through the existing `batchEdit` path (`src/renderer/src/editor/batch.ts`)
  with new kinds, so progress, Stop, "already has edits" and undo recording live in one place. Ratings and flags call
  the existing `setRating(ids, n)` / `setFlag(ids, f)` directly.

## Design

### 1. Ratings and flags

- ⋯ menu / right-click: **Rate** submenu (No stars, 1–5 stars) and **Flag** submenu (Pick, Reject, No flag).
- Keys on the grid when there is a selection and focus isn't in a field or dialog (`reviewKeyAllowed`): `0`–`5` rate,
  `P` pick, `X` reject, `U` clears the flag — the same keys as the viewer.
- Note after: "3 photos rated 4 stars" / "3 photos flagged Pick". Videos are rated and flagged too (the library allows
  it).

### 2. Apply preset

- ⋯ menu: **Apply preset** submenu listing `listPresets()` by name; disabled with "No presets yet" when empty.
- Behaves as Paste edits with the preset's look (`withLook(p, look, name)`): replaces light and colour, keeps crop and
  rotation; asks first when photos already have edits.

### 3. Rotate and flip

- ⋯ menu: **Rotate left**, **Rotate right**, **Flip horizontal**, **Flip vertical**. Each changes `rotate90` / flip on
  the photo's existing edits (the viewer's quick rotate does the same through `applyQuickEdit`); no "already has
  edits" question, since nothing is replaced.

### 4. Auto-enhance…

A dialog for the selection's photos, with tick boxes (first one ticked by default, the others not):

| Fix | Edit value | Applied to |
|---|---|---|
| Light and colour | `autoLookOf` (today's Auto-fix) | every photo |
| Fix shake | `deblur: 60` | every photo |
| Restore faces | `restore: 70` | photos where `findFaces(id)` finds a face |
| Clear haze | `haze: -40` | every photo |
| Colourise | `colorize: 100` | black-and-white photos only |

- Only the ticked fields change; other edits stay (unlike Paste, nothing is reset).
- **Black and white** = mean saturation of a 200 px copy below 0.06 (HSV, 0–1); computed in the renderer.
- **Models**: before starting, each ticked AI fix's model must be ready (the editor's `ModelGate` knows which model each
  needs). Missing ones are listed with Download buttons; Start stays disabled until they're ready or unticked.
- **Report** at the end, one line per skip reason: "12 photos changed. Colourise skipped on 9 colour photos. Restore
  faces skipped on 4 photos without faces." A photo whose AI result fails (engine error) is counted as failed and the
  batch goes on.
- The AI results are made when each photo is saved (existing `prepareAi` path), so the run is slow; progress and Stop as
  in batch edits.

### 5. Remove text and logos…

Opens a full-window review for the selection's photos (videos left out; at most 100 photos, otherwise: "Choose up to
100 photos at a time.").

**Finding areas**, two ways (tabs at the top; both can be used in one session):

- **Find text**: for each photo, the text lines' boxes (see Text boxes below), each grown by 25% of its height on every
  side. An **Only near the edges** switch (default off) keeps boxes that lie within 20% of the photo's width/height of
  an edge.
- **Same spot**: the user draws one box on the photo shown large. It is kept relative to its nearest corner (offset and
  size as shares of the photo's width and height), so it lands in the same corner of every photo whatever its size or
  shape. One box at a time; drawing again replaces it.

**Review**: a grid of the photos, each with its areas outlined. Clicking a photo shows it large; clicking an area toggles
it (ticked = will be erased). A photo can be unticked as a whole. Photos with no areas say "Nothing found". The header
says "N areas on M photos will be erased". **Erase** applies; **Cancel** changes nothing.

**Applying**: for each photo with ticked areas, one new `Erasure` appended to its edits (existing erasures kept), its
strokes covering each area:

- strokes are horizontal lines across the box, `r` = box height × 0.6 ÷ the photo's long side (stroke units are shares
  of the long side, see `brushMask`), one stroke per `1.2 × r` of height, `amount: 1`.
- Areas are in the same space as erase strokes (the upright photo before crop). The text reader's boxes must be
  converted into that space if it reads the file in another orientation.
- Saved through `batchEdit` (progress, Stop, undo recorded); the erase patch is made by the engine on save as today.

**Text boxes**: `photo_text` gains a `boxes` column: JSON `[{ x, y, w, h }]` in 0–1 of the upright photo, from the text
reader's line boxes (`read_text` already returns them). The background reader fills it from now on. Photos the reader
hasn't read yet, or read before this change (`boxes` null), are read when the review opens, through a new
`readTextBoxes(id)` that runs the reader at once and stores the result. Needs the text model; without it the Find text
tab shows the Download button and Same spot still works.

### 6. Undo last bulk change

- New table `bulk_undo (run INTEGER, media_id INTEGER, params TEXT NULL, version_after INTEGER, label TEXT,
  made_at INTEGER)`; one run kept (a new run replaces the old one).
- `batchEdit` starts a run with a label ("Paste edits", "Apply preset Crisp", "Rotate right", "Auto-enhance",
  "Remove text and logos", "Auto-fix", "Remove edits") and records each photo's previous params (null = no edits) and
  the version it saved.
- ⋯ menu: **Undo Paste edits (12 photos)**, enabled when a run exists. Undo restores each photo whose current edit
  version still equals `version_after` (re-renders its preview via the same path as saves; null → revert); others are
  skipped. Note: "12 photos put back" / "10 photos put back; 2 edited since were left as they are." The run is then
  cleared.
- Kept across restarts. Removing a photo from the library drops its rows (ON DELETE CASCADE).

## Constraints

- Originals are never written; all changes are edits (`saveEdits`) and their previews.
- Reuse `batchEdit`, `editable`, `applyQuickEdit`, `withLook`, `prepareAi`, `ModelGate`, `findFaces`, `listPresets`,
  `setRating`, `setFlag`.
- The schema change is one new table and one new column, as a new migration in `src/main/db/schema.ts`.
- New main-process code must not delete files (`tests/main/trash.test.ts`).

## Tests (what proves it)

- Unit: undo store (record, replace, skip edited-since, cascade); box → strokes maths (coverage of a box, corner
  anchoring of a Same spot box on photos of other sizes); black-and-white test on grey and colour bitmaps (where the
  canvas is available, else on raw pixel arrays); text boxes stored and converted to upright.
- e2e: rate/flag a selection by menu and keys; apply preset to 2 photos + video; rotate right twice; Auto-enhance with
  colourise on one grey and one colour photo (skip reported), with a missing model gate; Remove text on a photo with
  rendered text (found, untick one, erase, edit has an Erasure) and Same spot on two sizes; undo after paste, and undo
  skipping a photo edited since.

## Left to the builder

- Layout and styling of the Auto-enhance dialog and the review window.
- Exact stroke spacing if coverage tests show gaps.
- Whether the review grid loads previews lazily.
