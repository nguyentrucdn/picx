# Photo Styles and AI Models List Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Styles section in the photo editor (5 built-in effects plus downloadable AI styles run offline by the engine), and Settings › AI models to download and delete models listed in a catalog of links.

**Architecture:** A catalog (`models/catalog.json`: bundled, refreshed from the repo) lists models by URL, size, sha256 and a pre/post-processing recipe. Main downloads them into `<userData>/models`, serves styled pictures at `picx://styled/…` by asking the engine (`stylize`), and caches them. The renderer adds a style pass before the existing edit shader: built-in effects are computed there, AI styles are mixed in from the styled picture; `style` is a field of `EditParams`, so everything that draws edits draws styles.

**Tech Stack:** Electron 45, React, TypeScript, WebGL2, node:sqlite, Python engine with numpy/Pillow/onnxruntime, vitest, pytest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-10-photo-styles-design.md`

## Global Constraints

- Nothing about a photo leaves the computer; the only network use is the catalog and model downloads.
- The engine ships numpy, Pillow and onnxruntime only (no torch, no TensorFlow); models must run on onnxruntime 1.23 (Intel Mac).
- A downloaded file is used only if its size and sha256 match the catalog; failures leave no file behind.
- Main-process file deletion only in places allow-listed in `tests/main/trash.test.ts`, with a reason.
- Every model row shows its licence and source; non-commercial ones say "Non-commercial".
- Test hooks are read only when `!app.isPackaged`, like `PICX_TEST_CLIPBOARD`.
- Plain, short UI wording, as in the rest of picx ("isn't downloaded", "Download").
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Work on branch `photo-styles`; never push without the user's go-ahead.

## Review Focus

- Catalog fetch offline, slow (hangs) or returning HTML/garbage: Settings must still list the last good or bundled catalog within a few seconds. → Task 2 test `falls back when the remote hangs`.
- Two quick ticks/unticks of the same model, or untick during download: no half file, no crash, final state matches the last click. → Task 3 test `remove during download cancels and leaves nothing`.
- A photo using a style whose model was deleted, opened in viewer/export/copy: drawn without the style, no error dialog. → Task 6 test `renderFullRes without the model draws unstyled`.
- Huge or odd photos (very wide panorama, 1-pixel-high, odd sizes not a multiple of 32): stylize must fit the recipe and return the photo's own aspect. → Task 4 test `odd sizes keep aspect`.
- Engine busy analysing the library when a style is asked for: the style still comes back (own thread), and the engine does not idle out mid-stylize. → Task 4 test `stylize while analysing`.

---

### Task 1: Shared types: catalog, recipes, built-ins, and `style` in edits

**Files:**
- Create: `src/shared/models.ts`
- Modify: `src/shared/edits.ts` (EditParams, DEFAULT_EDITS, normalizeEdits, isIdentity, the paste/preset "look" helpers)
- Test: `tests/shared/models.test.ts`, `tests/shared/edits.test.ts` (add cases; create if absent)

**Interfaces:**
- Produces (`src/shared/models.ts`):
  - `type ModelUse = 'style' | 'mask' | 'erase' | 'colorize' | 'upscale'`
  - `interface Recipe { layout: 'nchw' | 'nhwc'; range: '0..1' | '-1..1' | '0..255'; outRange?: same; channels: 'rgb' | 'bgr'; multiple: number; fixed: [number, number] | null; maxSide: number; styleImage?: { size: number } }`
  - `interface ModelEntry { id: string; group: string; name: string; use: ModelUse; url: string; bytes: number; sha256: string; licence: string; licenceUrl: string; sourceUrl: string; sample: string; note?: string; recipe: Recipe }`
  - `interface Catalog { version: 1; models: ModelEntry[] }`
  - `parseCatalog(json: unknown): Catalog | null` (null if anything is malformed; ids unique, `^[a-z0-9-]{1,40}$`; https URLs; sha256 64 hex; bytes > 0)
  - `recipeSupported(r: unknown): r is Recipe`
  - `type ModelState = { kind: 'absent' } | { kind: 'downloading'; fraction: number } | { kind: 'ready' } | { kind: 'failed'; reason: string }`
  - `interface ModelInfo { entry: ModelEntry; state: ModelState; listed: boolean; supported: boolean }`
  - `BUILTIN_STYLES: { id: 'fx-cartoon' | 'fx-sketch' | 'fx-oil' | 'fx-dots' | 'fx-pixel'; name: string }[]` (names: Cartoon, Sketch, Oil paint, Comic dots, Pixel art) and `isBuiltinStyle(id: string): boolean`
- Produces (`src/shared/edits.ts`): `interface StyleEdit { id: string; strength: number; ref?: string }`; `EditParams.style: StyleEdit | null`; `DEFAULT_EDITS.style = null`.

- [ ] **Step 1: Write failing tests**

```ts
test('parseCatalog accepts a good catalog and rejects bad ones', () => {
  expect(parseCatalog(good)?.models[0].id).toBe('anime-hayao-v3')
  expect(parseCatalog({ ...good, models: [{ ...good.models[0], sha256: 'xyz' }] })).toBeNull()
  expect(parseCatalog({ ...good, models: [good.models[0], good.models[0]] })).toBeNull() // duplicate id
  expect(parseCatalog({ ...good, models: [{ ...good.models[0], url: 'http://x/a.onnx' }] })).toBeNull()
  expect(parseCatalog('<html>')).toBeNull()
})
test('an entry with an unknown recipe parses but is not supported', () => {
  const c = parseCatalog({ ...good, models: [{ ...good.models[0], recipe: { ...recipe, layout: 'nwhc' } }] })!
  expect(recipeSupported(c.models[0].recipe)).toBe(false)
})
test('normalizeEdits keeps a style, clamps strength, keeps unknown ids', () => {
  expect(normalizeEdits({ style: { id: 'gone-model', strength: 150 } }).style).toEqual({ id: 'gone-model', strength: 100 })
  expect(normalizeEdits({ style: { id: 'fx-oil', strength: 40, ref: 'ab'.repeat(8) } }).style?.ref).toBe('ab'.repeat(8))
  expect(normalizeEdits({ style: { id: 'BAD ID', strength: 50 } }).style).toBeNull()
  expect(normalizeEdits({}).style).toBeNull()
})
test('a style is not identity, and pasting edits carries it but Auto does not set it', () => {
  expect(isIdentity({ ...DEFAULT_EDITS, style: { id: 'fx-cartoon', strength: 100 } })).toBe(false)
  expect(withLook(DEFAULT_EDITS, {}).style).toBeNull()
})
```

`parseCatalog` keeps entries with unknown recipes (so the UI can say "needs a newer picx") but still rejects structurally bad entries. Strength is an integer 0–100, default 100; `ref` matches `^[0-9a-f]{16}$` or is dropped.

- [ ] **Step 2: Run `npx vitest run tests/shared` and see them fail.**
- [ ] **Step 3: Implement both files.** Find how copy/paste of edits, presets and batch use `lookOf`/`withLook` and make the style go with them (paste and presets set `style`; Auto's code path leaves it unchanged).
- [ ] **Step 4: Run `npx vitest run tests/shared` and `npx tsc --noEmit -p tsconfig.web.json` and `-p tsconfig.node.json`; all pass.**
- [ ] **Step 5: Commit** `feat: style in photo edits, and the model catalog types`

### Task 2: Catalog loading (main)

**Files:**
- Create: `models/catalog.json` (start with `{ "version": 1, "models": [] }`; Task 9 fills it), `models/samples/` (empty `.gitkeep`), `src/main/models/catalog.ts`
- Modify: `electron-builder` config (where `extraResources` are listed) to ship `models/`
- Test: `tests/main/modelCatalog.test.ts`

**Interfaces:**
- Consumes: `parseCatalog` (Task 1).
- Produces: `class CatalogSource { constructor(opts: { bundled: string /* dir with catalog.json + samples */; dir: string /* <userData>/models */; remote: string | null; fetch?: typeof fetch; timeoutMs?: number }); current(): Catalog; refresh(): Promise<Catalog>; samplePath(id: string): string | null }`
  - Remote URL: `https://raw.githubusercontent.com/nguyentrucdn/picx/main/models/catalog.json`; `PICX_TEST_MODELS_CATALOG` overrides it in tests (`none` = no remote).
  - Last good copy at `<dir>/catalog.json`, samples at `<dir>/samples/<file>`; a sample is fetched from the remote's `samples/` beside the catalog only if not already there.

