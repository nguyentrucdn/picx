# Everyday photo tools, Areas, stickers and face accessories (project 2 of 3)

## Why

The user wants the photo editor to do what people expect from phone and desktop editors, without photos leaving the
computer: finer colour control, film looks, borders, drawing, stickers, and fun accessories (glasses, hats…) placed on
faces automatically. Project 3 (AI tools) builds on this project's **Areas**, so the Areas framework is built here.

## Goals

- **Adjust tab:** a **Curves** section (an RGB curve and red, green, blue curves, points dragged on a graph) and a
  **Colour by hue** section (8 hues: red, orange, yellow, green, aqua, blue, purple, magenta; each with hue, saturation
  and brightness sliders). An **Effects** section: **Grain** (amount, size) and **Border** (width 0–20 % of the long
  side, colour white/black/any, added around the photo, so the photo itself is not covered).
- **Film looks:** new presets beside the existing ones (e.g. Warm film, Cool film, Faded, B&W film, High contrast B&W),
  made from curves, colour by hue and grain, so they are ordinary looks: copied, pasted and saved like any other.
- **Areas tab (new, between Styles and Crop):** a list of areas, each with its own sliders: exposure, contrast,
  highlights, shadows, temperature, tint, saturation, clarity. Project 2's area kinds:
  - **Gradient** (a straight fade, dragged on the photo: where it starts and ends),
  - **Radial** (an ellipse, inside or outside, with a feather),
  - **Brush** (paint the area; also used to add to or take away from any other area).
  Areas can be renamed, hidden, inverted and deleted; the selected area's outline/overlay shows while its tab is open.
  Up to 8 areas per photo. The existing lighten/darken brush stays as it is.
- **Markup tab gains:** **Draw** (freehand pen: colour and size), **Stickers** (emoji, searchable by name) and
  **Face fun** (accessories, below). Stickers and accessories are objects on top of the photo that can be moved,
  resized, turned and removed.
- **Face fun:** tap an accessory and picx puts one on every face, sized and tilted to fit; tapping it again removes
  them. Starter set, drawn for picx as original vector art: round glasses, sunglasses, heart glasses, star glasses,
  party hat, top hat, crown, cowboy hat, beanie, cat ears, bunny ears, dog ears, moustache, beard, blush, bow tie,
  halo, devil horns, tears of joy, sparkles.
