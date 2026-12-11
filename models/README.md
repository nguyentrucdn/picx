# AI models for photo styles and tools

`catalog.json` lists the models picx offers in Settings › AI models. picx ships this file and refreshes it from
`main` of this repository, so adding or fixing a model is an edit here, not a new picx release. Models are never
shipped: each is downloaded when the user ticks it, from its `url`, and used only if its size (`bytes`) and `sha256`
match.

## Adding a model

1. Find an ONNX file that runs on onnxruntime 1.23. Link to the original when it can be used as published (pin Hugging
   Face links to a commit: `/resolve/<commit>/`). When it must be changed (for example it only takes one picture size),
   add it to `engine/scripts/convert_models.py` and attach the result to the `models-v1` release of this repository.
2. Add an entry: `id` (`a-z0-9-`), `group`, `name`, `use: "style"`, `url`, `licence`, `licenceUrl`, `sourceUrl`,
   `sample` (`<id>.jpg`), an optional `note`, and the `recipe`: `layout` (`nchw`/`nhwc`), `range` (`0..1`, `-1..1`,
   `0..255`), optional `outRange`, `channels` (`rgb`/`bgr`), `multiple`, `fixed` (`[w, h]` or `null`), `maxSide`, and
   `styleImage: { size }` for models that copy the look of a second picture. Put zeros in `sha256` and `bytes: 1`.
3. `cd engine && uv run python scripts/check_models.py --out <scratch> --fill` downloads every model, fills in the new
   sizes and checksums, runs each on `source.jpg` (or `--photos portrait.jpg` for portrait styles) and writes a contact sheet to look at.
4. Make `samples/<id>.jpg` (320 px) from its result, and bump `updated`.

### AI tools

Besides styles (`use: "style"`), the catalog lists models for the editor's AI tools, with more recipe settings:

- `use: "mask"`: finding parts of a photo for the Areas tab. `output: "classes"` (a score per class; each pixel is
  its best class) or `"alpha"` (one channel, 0–1; with `sigmoid: true` when it gives raw scores). `parts` lists what
  can be found: `{ id, name, classes }`; for `"alpha"`, class 1 is the channel and class 0 the rest. Subject,
  Background, Sky, Hair and Skin get their own buttons; other parts are under "More parts".
- `use: "erase"`: LaMa-style filling in; inputs a picture and a mask (1 where to fill) at `fixed` size.
- `use: "colorize"`: `output: "ab"`, Lab a and b for a grey picture; picx keeps the photo's own lightness.
- `use: "upscale"`: `scale: 4`, run in tiles on the exported picture.
- `use: "select"`: Tap to select, shaped like EfficientSAM: inputs the picture at `fixed` size, point coordinates
  (`1 × 1 × N × 2`, in pixels of that size) and labels (`1 × 1 × N`: 1 adds, 0 takes away, −1 unused); outputs three
  candidate masks (scores, the edge at 0) and how good each is.
- `use: "depth"`: relative nearness, like Depth Anything (bigger is nearer), one channel at the input's size.
- `use: "deblur"`: a picture in, the same picture with shake fixed out (NAFNet); run in tiles at most `maxSide`, at
  least 448 px each way.

`norm: "center"` subtracts 0.5 after `range` 0..1 (RMBG).

- `use: "text"`: reading words in photos, PaddleOCR's way: `url` is the detector (a text probability per pixel), and
  `extra: { url, bytes, sha256 }` the recogniser (CTC over the characters of `recipe.charset`, after "nothing" and
  with a space at the end). Both are downloaded and checked; the model is ready when both are. Photos are read once in
  the background and the words go to search.

`engine/scripts/convert_ai_tools.py` makes the colourise and enlarge models from their authors' weights (they are
attached to `models-v1`); `check_models.py` runs every kind and puts the results on its contact sheet.

Only offer models whose licence allows picx's use; say "Non-commercial" when that is all it allows.

`source.jpg`: "Jenny Lake Spring Thaw Teewinot Mountain", Grand Teton National Park, U.S. National Park Service,
public domain, https://commons.wikimedia.org/wiki/File:Jenny_Lake_Spring_Thaw_Teewinot_Mountain_(52111826942).jpg

`portrait.jpg` (samples of the portrait styles): Kalpana Chawla, NASA photo portrait, public domain,
https://commons.wikimedia.org/wiki/File:Kalpana_Chawla,_NASA_photo_portrait_in_orange_suit.jpg