- [ ] **Step 1: Write failing tests** (local `http.createServer`):
  - `uses the bundled catalog before any refresh`
  - `refresh stores a good remote catalog and current() returns it after restart` (new instance, same dir)
  - `falls back when the remote hangs` (server never answers; `timeoutMs: 300`; `refresh()` resolves within 1 s to the previous catalog)
  - `ignores a malformed remote` (serves `<html>`; last good copy unchanged on disk)
  - `newer bundled catalog wins over an older stored one` (compare by a top-level `"updated"` ISO date field; add it to the type as optional `updated?: string`)
- [ ] **Step 2: Run `npx vitest run tests/main/modelCatalog.test.ts`: fails.**
- [ ] **Step 3: Implement.** Write the stored copy via temp file + rename.
- [ ] **Step 4: Tests pass.**
- [ ] **Step 5: Commit** `feat: model catalog, bundled and refreshed from the repo`

### Task 3: Model store: download, check, delete

**Files:**
- Create: `src/main/models/store.ts`
- Modify: `tests/main/trash.test.ts` (allow-list `src/main/models/store.ts`: "deletes only its own model files, part files and styled cache in <userData>/models and <cache>/styled")
- Test: `tests/main/modelStore.test.ts`

**Interfaces:**
- Consumes: `CatalogSource` (Task 2), `ModelInfo`, `ModelState` (Task 1).
- Produces: `class ModelStore extends EventEmitter /* 'change' */ { constructor(opts: { dir: string; catalog: CatalogSource; styledCache: string; fetch?: typeof fetch }); list(): ModelInfo[]; file(id: string): string | null /* ready model path */; add(id: string): Promise<void>; remove(id: string): Promise<void>; usage(db: Db, id: string): number }`
  - Files: `<dir>/<id>.onnx`; download to `<dir>/<id>.onnx.part`.
  - At most 3 downloads at once; `add` of a model already downloading or ready is a no-op.
  - `remove` cancels a running download (AbortController), deletes the file and `<styledCache>/*-<id>*`.
  - `usage` counts saved edits whose `style.id` is `id` (look at how `src/main/library/edits.ts` stores params).
  - `'change'` is emitted on every state change and at most every 250 ms during download.