- **Export:** an exact size (width × height; the other side follows the photo's shape) besides the existing sizes.
- Everything is an edit: non-destructive, undoable, copied/pasted where it is part of the look (curves, colour by hue,
  grain), drawn wherever edits are drawn (viewer, export, copy, phone, clips).

## Non-goals

- Video (all of it: transitions, GIF, speed per part…), AI areas (project 3), realistic generated accessories,
  stickers users import from their own files, text styling beyond today's text mark.

## Anti-goals

- An accessory that lands somewhere absurd with no way to fix it (it must always be movable).
- Export or thumbnails that differ from the editor's preview.
- Emoji that render as empty boxes: only emoji the platform's font can draw are offered.

## Constraints

- Same pipeline as project 1: `EditParams` (normalised, versioned by shape), `EditRenderer` (WebGL2) for preview and
  full resolution, marks drawn by canvas 2D (`withMarks`) for preview and export.
- Faces: the engine already bundles YuNet (faces with eyes, nose, mouth corners) and MediaPipe face mesh; no download.
- picx is non-commercial; accessory art is original (no copying other apps' filters).

## Approaches considered (for Areas; the user chose A)

- **A. Areas, each with its own sliders (chosen).** One framework for gradient, radial, brush now and AI areas later.
- B. One-off tools per task (darken sky, recolour shirt): simpler, but every idea is a new tool and they don't combine.

Rendering areas (my call): **one extra pass per area** after the main pass. Each pass reads the picture so far, works
out the area's mask at each pixel (gradient and radial computed in the shader; brush and, later, AI masks from a
texture, in source coordinates through the same geometry matrix), applies the area's adjustments and mixes by the mask.
Rejected: all areas inside the main shader (a fixed small limit and a very large shader).

Stickers and accessories (my call): drawn like marks, by canvas 2D after the WebGL passes, from SVG (accessories) and
the system emoji font (stickers). Rejected: drawing them in WebGL (text and SVG are far simpler in canvas 2D).

## Design

### Stored edits

`EditParams` gains (all optional in stored JSON, normalised with defaults):

- `curves: { rgb: Point[]; r: Point[]; g: Point[]; b: Point[] }` (points 0–1, at most 16 per curve, end points
  included; identity = `[[0,0],[1,1]]`),
- `hsl: Record<Hue, { h: number; s: number; l: number }>` (−100…100),
- `grain: { amount: 0–100; size: 0–100 }`, `border: { width: 0–20 (percent); color: '#rrggbb' }`,
- `areas: Area[]` (max 8): `{ id, name, kind: 'gradient' | 'radial' | 'brush', hidden, invert, geometry, strokes:
  { add: Stroke[]; remove: Stroke[] }, adjust: Partial<Record<AreaAdjustment, number>> }`; gradient geometry: two
  points; radial: centre, radii, angle, feather, inside/outside; coordinates in source space like spots and strokes,
  so crop and rotate keep areas in place (as `turnEdits` / `mirrorEdits` do for retouching),
- `marks` gains type `'draw'` (polyline: `pts`, `size`, `color`),
- `stickers: Sticker[]` (max 100): `{ kind: 'emoji' | 'art', id: string, x, y, size, angle, flip }` in source space.

The look (copy/paste, presets, batch, Auto's reach) gains curves, hsl and grain; never areas, border, marks or stickers.
`isIdentity` treats all of these as edits.

### Rendering

- Main shader: curves as a 256×1 RGBA lookup texture (master applied, then per channel), after contrast; colour by hue
  with smooth weights between neighbouring hues, after vibrance/saturation; grain after vignette, seeded per photo
  pixel so preview and export match (grain size in "detail pixels", like the other detail effects).
- Area passes as above, ping-ponging two textures at the output size; brush strokes rasterised to a mask texture per
  area (as the existing brush mask).
- Border: the output canvas grows by the border on each side; `outputSize` includes it; the photo is drawn inset.
- Marks, drawings, stickers and accessories: canvas 2D after WebGL, mapped from source to output like today's marks.

### Faces for accessories

New engine method `faces {photo}` → `[{ box, points: [[x,y]×5] }]` (YuNet, already loaded for people), in the photo's
0–1 coordinates. Main exposes it as `findFaces(target)` (library photo or clip). Each accessory has an anchor rule from
the eyes' centre, the eye line's angle and the eye distance d (e.g. glasses: at the eyes, width 2.4 d; hats: centre
1.9 d above the eyes along the face's up direction, width 3.2 d; moustache: between nose and mouth, width 1.4 d). No
faces: a note "No faces found; drag it where you like" and one accessory placed in the middle.

### UI

- Adjust: sections Presets, Light, Colour, Detail (as now), then **Curves** (graph: click to add a point, drag to
  move, double-click to remove; channel buttons RGB/R/G/B), **Colour by hue** (hue swatches, three sliders for the
  chosen hue), **Effects** (Grain amount/size, Border width/colour).
- Areas tab: "+ Gradient", "+ Radial", "+ Brush"; the list (name, eye for hidden, ⋯ for rename/invert/delete); the
  selected area's sliders; on the photo: handles for gradient (start/end lines) and radial (centre, edge, rotate,
  feather), a tinted overlay of the area while dragging; brush add/remove with size.
- Markup: Draw (colour swatches, size), Stickers (search box, recent, grid of emoji), Face fun (grid of accessory
  pictures). On the photo, the selected sticker shows a frame with corner handles (resize), a rotate handle and ✕.
- Export dialog: Size gains "Exact…" with width and height fields (aspect locked).

## Testing

- Unit: normalisation of every new field (bad, missing, too many); `turnEdits`/`mirrorEdits` move areas and stickers;
  curve LUT building; accessory anchor maths on known eye points; `outputSize` with a border.
- Engine: `faces` on a fixture with a face (the people tests' fixtures) and without.
- e2e (pipeline page): each curve channel, each hue, grain on/off and preview = export, border size, a gradient area
  darkening only one side, radial inside/outside, area hidden/inverted.
- e2e (editor): add/drag/delete areas with undo; draw; add an emoji sticker, move, resize, rotate, delete; Face fun on
  a portrait puts glasses at the eyes; exact export size.

## Left to the builder

- Exact film-look values; accessory artwork (SVG, original, simple flat style); hue weights; emoji list and names
  (from Unicode CLDR short names, shipped as a small JSON).

## Project 3 (next): AI areas and tools

Its own design: AI area kinds (subject, background, sky and scene parts, clothing pieces, hair) from catalog models
with `use: 'mask'`, recolour in areas, background blur/remove, erase (LaMa), colourise (DDColor), enlarge on export
(Real-ESRGAN).
