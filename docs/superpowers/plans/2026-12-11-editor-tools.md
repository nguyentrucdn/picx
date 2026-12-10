# Editor Tools (Project 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Curves, colour by hue, grain, border, film looks, an Areas tab (gradient, radial, brush), freehand drawing, emoji stickers, face accessories placed on faces, and an exact export size.

**Architecture:** New `EditParams` fields (normalised in `src/shared/edits.ts`); curves/hue/grain in the main shader; one extra WebGL pass per area; border by growing the output; drawings, stickers and accessories drawn by canvas 2D after WebGL (with marks); faces from the engine's bundled YuNet via a new `faces` RPC.

**Tech Stack:** Electron 45, React, TypeScript, WebGL2, Python engine (numpy, onnxruntime), vitest, pytest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-11-editor-tools-design.md`

## Global Constraints

- Branch `editor-tools` (stacked on `photo-styles`); never push without the user's go-ahead.
- Every new field is optional in stored JSON and normalised with defaults; old edits load unchanged.
- The look (copy/paste edits, presets, batch, `lookOf`/`withLook`) gains curves, hsl, grain — never areas, border, marks, stickers.
- Preview and export use the same code; anything drawn must match between them.
- Accessory art is original SVG made for picx.
- Faces use the bundled YuNet only; no download.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- Old saved edits (no new fields) open, render and export exactly as before. → Task 1 test `an edit from before loads as it was`.
- Rotating, flipping or cropping a photo with areas and stickers keeps them on the same things. → Task 1 tests `turn and mirror move areas and stickers`.
- A photo with no faces, or 6+ faces, in Face fun: no crash; a note and a movable accessory, or one per face up to 8. → Task 9 tests.
- A border on a cropped, rotated photo: export size = cropped size + 2 × border. → Task 3 test.
- Emoji the system font can't draw are not offered. → Task 8 test `only drawable emoji are listed`.

---

### Task 1: New edit fields

**Files:** Modify `src/shared/edits.ts`; Test `tests/shared/edits.test.ts`, `tests/shared/retouch.test.ts`

**Interfaces — Produces:**
- `type Point = [number, number]`; `interface Curves { rgb: Point[]; r: Point[]; g: Point[]; b: Point[] }`; `IDENTITY_CURVE: Point[] = [[0, 0], [1, 1]]`
- `HUES = ['red','orange','yellow','green','aqua','blue','purple','magenta'] as const`; `type Hue`; `hsl: Record<Hue, { h: number; s: number; l: number }>` (−100…100)
- `grain: { amount: number; size: number }` (0–100; size default 25), `border: { width: number; color: string }` (width 0–20)
- `AREA_ADJUST = ['exposure','contrast','highlights','shadows','temperature','tint','saturation','clarity'] as const`
- `interface Area { id: string; name: string; kind: 'gradient' | 'radial' | 'brush'; hidden: boolean; invert: boolean; gradient?: { x1; y1; x2; y2 }; radial?: { cx; cy; rx; ry; angle; feather }; strokes: { add: Stroke[]; remove: Stroke[] }; adjust: Partial<Record<AreaAdjust, number>> }` (coordinates 0–1 of the source; max 8 areas)
- `Mark.type` gains `'draw'` with `pts: Point[]` and `size` (fraction of the long side)
- `interface Sticker { kind: 'emoji' | 'art'; id: string; x: number; y: number; size: number; angle: number; flip: boolean }` (x, y: centre in source 0–1; size: width as a fraction of the long side; max 100)
- `DEFAULT_EDITS` gains `curves` (identity), `hsl` (zeros), `grain: { amount: 0, size: 25 }`, `border: { width: 0, color: '#ffffff' }`, `areas: []`, `stickers: []`
- `curveLut(points: Point[]): Uint8Array` (256 values; monotone cubic through the points, clamped)
- `outputSize` adds `2 × round(border.width/100 × long side of the cropped output)` to each side's length

- [ ] **Step 1: Write failing tests:** `an edit from before loads as it was` (a stored JSON from main's shape normalises to the old values plus defaults; `isIdentity` true for `{}`); `normalizes curves, hsl, grain, border, areas, stickers` (bad types dropped, values clamped, >8 areas cut, points sorted by x and end points kept); `curveLut identity and a lifted midpoint`; `the look carries curves, hsl and grain only`; `turn and mirror move areas and stickers` (a gradient at the left edge ends at the top after `turnEdits(+1)`, same transform as spots; a sticker's angle turns with the photo and `flip` toggles on mirror); `outputSize with a border` (1000×500 crop, border 10 → 1200×700).
- [ ] **Step 2: Run `npx vitest run tests/shared` — fail.**
- [ ] **Step 3: Implement.** Use the same point transforms `turnEdits`/`mirrorEdits` apply to spots for every source-space point (area geometry, area strokes, draw marks, stickers).
- [ ] **Step 4: Tests and `npm run typecheck` pass.**
- [ ] **Step 5: Commit** `feat: edit fields for curves, colour by hue, grain, border, areas, drawings and stickers`

### Task 2: Curves, colour by hue and grain in the shader

**Files:** Modify `src/renderer/src/editor/shaders.ts`, `renderer.ts`; Test `e2e/editor-pipeline.spec.ts` (add)

**Interfaces — Consumes:** `curveLut`, `HUES`. **Produces:** uniforms `u_curves` (sampler, 256×1 RGBA: r,g,b per-channel LUTs after the master), `u_hsl[24]` (h,s,l per hue, −1…1), `u_grain` (amount 0–1, size), seeded by source UV.

- [ ] **Step 1: Failing tests (pipeline page):** `the RGB curve lifts the midtones`; `the red curve only changes red`; `orange hue shift moves orange toward yellow and leaves blue`; `blue saturation −100 greys blues only`; `grain adds noise whose mean stays put and is the same in two renders`.
- [ ] **Step 2: Fail.**
- [ ] **Step 3: Implement.** Curves after whites/blacks; hsl after saturation with weights `max(0, 1 − |Δhue| / 45°)` between neighbouring hue centres (0, 30, 60, 120, 180, 225, 270, 315°); grain last before vignette, hash of the source pixel position scaled by grain size in detail pixels.
- [ ] **Step 4: Pass; `e2e/editor-styles.spec.ts` still passes.**
- [ ] **Step 5: Commit** `feat: curves, colour by hue and grain`

### Task 3: Border and exact export size

**Files:** Modify `src/renderer/src/editor/renderer.ts` (inset viewport + clear to the border colour), `marks.ts` (marks/stickers mapped inside the inset), `ExportDialog.tsx`, `exportImage.ts` (maxSide → `{ maxSide } | { width; height }`); Test `e2e/editor-pipeline.spec.ts`, `e2e/editor-export.spec.ts`

- [ ] **Step 1: Failing tests:** `a border surrounds the photo in its colour` (corner pixel = border colour, centre = photo); `export of a cropped, turned photo with a border has the bordered size`; `exact export size keeps the shape` (Exact… 800 wide → height from the photo's shape).
- [ ] **Step 2: Fail. Step 3: Implement. Step 4: Pass (and editor-export specs). Step 5: Commit** `feat: border around the photo, and exact export size`

### Task 4: Area passes

**Files:** Create `src/renderer/src/editor/areaShader.ts`; Modify `renderer.ts`; Test `e2e/editor-pipeline.spec.ts`

**Interfaces — Produces:** `EditRenderer` renders main pass into texture A, then for each visible area a pass A→B (swap), last to the canvas; area mask = shape (gradient: smoothstep along the start→end line; radial: ellipse distance with feather) × (1 − remove strokes) ∪ add strokes, inverted if `invert`; adjustments as in the main shader's maths for those keys.

- [ ] **Step 1: Failing tests:** `a gradient area darkens one side only`; `a radial area brightens inside, and outside when inverted`; `a hidden area changes nothing`; `brush add and remove shape an area`; `areas follow a quarter turn`.
- [ ] **Step 2–4:** fail → implement → pass (all pipeline specs).
- [ ] **Step 5: Commit** `feat: areas: gradient, radial and brush, each with its own adjustments`

### Task 5: Adjust tab: Curves, Colour by hue, Effects, film looks

**Files:** Create `src/renderer/src/editor/CurvesEditor.tsx`, `HueMixer.tsx`; Modify `Editor.tsx`, `src/shared/edits.ts` (PRESETS gain film looks: `filmWarm`, `filmCool`, `faded`, `bwFilm`, `bwContrast` with labels Warm film, Cool film, Faded, B&W film, B&W contrast), CSS; Test `e2e/editor.spec.ts` (add)

- [ ] **Step 1: Failing tests:** `dragging a curve point changes the preview and undo restores it`; `double-click removes a point`; `a hue slider changes only that hue`; `grain and border sliders are saved`; `B&W film preset makes the photo grey and adds grain`.
- [ ] **Step 2–4.** Sections closed by default (new ones), via `Section`.
- [ ] **Step 5: Commit** `feat: curves, colour by hue, effects and film looks in the Adjust tab`

### Task 6: Areas tab

**Files:** Create `src/renderer/src/editor/AreasPanel.tsx`, `AreaOverlay.tsx`; Modify `editorTab.ts` (tab `areas` after `styles`), `Editor.tsx`; Test `e2e/editor-areas.spec.ts`

UI per spec: + Gradient / + Radial / + Brush; list with name (double-click to rename), eye (hide), ⋯ menu (Invert, Delete); sliders for the selected area (labels as in Light/Colour/Detail); overlay handles (gradient: two lines draggable; radial: centre, edge handles, rotation knob, feather ring); brush add/remove with size slider; a red tint of the area while dragging.

- [ ] **Step 1: Failing tests:** `add a gradient, darken it, the photo darkens on one side`; `rename, hide and delete an area, with undo`; `drag a radial area's centre`; `brush adds to an area`.
- [ ] **Step 2–4. Step 5: Commit** `feat: Areas tab`