- [ ] **Step 1: Write failing tests** (local HTTP server serving a 300 kB buffer; one route redirects 302 to it):
  - `downloads, follows a redirect, checks sha256, and becomes ready`
  - `wrong sha256 fails and leaves no file` (state `failed`, reason mentions the check; no `.onnx`, no `.part`)
  - `wrong size fails early` (server sends more bytes than `bytes`)
  - `remove during download cancels and leaves nothing` (slow server; `add` then `remove`; `add` promise settles; dir empty; state `absent`)
  - `a ready model no longer in the catalog is listed with listed: false and can be removed`
  - `usage counts photos whose edits use the style`
- [ ] **Step 2: Fails.**
- [ ] **Step 3: Implement** with streaming hash (`crypto.createHash('sha256')`) while writing.
- [ ] **Step 4: Tests pass; `npx vitest run tests/main/trash.test.ts` passes.**
- [ ] **Step 5: Commit** `feat: download, check and delete AI models`

### Task 4: Engine `stylize`

**Files:**
- Create: `engine/src/picx_engine/stylize.py`
- Modify: `engine/src/picx_engine/server.py` (dispatch `stylize` on its own worker thread; idle shutdown waits for it)
- Test: `engine/tests/test_stylize.py`, a case in `engine/tests/test_server.py`

