# Photo styles and the AI models list (project 1 of 3)

## Why

The user wants to turn photos into cartoons, anime and other art styles inside picx's editor, without photos leaving
the computer, and more photo editing tools besides. This is the first of three projects (see Roadmap): it builds the
list of downloadable AI models that the later AI tools reuse, and the Styles section of the photo editor.

## Goals

- A **Styles** section in the photo editor: pick one style, set its **strength** (0–100 %, blended with the photo),
  then adjust light, colour, crop and the rest on top as usual.
- **Built-in effects**, always there, instant, no download: Cartoon, Sketch, Oil paint, Comic dots, Pixel art.
- **AI styles**, run offline by the existing analysis engine (ONNX Runtime), from **Settings › AI models**: each with
  a sample picture, its size, its licence and a link to its source. Ticking one downloads it, with progress, and
  checks it; unticking deletes the file from the computer. Only downloaded styles appear in the editor.
- **Your own style**: the user picks any picture (a painting, a poster) and the photo takes on its look.
- A style is an edit like any other: non-destructive, undoable, kept with the photo, and drawn wherever edits are
  drawn (viewer, export, copy, send to phone, clip edits).

## Non-goals

- Chibi, 3D generation or "describe a style in words" (generative models).
- Styles on video.
- Online services of any kind for styling. Nothing about the photo leaves the computer.
- Users adding their own model files.
- Projects 2 and 3 (Roadmap), each designed when it starts.

## Anti-goals

- A download that silently fails or leaves a broken file that the editor then tries to use.
- A style that looks different in the editor from the exported or copied photo.
- Removing a model quietly changing photos that use it, with no word to the user.
- Running a downloaded file whose checksum does not match the catalog.

## Constraints

- picx is non-commercial. Many models are licensed for non-commercial use only; picx offers them, each labelled with
  its licence and source.
- The engine is a bundled Python process (PyInstaller) with numpy, Pillow and onnxruntime; nothing heavier (no torch,
  no TensorFlow) may ship. Intel Macs stay on onnxruntime < 1.24, so models must run on that version.
- The engine exits when idle; calls to it already restart it (`ContentSearch.call`).
- `tests/main/trash.test.ts` forbids deleting files in main-process code except listed, justified places. The model
  store becomes one (it deletes only its own files inside `<userData>/models`).
- Edits are `EditParams` (src/shared/edits.ts), normalised by `normalizeEdits`, rendered by `EditRenderer` for both
  preview and full resolution (`renderFullRes`).

## Approaches considered

Where models come from:

- A. picx converts and hosts every model in its own release. Reliable, but re-uploads files already published in a
  usable form. Rejected as the only way.
- B. Download only from the original pages. Several models are not published as ONNX, and links break. Rejected as
  the only way.