### Task 7: Drawing and stickers on the photo

**Files:** Modify `marks.ts` (draw polylines; stickers: emoji via `ctx.fillText` with the system emoji font at `size × unit`, art via cached `Image` of the SVG, rotated/flipped; drawn after marks), `tools.tsx` (tool `draw`; `StickerOverlay` with move/resize/rotate/delete handles), `Editor.tsx`; Create `src/renderer/src/editor/accessories/` (index.ts: `ACCESSORIES: { id; name; svg: string; anchor: AnchorRule }[]` — art added in Task 9; one placeholder `glasses-round` here for tests); Test `e2e/editor-markup.spec.ts`

- [ ] **Step 1: Failing tests:** `draw a line; it is saved and exported`; `a sticker can be moved, resized, turned and removed, with undo`; `stickers and drawings show in the exported file`.
- [ ] **Step 2–4. Step 5: Commit** `feat: freehand drawing, and stickers you can move, resize and turn`

### Task 8: Emoji stickers picker

**Files:** Create `src/renderer/src/editor/emoji.json` (≈ 1 400 entries: `{ e: '😀', n: 'grinning face', g: 'Smileys' }` from Unicode CLDR short names, fully-qualified, no skin-tone or ZWJ variants), `StickerPicker.tsx`, `emojiSupport.ts` (`drawable(e): boolean` by measuring a test canvas: not blank and not the "tofu" box width/pixels); Modify `tools.tsx`; Test `tests/renderer/emoji.test.ts`, `e2e/editor-markup.spec.ts`

