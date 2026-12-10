# AI photo tools: AI areas, recolour, background, erase, colourise, enlarge (project 3 of 3)

## Why

With Areas (project 2), editing part of a photo is a matter of finding that part. This project finds parts with AI
(subject, sky, clothes, hair…) and adds the AI tools the user asked for: recolour clothes and hair, blur or remove the
background, erase an object, colour old photos, enlarge photos. All offline; every model comes through Settings › AI
models (project 1's catalog), downloaded only when wanted.

## Goals

- **AI areas** in the Areas tab: "+ Subject", "+ Background", "+ Sky", "+ Scene part…" (people, trees and plants,
  water, buildings, mountains, ground, road), "+ Clothing…" (top, trousers, skirt, dress, hat, scarf, bag, shoes,
  belt), "+ Hair", "+ Skin". The area is found when added (seconds), shown as an overlay, and refined with the brush
  (add/remove) like any area. Missing model: the button says which download it needs and offers it.
- **Recolour** in any area: a colour picker ("make it this colour") with strength, keeping folds and shading (the
  area's luminance is kept, hue and saturation move toward the chosen colour), plus the area sliders.
- **Background:** in a Background or Subject area: **Blur** (lens-like, amount) and **Replace** (a colour, or
  transparent: transparent when exported as PNG; elsewhere shown on white).
- **Erase:** in Retouch, brush over something; it is filled in from its surroundings. Several erasures per photo,
  each undoable.
- **Colourise:** in Adjust › Effects, "Colour this black-and-white photo" with strength.
- **Enlarge:** in Export, "Enlarge 2× / 4×" (sharp, not just resized), for the exported file only.

## Non-goals

- Outfit replacement / virtual try-on, generative fill beyond erasing, AI that adds objects, video.
- Running any of this on a GPU (CPU onnxruntime only, as today).

## Anti-goals

- An AI area that silently changes when the model changes (masks are stored per photo once made, see below).
- Exports that need a model the user deleted without saying so (fall back as project 1 does: drawn without it, the
  editor says the model is missing).
- Freezing the editor while a model runs (all model work is in the engine, with a spinner on what is being made).

## Constraints

- Engine: numpy, Pillow, onnxruntime only (≤ 1.23 on Intel Macs). Models from `models/catalog.json`.
- Licences: picx is non-commercial; each model's licence shown (several are NVIDIA SegFormer, non-commercial).

## Models (catalog `use` values; exact files checked during the build)

| use | Model | Licence | Size | Gives |
|---|---|---|---|---|
| `mask` (subject) | BiRefNet lite (onnx-community/BiRefNet_lite-ONNX) | MIT | 224 MB (115 MB fp16) | subject / background |
| `mask` (scene) | SegFormer-b2 ADE20K (Xenova) | NVIDIA SegFormer (NC) | 110 MB | sky, people, trees, water, buildings, mountains, ground, road… |
| `mask` (clothing) | SegFormer-b2 clothes (mattmdjaga) | NVIDIA SegFormer (NC) | 110 MB | hat, hair, top, skirt, trousers, dress, belt, shoes, face, arms, legs, bag, scarf |
| `erase` | LaMa (Carve/LaMa-ONNX) | Apache-2.0 | 208 MB | inpainting, 512×512 |
| `colorize` | DDColor tiny (edgetools/ddcolor) | Apache-2.0 | 135 MB | colour for grey photos |
| `upscale` | Real-ESRGAN x4plus / general-x4v3 | BSD-3 | 5–65 MB | 4× enlargement |

## Approaches considered

- Where AI masks are made: **engine, cached as PNG masks per photo and model (chosen)**, like styled pictures;
  rejected: in the renderer (second ONNX runtime).
- How an AI area is stored: **the edit names the model and the parts; the mask is made once and kept in
  `<userData>/masks/<media>-<model>-<parts>.png` keyed also by the photo's size/time (chosen)**; regenerated only if
  missing or the photo changed. Rejected: storing mask pixels inside the edit JSON (large).
- Erase: **LaMa on a crop around the brushed region (2× its size, scaled to 512), result pasted back with a soft edge,
  stored as a cached patch keyed by the strokes (chosen)**; the edit keeps the strokes, so it can be redone.
- Colourise: **a pre-pass like an AI style's picture, applied before the style** (chosen), so colourise and a style
  can combine.
- Enlarge: **engine upscales the rendered full-resolution PNG in tiles (512 px tiles, 16 px overlap) at export
  (chosen)**; not part of the edit.

## Design

### Stored edits

- Area kinds gain `'ai'` with `{ model: string, parts: string[] }` (parts named as in the catalog entry's part list).
- Area adjustments gain `color: { hex, strength }` (recolour) and, for subject/background areas, `blur: 0–100` and
  `replace: { color: '#rrggbb' | 'transparent' } | null`.
- `erasures: { id: string; strokes: Stroke[] }[]` (max 50), applied with retouching (before styles).
- `colorize: 0–100` (strength; 0 off).

### Catalog

`use: 'mask'` entries gain `parts: { id, name, classes: number[] }[]` (which output classes make each part) and a
recipe kind for segmentation (`output: 'classes'` — argmax over channels — or `'alpha'` — one channel, 0–1). Older
picx versions refuse these recipes (unknown settings), as project 1 arranged.

### Engine

New methods: `mask {photo, model, recipe, parts, out}` (writes an 8-bit PNG, the photo's size), `erase {photo,
strokes, model, out}` (patch PNG plus its placement), `colorize {photo, model, out}`, `upscale {png, model, scale,
out}` (tiled). All on the styling thread (one at a time), each with tests using tiny generated models.

### Main

A `MaskService` and routes `picx://mask/<target>/<model>/<parts>`, `picx://erase/<target>/<hash>`,
`picx://colorized/<target>`; cached under `<userData>/cache/{masks,erase,colorized}` (trimmed by cache upkeep like
styled pictures, except masks a saved edit uses).

### Renderer

- AI area masks are textures in the area pass (as brush masks), combined with the area's brush add/remove strokes.
- Recolour in the area pass (keep luminance, move hue/saturation toward the colour by strength).
- Background blur: a separable blur pass of the picture so far, mixed in by the background mask; replace: colour or
  alpha 0 (the pipeline keeps alpha for PNG export; JPEG and previews flatten on white).
- Erase patches applied in the retouch step; colourised picture mixed in before the style pass.

### UI

- Areas tab: the AI buttons (grouped: People & things, Scene, Clothing), each showing a download badge when its model
  is missing; a spinner on a new area while it is found; recolour picker; for subject/background, Blur and Replace.
- Retouch: Erase brush.
- Adjust › Effects: Colourise strength (shown with a download badge when the model is missing).
- Export: Enlarge (None / 2× / 4×), with a note about time for big photos.
- Settings › AI models: groups "Finding parts", "Tools" beside the styles.

## Testing

- Engine: each method with tiny generated ONNX models (classes argmax, alpha, inpaint identity, upscale by
  nearest-neighbour model); tiling seams; erase placement.
- Main: caching and keys; missing model/photo reporting.
- e2e: AI area with a fake model (left half = class 1) darkens only that half; recolour changes hue but keeps
  brightness; background blur/replace; transparent PNG export has alpha; erase fills a dot; colourise strength;
  enlarge 2× export size.
- Real models: `check_models.py` extended to run masks/erase/colourise/upscale on the sample photos and add them to
  the contact sheet.

## Left to the builder

Exact part lists (ADE20K class numbers per part), blur kernel, recolour maths, LaMa crop margins, Real-ESRGAN file
choice (x4plus vs general-x4v3 by quality/speed on the sample photos).