**Interfaces:**
- Produces: `stylize(photo: str, model: str, recipe: dict, out: str, style_image: str | None = None) -> dict` returning `{"width": int, "height": int}`; RPC `stylize {photo, model, recipe, out, style_image?}` with the same result. Sessions are cached per model path (`ort.InferenceSession`, CPU provider, as `models.py` does).
- Recipe handling: fit inside `maxSide`, round each side to `multiple` (≥ `multiple`), or resize to `fixed`; convert to `channels`, `layout`, `range`; for `styleImage`, second input is the style picture resized to `size`×`size`. Output converted back with `outRange ?? range`, clipped, resized to the fitted (not rounded) size, so the aspect is the photo's; written as PNG via temp + rename. EXIF orientation applied (`ImageOps.exif_transpose`).

- [ ] **Step 1: Write failing tests**, with tiny models built in the test by `onnx.helper` (an Identity graph and a "negate" graph, dynamic H/W, one per layout; one with two inputs that returns the first):
  - `identity model returns the photo` (per recipe range/layout/channels combination: output ≈ input within 2/255)
  - `odd sizes keep aspect` (inputs 1001×37 and 37×1001, multiple 32, maxSide 512 → output aspect within 1 % of input)
  - `fixed-size models are resized back`
  - `two-input recipe gets the style image`
  - `bad model file raises a clear error` (random bytes)
  - test_server: `stylize while analysing` (submit an analyze job, then `stylize` returns before the job ends) and `stylize keeps the engine from idling out` (idle timeout 1 s, a model that is slow is not needed: call `stylize` right before idle and check the reply arrives)
- [ ] **Step 2: Run `cd engine && uv run pytest tests/test_stylize.py tests/test_server.py -q`: fails.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Tests pass; `uv run pytest -q` (whole engine suite) passes.**
- [ ] **Step 5: Commit** `feat(engine): stylize a photo with a downloaded model`

### Task 5: Styled pictures, style pictures, IPC

**Files:**
- Create: `src/main/models/styled.ts`
- Modify: `src/main/protocol.ts` (route `picx://styled/`), `src/main/index.ts` (create CatalogSource, ModelStore, StyledService; refresh catalog when Settings opens via IPC), `src/main/ipc.ts`, `src/shared/api.ts`, `src/preload/index.ts`
- Test: `tests/main/styled.test.ts`, `tests/main/protocol.test.ts` (add)

