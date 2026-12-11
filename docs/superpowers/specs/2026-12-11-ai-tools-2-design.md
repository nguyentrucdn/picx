# AI tools 2: tap to select, depth (lens blur, near/far, haze), fix shake, replace sky, better cut-outs

## Why

The user edits photos of every kind (landscapes, cities, food, things, people), not mainly portraits. AI areas today
come from a fixed list of parts, and blur is the same everywhere in the photo. This project adds tools that work on any
photo. It is project 4, after the three photo-editing projects of 2026-12-10/11. The user approved the scope and
approach A ("AI once per photo, effects drawn live"), then said to build without a further review round.

## Goals

- **Tap to select** (Areas tab): "+ Tap to select" starts an area. A click on the photo finds the thing under it.
  Further clicks add to it, ⌥/Alt-clicks take away (up to 6 points), and **Smaller / Larger** steps between the three
  candidates the model gives. After that it behaves like any area: sliders, Recolour, brush add/remove, invert.
- **Depth** (one model, run once per photo):
  - **Lens blur** (Adjust › Lens blur): amount, plus a focus picked by clicking the photo ("Pick focus"). Blur grows
    with distance from the focused depth. Sharp things don't bleed into the blur around them.
  - **Near / Far areas** (Areas tab): "+ Near" and "+ Far" add depth areas. **Distance from / to** sliders pick the
    band, with a soft edge.
  - **Haze** (Adjust › Detail): −100 clears haze, +100 adds fog. Both are strongest in the distance.
- **Fix shake** (Adjust › Detail): strength 0–100. The deblur model is run once per photo, then mixed in by strength
  like Colourise.
- **Replace sky / background with a photo**: the Replace row of Subject, Background and Sky areas gains "Photo…".
  It picks a library photo, which covers the finished picture and shows only inside the area. The area's sliders then
  apply to that photo, so its light can be matched.
- **Better cut-outs**: RMBG-1.4 is added to the catalog as a second Subject/Background model.

## Non-goals

- Face parts and face restore (portrait-only; later). Generative fill, try-on, AI that adds things (already rejected).
- Video. GPU execution providers. Panorama/HDR merging.

## Anti-goals

- Sliders that stop being live: lens blur, near/far and haze must redraw like any slider.
- Halos: a sharp subject must not smear into the lens-blurred background.
- An area or blur that changes by itself: results are cached per photo, model checksum and inputs, like masks today.
- Silent failure when a model is missing: the editor says which download is needed and offers it.

## Models (verified on 2026-12-11; M1 Pro CPU timings)

| use | Model | Licence | Size | Time |
|---|---|---|---|---|
| `select` | EfficientSAM-Ti (opencv/image_segmentation_efficientsam, 2025april) | Apache-2.0 | 48 MB | ~1 s a click (the whole model runs per click) |
| `depth` | Depth Anything V2 small (onnx-community, fp32) | Apache-2.0 | 99 MB | ~0.8 s a photo |
| `deblur` | NAFNet (opencv/deblurring_nafnet, 2025may) | MIT | 92 MB | ~6 s per 512 px tile; run at ≤1600 px: ~1 min |
| `mask` | RMBG-1.4 (briaai, fp16) | Non-commercial (BRIA) | 88 MB | ~2 s |

All of these come from their publishers' URLs, pinned to a commit, so nothing needs uploading to `models-v1`.

## Approaches considered

- **A. The AI runs once per photo, and the effects are drawn live in WebGL (chosen by the user).**
- B. The engine renders each finished effect: simpler, but every slider move waits seconds.
- C. Tap-to-select's decoder in the renderer (onnxruntime-web): faster clicks, but a second runtime.

My calls within A:
- **Tap to select uses EfficientSAM, a single file.** SlimSAM would give ~30 ms clicks after a 2 s preparation, but it
  is two files, and the catalog downloads one file per model. At ~1 s a click, EfficientSAM is fast enough.
- **Lens blur is a gather blur at reduced size.** Each sample is weighted by its own blur radius, so in-focus pixels
  don't spread. The result is composited over the sharp picture by each pixel's blur radius.
- **Haze uses the atmospheric model with depth.** Transmission is t = exp(−k·distance), and the air colour is taken
  from the brightest distant pixels. Clearing and adding fog are inverses.
- **Fix shake runs at ≤1600 px and adds the difference back.** The model runs on a smaller copy, and its
  (sharpened − small) difference is enlarged and added to the full photo. That keeps the original's fine detail and
  bounds the time.

## Design

### Stored edits (`src/shared/edits.ts`)

- `Area.kind` gains `'depth'` with `depth: { from: number; to: number; feather: number }` (distance 0 near … 1 far).
- `Area.ai` gains optional `points: { x, y, on }[]` (photo 0–1, at most 6) and `pick: 0 | 1 | 2 | null` (the candidate,
  smallest → largest; null means the model's best guess). With points, `parts` is `[]`.
- `Area.replace` may be `{ photo: number }` (a media id) instead of `{ color }`.
- `EditParams` gains `lensBlur: { amount: 0–100; focus: 0–1 }`, `haze: −100…100` and `deblur: 0–100`.
- `normalizeEdits` keeps older edits valid (defaults 0 / off).

### Catalog (`src/shared/models.ts`)

- `ModelUse` gains `select`, `depth` and `deblur`. An entry with a use this picx doesn't know is skipped instead of
  failing the whole catalog.
- The recipe gains `norm: 'center'` (subtract 0.5, for RMBG) and `output: 'depth'`.

### Engine (`engine/src/picx_engine/aitools.py`)

- `select {photo, model, recipe, points, out}` writes three 8-bit masks (`out-0/1/2.png`, smallest → largest) and
  returns `{best}`.
- `depth {photo, model, recipe, out}` writes an 8-bit nearness map (white = near). It is normalised between the 1st
  and 99th percentiles, and guided-upsampled with the photo to ≤1024 px so edges follow the photo.
- `deblur {photo, model, recipe, out}` works in tiles at ≤`maxSide` and writes the photo with the difference added
  back, at ≤4096 px.

### Main (`src/main/models/aiTools.ts`)

The routes `picx://select/<target>/<model>/<points>/<pick|auto>`, `picx://depth/<target>` and
`picx://deblurred/<target>` serve the results, cached under `cache/{select,depth,deblurred}` with the same naming as
masks.

### Renderer

- **Depth texture:** the main shader gets it for haze, the area shader for depth areas, and a new lens-blur pass
  after the areas.
- **Deblurred picture:** drawn under erasures and colourise in the retouch step.
- **Replace with a photo:** the photo becomes a texture in the area pass (mode 3), covering the finished picture.
  The area adjustments apply to it.
- **UI:** a tap mode in AreaOverlay; Near / Far / Tap buttons; distance sliders; a Lens blur section with "Pick
  focus"; Haze and Fix shake sliders. Missing models get the same Download badge as the other AI tools.

## Testing

- **Engine:** each function with tiny generated ONNX models.
- **Main:** cache keys, and missing model or photo.
- **e2e:** with fake models. Tap selects the clicked half; a near area changes only the near half; lens blur blurs
  only the far half; haze brightens the far half; fix shake mixes in the model's picture; sky replaced with a photo.
- **Real models:** `check_models.py` runs each new kind on the sample photos.

## Left to the builder

Blur radius curve, tap count, haze constants, guided-filter radius, and the exact UI wording.