- [ ] **Step 1: Failing tests:** `emoji data is well formed and unique`; e2e `only drawable emoji are listed` (a private-use character injected as an entry is filtered out); `search "cat" finds 🐱`; `recent stickers come first`.
- [ ] **Step 2–4. Step 5: Commit** `feat: emoji stickers`

### Task 9: Face fun

**Files:** Modify `engine/src/picx_engine/server.py` (`faces {photo}` on the styling thread → `{ faces: [{ box: [x,y,w,h], points: [[x,y]×5] }] }`, 0–1, biggest first, at most 8), create `engine/tests/test_faces_rpc.py`; Create `src/main/faces.ts` (`findFaces(target)` via the same source resolution as styled pictures), API `findFaces(target: string): Promise<FaceSpot[]>`; Create the 20 accessories' SVG art and anchor rules in `src/renderer/src/editor/accessories/`, `placeAccessory(face, rule, srcW, srcH): Sticker`; Modify `tools.tsx` (Face fun grid: tap adds one per face; tap again removes those); Test `tests/renderer/accessories.test.ts`, `e2e/editor-markup.spec.ts`

Anchor rule: `{ at: 'eyes' | 'nose-mouth' | 'head' | 'cheeks' | 'chin', width: number (× eye distance), up: number (× eye distance along the face's up direction) }`; eye line angle gives the sticker's angle; cheeks places two (left and right).

- [ ] **Step 1: Failing tests:** engine `faces finds the face in the people fixture and none in a landscape`; unit `glasses sit on the eyes and turn with them`, `a hat sits above the eyes along a tilted face`, `cheeks give two`; e2e (fixture portrait) `round glasses land between the eyes`, `no faces: a note and one in the middle`, `tapping again removes them`.
- [ ] **Step 2–4. Step 5: Commit** `feat: face fun: accessories placed on every face`

### Task 10: Whole-branch check and test build

- [ ] `npm run typecheck`, `npx vitest run`, `cd engine && uv run pytest -q`, `npx playwright test`: all pass; app lint errors not above `photo-styles`'s count except noted ones.
- [ ] Engine rebuild and package `dist-next/v26`.
- [ ] Self-review against the spec (no agents unless the user asks); report rulings and deferred minors.
