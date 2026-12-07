# picx — Viewer controls, folder strip, and "keep best, delete others"

Short design (approved in conversation, 2026-12-07).

## Intent

The user cleans up duplicate photos and wants fewer steps: one action that keeps the best photo of a similar group and
moves the rest to the trash, per group or for every group at once. When viewing one photo they want the common viewer
controls (rotate, zoom, …) and a strip of every photo in that photo's folder to jump around quickly; the strip can be
collapsed or docked left, top, bottom or right.

## Decisions (as approved)

**Keep best, delete others**
- Per group: button "Keep best, delete others" in the group review bar. Moves every member except the best to the OS
  trash. "Best" = the user's pick, else picx's suggestion (the group's effective best). Members the user marked
  **Keep** (or **Best**) are never moved. Uses the existing trash confirmation (lists linked Live Photo/RAW files).
  Afterwards the next group opens.
- All groups: a "⋯" menu at the top of the Similar view with "Keep best in every group, delete the others". The
  confirmation states totals: "Move N photos from M groups to the trash? The best photo and any you marked Keep stay."
  Includes groups never opened (relies on suggestions).
- Only the OS trash, never permanent deletion; every move lands in the Trash log (existing behaviour).

**Viewer controls** (photos; videos keep their own player)
- Zoom in `+`, zoom out `−`, fit `0`, actual size (100 %) `1`, zoom readout in % of the original's pixels.
- Rotate left `[` / right `]`, flip horizontal: saved as non-destructive edits (thumbnails, editor, export follow;
  original untouched; Revert in the editor undoes). An existing crop/straighten is carried through the turn/flip, not
  dropped.
- Full screen `F`, slideshow (3 s per photo, Esc or any navigation stops), move to trash `Delete` (with confirmation).
- Number keys stay ratings (0–5) as today; therefore fit/100 % shortcuts move to `Z` (toggle fit ↔ 100 %), and `+`/`−`
  zoom. *(Builder's call: `0`/`1` already mean rating 0/1 in the viewer; rating keys win.)*

**Folder strip**
- Shows every photo and video in the same directory as the photo being viewed (not subfolders), oldest first, as
  thumbnails; current one highlighted and kept in view; click to jump. ←/→ and the slideshow follow the strip.
- Dock left/right (one column) or top/bottom (one row) from a small menu on the strip; collapse to a thin bar (`S`).
  Position and collapsed state are remembered (renderer-local preference).
- Virtualised: only visible thumbnails are rendered, so folders with thousands of items stay fast.

## Non-goals
- No permanent delete; no deletion outside the OS trash.
- No view-only rotation; no Google Photos integration (separate discussion).

## Left to the builder
Exact styling, icons, thumbnail size in the strip (~88 px), slideshow transition (none).