- **C. A catalog of links (chosen, the user's direction).** A catalog file in the picx repo lists each model's
  download URL, wherever it lives (Hugging Face, GitHub, the author's site), with size and sha256. Models already
  published as ONNX download from their original place; only those needing conversion are converted by a dev-only
  script and attached to a picx release (`models-v1`). picx fetches the catalog from the repo when Settings › AI
  models opens, keeps the last good copy, and ships a built-in copy for first run and offline use. Adding or fixing a
  model is a catalog edit, not a picx release.

Where AI styles run: the **engine** (chosen; already runs ONNX offline everywhere picx ships), not onnxruntime-web
in the renderer (a second runtime, no gain).

Built-in effects: shaders in the existing WebGL pipeline (chosen); no model, instant.

## The catalog

`models/catalog.json` in the repo (served from `raw.githubusercontent.com/<repo>/main/models/catalog.json`), and the
same file bundled with the app. Shape:

```json
{ "version": 1, "models": [ {
  "id": "anime-hayao-v3", "group": "Anime films", "name": "Anime: Hayao", "use": "style",
  "url": "https://…/AnimeGANv3_Hayao_36.onnx", "bytes": 4012345, "sha256": "…",
  "licence": "Non-commercial", "licenceUrl": "…", "sourceUrl": "…",
  "sample": "anime-hayao-v3.jpg", "note": "Best on landscapes",
  "recipe": { "layout": "nhwc", "range": "-1..1", "multiple": 32, "maxSide": 1536 }
} ] }
```

- `use`: `style` now; `mask`, `erase`, `colorize`, `upscale` in project 3 (unknown uses are listed but hidden).
- `recipe`: the pre and post processing, from a fixed set the engine understands (layout NCHW/NHWC, value range
  0–1 / −1–1 / 0–255, size multiple, fixed size or not, max side, RGB/BGR, and `styleImage: true` for "your own
  style", whose second input is the style picture). A catalog entry with a recipe this picx does not understand is
  shown as "needs a newer picx".
- Samples: small JPEGs next to the catalog in the repo (`models/samples/`), fetched with it; bundled for the
  built-in copy.
- The remote catalog is accepted only if it parses and every entry is well formed; otherwise the last good copy is
  used. A model already downloaded keeps working if it drops out of the catalog (shown as "no longer listed", can
  still be deleted).

## The first set of styles

Exact list settles as each is tried; any that will not run on onnxruntime 1.23 or looks poor is dropped.

| Group | Styles | Source (licence) | Hosted |
|---|---|---|---|
| Anime films | Hayao, Shinkai, Paprika | AnimeGANv2 (non-commercial) | original ONNX |
| Anime films | Hayao, Shinkai (v3) | AnimeGANv3 (non-commercial) | original ONNX |
| Portraits | Cute, Pixar, Disney, Arcane, US cartoon, K-pop, Oil painting, Sketch, 8-bit | AnimeGANv3 (non-commercial) | original ONNX |
| Portraits | Anime portrait | animegan2-pytorch face_paint_512_v2 (MIT) | converted |
| Portraits | Anime, 3D, Hand-drawn, Sketch, Art | DCT-Net (licence to confirm; dropped if not allowed) | converted |
| Cartoon | Clean cartoon | White-box Cartoonization (CC BY-NC-SA 4.0) | converted |
| Line art | Line art, Contour, Open sketch | Informative Drawings (MIT) | original ONNX |
| Paintings | Mosaic, Candy, Udnie, Rain princess, Pointillism | PyTorch fast neural style (BSD-3) | converted (dynamic size) |
| Your own style | any picture | Magenta arbitrary stylization (licence to confirm) | converted |

## Design

### Stored edit

`EditParams` gains `style: { id: string; strength: number; ref?: string } | null` (default null, strength 0–100,
default 100). `ref` is the hash of the style picture for "your own style"; picx keeps a copy of that picture in
`<userData>/models/refs/<hash>.jpg` (at most 1024 px), so the edit does not depend on the original picture staying
where it was. `normalizeEdits` keeps an unknown id (a model removed or from a newer picx) rather than dropping it, so
re-downloading brings the photo back as it was. The style travels with copy/paste of edits, presets and batch edits;
Auto never sets it.

### Model store (main)

`src/main/models/`:

- `catalog.ts`: load bundled, last good and remote catalogs; validate; merge with what is on disk.
- `store.ts`: `<userData>/models/<id>.onnx`.
  - `list()`: catalog entries with state `absent | downloading (fraction) | ready | failed (reason)`, plus
    downloaded files no longer in the catalog.
  - `add(id)`: downloads to `<id>.onnx.part` (following redirects; Hugging Face and GitHub both redirect), checks
    size and sha256, renames. Cancel, failure or a wrong checksum leave nothing behind. One download per model at a
    time; a few at once overall.
  - `remove(id)`: deletes the file (allow-listed in trash.test.ts) and that style's cached results.
- Unticking a style that photos use first says how many photos use it, and that they show without the style until
  it is downloaded again.
- Progress events go to the renderer for a bar per row.

### Settings › AI models (renderer)

Groups as in the catalog, each row: sample, name, note, size, licence (linked), source (linked), and a tick box
(download / delete) with progress or error. A line at the top: models run on this computer; photos never leave it.
Totals: how much space downloaded models take.

### Running an AI style (engine)

New engine method `stylize { path, model, recipe, out, style_image? }`: loads the photo EXIF-oriented as the engine
already does, fits it inside the recipe's max side and multiple, runs the model (sessions kept while the engine
lives), writes a PNG to `out`. Main serves `picx://styled/<media>/<styleId>[/<ref>]` (and a clip variant) from
`<cache>/styled/`, asking the engine on a miss. Cache key: media id, file size and mtime, style id, ref. Cached
results fall under the existing cache upkeep.

### Drawing

`EditRenderer` takes an optional second texture, the styled picture; the shader mixes original and styled by
strength before light, colour and detail, so everything else stays on top. Built-in effects are shader passes in the
same place. Retouching (spots, red-eye) applies to the original before styling, as now. `renderFullRes` fetches the
styled picture when the edit has an AI style; it is stretched to full size (AI styles are softer at full resolution;
expected).

A photo whose style is not downloaded: the editor says "Anime: Hayao isn't downloaded" with a Download button;
elsewhere the photo is drawn without the style.

### Editor layout (the user asked for a UX update; tabs approved)

The editor's right panel becomes tabs, so projects 2 and 3 have room: **Adjust** (Presets, Light, Colour, Detail as
sections that open and close, Light open by default; later Curves, Colour by hue, Effects), **Styles**, **Crop**
(crop shapes, rotate, flip, straighten, perspective; later Resize), **Retouch** (spots, red-eye, brush; later select
an area and erase), **Markup** (arrows, boxes, text, hide; later drawing and stickers). Auto, Copy and Paste stay at
the top of the panel, above the tabs. Opening the Crop tab starts cropping and leaving it applies the crop, as the
Crop button does today (C still toggles it). The last tab used and which sections are open are remembered between
photos. Every existing control keeps its label, title and behaviour, so keyboard shortcuts and tests still find them.

### Editor UI

The **Styles** tab: tiles with the photo in each style (made in the background at preview size), "None" first,
then built-ins, then downloaded AI styles by group, then "Your own style…" (if its model is downloaded; asks for a
picture) and "More styles…" (opens Settings › AI models). A tile still being made shows a spinner. Below: strength.

## Testing

- Unit: catalog validation and merging (bad remote, unknown recipe, model dropped from catalog); store download
  against a local HTTP server (good, redirect, wrong sha256, cancelled, removed); `normalizeEdits` with styles; engine
  `stylize` with tiny generated ONNX models for each recipe (the `onnx` dev dependency).
- e2e: fake catalog and server through `PICX_TEST_MODELS_*`; tick, download, pick in the editor, strength, export
  matches preview, untick with a photo using it, your own style.
- Built-in effects: render checks like the existing shader tests.

## Left to the builder

- Shader recipes and default strengths for the built-ins.
- The conversion script (`engine/scripts/convert_models.py`, dev-only, may use torch / tf2onnx locally), finding each
  model's ONNX URL and checksum, and uploading the converted files to the `models-v1` release.
- Whether model sessions are released before the engine idles out.

## Roadmap

2. **Everyday photo tools** (no AI): crop shapes and resize; curves; colour by hue; grain, film looks, borders; a
   gradient; drawing freehand and stickers.
3. **AI photo tools** (catalog `use` other than style): select subject or sky to edit just that area; blur or remove
   the background (U²-Net, BiRefNet); erase an object (LaMa); colour old photos (DDColor); enlarge (Real-ESRGAN).
