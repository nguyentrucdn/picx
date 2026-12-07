# Viewer controls, folder strip, keep-best cleanup — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One-step "keep best, delete others" (per group and for all groups), common viewer controls (zoom, rotate, flip, full screen, slideshow, delete), and a dockable, collapsible folder strip in the viewer.

**Architecture:** The cleanup plan is computed in main (`keepBestPlan`) with the same "effective best" rule as `getGroup`, and goes through the existing trash path; the trash dialog gets its linked-file summary from one IPC call instead of one per item. Rotate/flip are pure transforms of `EditParams` (shared), saved through the existing `saveEdits` path with a renderer-rendered preview. The viewer owns its own `MediaPages` over a new `MediaQuery.dirOf` filter (same directory as a media id) and finds its starting position with `mediaPosition`.

**Tech Stack:** existing Electron/React/node:sqlite stack; no new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-07-viewer-and-cleanup-design.md`

## Global Constraints

- Files only ever go to the OS trash through `trashMedia`; nothing is deleted permanently.
- Never move a member that is the group's effective best or has decision `keep`/`best`.
- Copy (exact): "Keep best, delete others"; "Keep best in every group, delete the others"; confirm title "Move N photo(s) from M group(s) to the trash?" with body "The best photo and any you marked Keep stay."
- Viewer shortcuts: `+`/`=` zoom in, `-` zoom out, `Z` fit ↔ 100 %, `[`/`]` rotate left/right, `F` full screen, `S` collapse strip, `Delete`/`Backspace` trash; existing keys unchanged.
- Strip preference key `picx.strip` in localStorage: `{ dock: 'left'|'right'|'top'|'bottom', collapsed: boolean }`, default `{ dock: 'bottom', collapsed: false }`.

## Review Focus

1. **Bulk delete with user decisions**: a member marked Keep, a user-picked Best that differs from the engine pick, a group where every member is rejected — the kept photo must be the effective best and Keep members stay. Task 2.
2. **Rotate/flip with an existing crop and straighten**: the same image content must stay inside the crop after a turn or flip (no jump, no lost crop). Task 1 (matrix property test).
3. **Folder strip on Windows paths and similarly named folders**: `/a/b` must not match `/a/bc/x.jpg` nor `/a/b/sub/x.jpg`. Task 3.
4. **Viewer after trashing the last photo of a folder / the current one**: must show the next item or close, never a blank viewer with a stale strip. Task 5.
5. **Trash confirmation for thousands of items**: one summary call, confirm stays disabled until it loads. Task 2.

---

### Task 1: Turn and mirror edits (shared)
**Files:** `src/shared/edits.ts`; **Test:** `tests/shared/edits.test.ts`
**Produces:** `turnEdits(p: EditParams, dir: 1 | -1): EditParams` (1 = clockwise as seen), `mirrorEdits(p: EditParams): EditParams` (horizontal, as seen).
- [ ] Property tests over source sizes, rotate90 0–3, flipH/flipV, straighten ±7, crop set/null: for output uv (u,v), `M_turned(u,v) == M_old(v, 1−u)` (clockwise), `M_turnedCCW(u,v) == M_old(1−v, u)`, `M_mirrored(u,v) == M_old(1−u, v)` (M = `geometryMatrix`); four clockwise turns and two mirrors return the original params. FAIL → implement → PASS → commit.

### Task 2: Keep-best plan and trash summary (main + IPC)
**Files:** `src/main/library/groups.ts`, `src/main/trash.ts`, `src/main/ipc.ts`, `src/shared/api.ts`; **Test:** `tests/library/groups.test.ts`, `tests/main/trash.test.ts`
**Produces:** `keepBestPlan(db, groupId?: number): { groups: number; ids: number[] }`; `trashSummary(db, ids): { live: number; raw: number; other: number }`; IPC `keepBestPlan(groupId?)`, `trashSummary(ids)`.
- [ ] Tests: plan excludes effective best (group_best, else top rank), Keep/Best decisions, missing media; counts only groups contributing ≥1 id; single group scope; groups of size 1 ignored; summary counts companions by role across >500 ids (chunking). FAIL → implement → PASS → commit.

### Task 3: Same-folder query and position (main)
**Files:** `src/shared/types.ts` (`MediaQuery.dirOf?: number`), `src/main/library/media.ts`, `src/main/ipc.ts`, `src/shared/api.ts`; **Test:** `tests/library/media.test.ts`
**Produces:** `dirOf` filter = media whose parent directory equals that media's parent directory (status ok); `mediaPosition(db, q, id): number` (index in `listMedia` order, −1 if absent); IPC `mediaPosition(q, id)`.
- [ ] Tests: siblings only (not subfolders, not `/a/bc`), Windows-style `C:\a\b\x.jpg` paths, sort taken_asc order, position matches listMedia index, unknown id → −1. FAIL → implement → PASS → commit.

### Task 4: Keep-best UI
**Files:** `GroupReview.tsx`, `SimilarView.tsx`, `TrashDialog.tsx` (title/body props, uses `trashSummary`); **Test:** `e2e/similar.spec.ts`
- [ ] e2e: in a group with a Keep-marked member, "Keep best, delete others" → confirm → only best + Keep remain; "⋯" → "Keep best in every group, delete the others" shows totals and moves the rest; Trash log lists them. FAIL → implement → PASS → commit.

### Task 5: Viewer controls and quick rotate/flip
**Files:** `Viewer.tsx`, `src/renderer/src/editor/quickEdit.ts` (`applyQuickEdit(item, fn): Promise<number>` — getEdits → fn → render 2048 preview from `?edited=0` → saveEdits → `lastEdit`), `src/renderer/src/lib/zoom.ts` (pure zoom math: `actualScale`, `zoomPercent`, `clampZoom`), CSS; **Test:** `tests/renderer/zoom.test.ts`, `e2e/viewer.spec.ts`
- [ ] Unit: zoom math. e2e: `]` rotates a 600×400 photo → thumbnail becomes portrait; flip saves; `Z` toggles 100 % (readout "100%"); `+`/`-` change readout; Delete → confirm → next photo shown, last photo trashed → viewer closes; slideshow advances. FAIL → implement → PASS → commit.

### Task 6: Folder strip
**Files:** `src/renderer/src/components/FolderStrip.tsx`, `src/renderer/src/lib/stripPrefs.ts`, `src/renderer/src/lib/virtualRange.ts`, `Viewer.tsx`, `LibraryView.tsx`, CSS; **Test:** `tests/renderer/virtualRange.test.ts`, `tests/renderer/stripPrefs.test.ts`, `e2e/viewer.spec.ts`
- [ ] Unit: visible range math with overscan; prefs parse (malformed → default). e2e: strip lists folder siblings (not other folders), click jumps, →/← follow the folder, dock to left/top/right changes layout and persists across reopen, `S` collapses. FAIL → implement → PASS → commit.

### Task 7: Final checks
- [ ] `npm test`, `npm run engine:test`, `npm run build`, `npx playwright test`, `npm run dist`; packaged smoke check.