**Interfaces:**
- Consumes: `ModelStore.file`, `CatalogSource.current`, engine supervisor `call('stylize', …)`, `resolveMediaUrl` for `picx://fullres/<id>` (generate with `makeFullRes` when missing, as protocol.ts does today: extract that into a helper `sourceFile(url): Promise<string | null>` and use it in both places), the clip keeper's `file(id, true)`.
- Produces:
  - `class StyledService { constructor(opts: { cache: string; refs: string /* <userData>/models/refs */; store: ModelStore; catalog: CatalogSource; engine: { call(m: string, p: object): Promise<unknown> }; source(target: string): Promise<string | null> }); get(target: string /* '<mediaId>' | 'clip-<hex>' */, styleId: string, ref?: string): Promise<{ file: string } | { missing: 'model' | 'photo' | 'ref' }>; addRef(path: string): Promise<string /* 16-hex */> }`
  - The cache dir is `<the thumbnail cache root>/styled`, added to what `src/main/cacheUpkeep.ts` trims (test: `cacheUpkeep trims styled pictures` in `tests/main/cacheUpkeep.test.ts`).
  - Cache file: `<cache>/<target>-<size>-<mtimeMs>-<styleId>[-<ref>].png` (size/mtime of the source file). Concurrent `get` for the same key share one engine call.
  - Route: `picx://styled/<target>/<styleId>[?ref=<hex>]` → PNG, or 404 with header `x-picx-missing: model|photo|ref`.
  - API (`src/shared/api.ts` + `methods` list): `listModels(): Promise<ModelInfo[]>`, `refreshModels(): Promise<ModelInfo[]>`, `addModel(id: string): Promise<void>`, `removeModel(id: string): Promise<void>`, `modelUsage(id: string): Promise<number>`, `pickStylePicture(): Promise<string | null>` (open dialog for an image, returns ref), `modelSample(id: string)` served as `picx://model-sample/<id>`; event `onModels(cb: () => void)` on `EVT_MODELS = 'picx:event:models'`.

- [ ] **Step 1: Write failing tests** (fake engine object that writes a red PNG to `out`; temp dirs):
  - `get asks the engine once and then serves the cache` (two concurrent gets → one call; third get after → zero calls)
  - `a changed photo (mtime) is styled again`
  - `missing model, photo or ref is reported, not thrown`
  - `addRef stores a 1024px JPEG and returns the same ref for the same picture`
  - protocol: `picx://styled/… 404 carries x-picx-missing`
- [ ] **Step 2: Fails.**
- [ ] **Step 3: Implement**; the engine call passes `recipe` from the catalog entry and `style_image` from the ref file.
- [ ] **Step 4: Tests pass; `npm run typecheck` (or both tsc projects) passes.**
- [ ] **Step 5: Commit** `feat: styled pictures served to the editor, and IPC for AI models`

### Task 6: Drawing styles: style pass, built-in effects, full-resolution

**Files:**
- Create: `src/renderer/src/editor/styleShader.ts` (fragment shader of the style pass)
- Modify: `src/renderer/src/editor/renderer.ts` (style pass into a texture used as `u_src`), `src/renderer/src/editor/exportImage.ts`, `src/renderer/src/pipelineCheck.ts` if it builds params
- Create: `src/renderer/src/editor/styled.ts`: `loadStyled(target: number | string, style: StyleEdit | null): Promise<ImageBitmap | null>` (null for built-ins, none, or 404)
- Test: `e2e/editor-styles.spec.ts` (WebGL runs only in Electron; follow `e2e/editor-pipeline.spec.ts`)

**Interfaces:**
- Consumes: `StyleEdit`, `isBuiltinStyle` (Task 1), the `picx://styled/` route (Task 5).
- Produces: `EditRenderer.setStyled(img: TexImageSource | null, w: number, h: number): void`. Style pass inputs: `u_src` (retouched photo), `u_styled`, `u_effect` (0 none, 1 AI, 2 cartoon, 3 sketch, 4 oil, 5 dots, 6 pixel), `u_strength` (0–1), `u_step`. Output = `mix(photo, styled-or-effect, strength)`; the pass reruns when retouch, style id, strength or styled image changes.
- Built-in recipes (tune by eye, keep these shapes): cartoon = 5×5 edge-preserving smoothing (as the noise code does), colours quantised to 6 levels per channel, dark lines where luma gradient > threshold; sketch = grey, colour-dodge of the inverted blurred grey, on paper white; oil = 4-quadrant Kuwahara, radius 4 steps; dots = halftone circles on a 45° grid of 6 steps, CMY-like; pixel = blocks of 1/80 of the long side, colours quantised to 5 levels.

- [ ] **Step 1: Write failing e2e tests:**
  - `each built-in effect changes the picture and 0 % strength leaves it unchanged` (render a fixture photo with each `fx-*` at 100 % and 0 %; compare pixel sums against the unstyled render)
  - `an AI style is drawn from the styled picture` (test hook serves a solid-blue styled PNG; 100 % → mostly blue; 50 % → between)
  - `renderFullRes without the model draws unstyled` (404 route → same bytes as no style)
  - `preview and export match` (small export vs preview at the same size, mean difference < 3/255)
- [ ] **Step 2: Run `npx playwright test e2e/editor-styles.spec.ts`: fails.**
- [ ] **Step 3: Implement.** Effects sample neighbours from `u_src` with `u_step`, so they run once per pixel in the pass, not inside `detail()`.
- [ ] **Step 4: Passes; `npx playwright test e2e/editor-pipeline.spec.ts e2e/editor-export.spec.ts` still pass.**
- [ ] **Step 5: Commit** `feat: draw styles: built-in effects and AI styles in the edit pipeline`

### Task 7: Settings › AI models

**Files:**
- Create: `src/renderer/src/components/ModelsSettings.tsx`
- Modify: `src/renderer/src/components/SettingsView.tsx` (new `<h2>AI models</h2>` section after Analysis), CSS file the settings use
- Test: `e2e/models.spec.ts`, with a fake catalog + model server started by the spec and passed through `PICX_TEST_MODELS_CATALOG`

**Interfaces:**
- Consumes: `listModels`, `refreshModels`, `addModel`, `removeModel`, `modelUsage`, `onModels` (Task 5).

UI: the line "These run on this computer. Your photos never leave it." and "Downloaded: 123 MB"; groups in catalog order; row = sample (`picx://model-sample/<id>`), name, note, size (MB), licence link, source link (open in the browser as other external links do), tick box; while downloading a bar and percentage; failed shows the reason and "Try again"; unsupported rows say "Needs a newer picx" and have no tick box; not-listed rows say "No longer listed". Unticking with `usage > 0` confirms: "3 photos use Anime: Hayao. They'll show without it until you download it again." buttons "Delete" / "Keep".

- [ ] **Step 1: Write failing e2e tests:** `tick downloads with progress and shows Downloaded size`; `a bad checksum shows the reason and Try again`; `untick deletes the file`; `untick a style in use asks first, Keep keeps it`; `offline catalog still lists the bundled models`.
- [ ] **Step 2: Fails.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Passes; `e2e/settings.spec.ts` still passes.**
- [ ] **Step 5: Commit** `feat: Settings › AI models: download and delete styles`

### Task 7b: Editor tabs

**Files:**
- Create: `src/renderer/src/editor/PanelTabs.tsx` (`PanelTabs(props: { tab: EditorTab; onTab(t: EditorTab): void })`, `type EditorTab = 'adjust' | 'styles' | 'crop' | 'retouch' | 'markup'`), `src/renderer/src/editor/Section.tsx` (`Section(props: { id: string; title: string; children })`, open state remembered in `localStorage['picx.editor.sections']`)
- Modify: `src/renderer/src/editor/Editor.tsx` (panel split into tabs per the spec's "Editor layout"; last tab in `localStorage['picx.editor.tab']`), `src/renderer/src/editor/tools.tsx` (ToolPanel split so Retouch and Markup tabs each show their tools), editor CSS
- Test: `e2e/editor.spec.ts` (add), existing editor e2e specs updated only where they must first open a tab

- [ ] **Step 1: Write failing e2e tests:** `tabs show their controls` (Adjust shows Exposure; Crop shows Rotate left; Retouch and Markup show their tools; Styles shows None); `opening Crop starts cropping, leaving applies it`; `the last tab and open sections are remembered on the next photo`.
- [ ] **Step 2: Fails.**
- [ ] **Step 3: Implement.** Tabs are buttons with `role="tab"` and names Adjust, Styles, Crop, Retouch, Markup.
- [ ] **Step 4: All editor e2e specs pass** (`npx playwright test e2e/editor*.spec.ts e2e/editing.spec.ts`); fix older specs by opening the right tab first, never by changing labels.
- [ ] **Step 5: Commit** `feat: photo editor tools in tabs`

### Task 8: Editor › Styles (the Styles tab)

**Files:**
- Create: `src/renderer/src/editor/StylesPanel.tsx`
- Modify: `src/renderer/src/editor/Editor.tsx` (section, styled image loading via `loadStyled`, history), its CSS
- Test: `e2e/editor-styles.spec.ts` (add)

**Interfaces:**
- Consumes: `BUILTIN_STYLES`, `listModels`, `onModels`, `pickStylePicture`, `loadStyled`, `EditRenderer.setStyled`.

UI: "Styles" section with tiles: None, the 5 built-ins (tile = this photo with the effect, rendered small by the same renderer), downloaded AI styles by group (tile = `picx://styled/<target>/<id>` at preview size; spinner until loaded; a failed tile shows "!" with the reason as its title), "Your own style…" when a model with `recipe.styleImage` is ready (asks for a picture, then applies with `ref`), and "More styles…" (opens Settings › AI models). Selecting a tile sets `style` (strength kept if a style was already on, else 100) as one undo step; the strength slider is below and is one undo step per drag. If the photo's style model isn't downloaded: a banner "Anime: Hayao isn't downloaded" with "Download" (calls `addModel`, then reloads the styled picture). Works the same for Clipboard-page clips (target `clip-<id>`).

- [ ] **Step 1: Write failing e2e tests:** `choosing Cartoon then None, with undo`; `strength slider changes the preview and is saved`; `a downloaded AI style appears and applies`; `missing model banner downloads it`; `your own style asks for a picture and applies with a ref`; `a style is kept after saving and reopening`; `a clip can be styled and the library is untouched`.
- [ ] **Step 2: Fails.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Passes; the whole e2e editor set passes.**
- [ ] **Step 5: Commit** `feat: Styles in the photo editor`

### Task 9: The real catalog

**Files:**
- Create: `engine/scripts/convert_models.py` (dev-only; run with `uv run --with torch --with tf2onnx …`; documents per model where the weights come from and how they are exported with dynamic H/W, opset ≤ 17), `engine/scripts/check_models.py` (downloads every catalog entry, checks sha256, runs it through `stylize` on 3 test photos, writes a contact sheet PNG to the scratch dir)
- Modify: `models/catalog.json`, `models/samples/*.jpg` (one 320 px sample per model, made from a public-domain photo stored in `models/samples/source.jpg` with its source noted in `models/README.md`)
- Create: `models/README.md` (how to add a model: fields, recipe, sample, check script)

- [ ] **Step 1:** For each spec model, find the ONNX URL if published (Hugging Face URLs use `/resolve/<commit>/` so they cannot change under picx), else convert. Record licence and source URL.
- [ ] **Step 2:** Run `check_models.py`; drop any that fail on onnxruntime 1.23 or look poor; show the user the contact sheet.
- [ ] **Step 3:** Ask the user before uploading converted files to a GitHub release `models-v1` (outward-facing); upload with `gh release create models-v1 … --prerelease` only after the go-ahead, then fill their URLs and sha256.
- [ ] **Step 4:** `npx vitest run tests/shared/models.test.ts` gets a case `the shipped catalog parses and every recipe is supported`.
- [ ] **Step 5: Commit** `feat: the first catalog of AI styles`

### Task 10: Whole-branch check and test build

- [ ] Run `npm run lint`, both tsc projects, `npx vitest run`, `cd engine && uv run pytest -q`, `npx playwright test`: all pass.
- [ ] Package into `dist-next/vN` (next number after the latest there) as for earlier test builds; check the packaged app can download one style and apply it (the engine is the PyInstaller one).
- [ ] Tell the user it is ready to try; merge and push only on their go-ahead.
