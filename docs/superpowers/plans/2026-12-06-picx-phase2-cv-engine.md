# picx Phase 2 — CV Engine, Grouping & Best Pick Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local Python CV engine that analyses photos, groups similar ones, suggests the best of each group with a reason, and a Similar review screen where the user keeps/rejects, edits groups by hand, changes strictness and triggers analysis on any scope.

**Architecture:** Electron main owns the DB schema (migration v3) and supervises a Python engine process spoken to via newline-delimited JSON-RPC over stdio. The engine reads `media` and the cached ~2048 px previews, writes the engine-owned tables (`analysis`, `groups`, `group_members`), and reads the main-owned `group_constraints`, `review_decisions` and `settings`. Main computes the *effective* best (user pick overrides engine pick) at query time. All inference is ONNX Runtime on CPU.

**Tech Stack:** Python 3.12 (uv), numpy, opencv-python-headless (5.x, includes `FaceDetectorYN`), onnxruntime, pytest, PyInstaller (onedir); existing Electron/TS stack.

**Spec:** `docs/superpowers/specs/2026-12-06-picx-photo-manager-design.md` (§7.1–7.2, §8.1–8.7, §9 Similar/Analysis status, §10 phase 2)

## Global Constraints

- All CV runs locally; no network at runtime. Models ship with the app.
- Models (licenses must allow redistribution):
  - CLIP ViT-B/32 image encoder, quantized ONNX from `Xenova/clip-vit-base-patch32` (`onnx/vision_model_quantized.onnx`, MIT; input `pixel_values` [N,3,224,224] float32, output `image_embeds` [N,512]).
  - YuNet `face_detection_yunet_2023mar.onnx` (opencv_zoo, MIT).
  - MediaPipe Face Landmarker models (Apache-2.0) `face_landmarks_detector.tflite` and `face_blendshapes.tflite`, converted once to ONNX with tf2onnx (opset 17) and committed: landmarks input [N,256,256,3] RGB in [0,1] → `Identity` [N,1,1,1434] (478×xyz in 256-px crop space), `Identity_1` presence logit; blendshapes input [1,146,2] (crop-pixel xy of the subset below) → [52], index 9 = eyeBlinkLeft, 10 = eyeBlinkRight.
  - CLIP text prompts are pre-embedded at dev time (text model + tokenizer, dev-only) into `engine/picx_engine/data/prompts.npz`; the text model is not shipped.
- Engine never decodes originals: input is `<cache>/previews/<hh>/<hash>.jpg` (already EXIF-oriented).
- Engine runs at below-normal OS priority for background runs, exits after 60 s idle, holds models only while running.
- Main is the only writer of: `review_decisions`, `group_constraints`, `settings` and all Phase 1 tables. Engine is the only writer of `analysis`, `groups`, `group_members`.
- `analysis.model_version` = `ENGINE_MODEL_VERSION` (int, starts at 1); a bump re-queues analysis.
- Strictness presets (engine `grouping.py`):
  | preset | pHash Hamming ≤ | CLIP cosine ≥ | time window |
  |---|---|---|---|
  | strict | 4 | 0.95 | 60 s |
  | normal (default) | 6 | 0.90 | 120 s |
  | loose | 7 | 0.85 | 300 s |
  Max group size 60.
- Best-pick weights: with faces in the group `0.40·eyes + 0.25·faceSharp + 0.15·sharp + 0.10·exposure + 0.10·aesthetic`; without `0.50·sharp + 0.25·exposure + 0.25·aesthetic`. `sharp`/`faceSharp` are min-max normalised log-Laplacian within the group; `eyes` ∈[0,1] = min over faces of (1 − mean blink); unknown eyes = 0.5.
- User-facing copy is fixed where quoted below.

## Review Focus

1. **Engine crash on a specific file** (native crash in OpenCV/ONNX): supervisor restarts the engine with that media id in `skip`, the file is recorded `failed`, the run continues. Test in Task 7.
2. **Library changes during analysis** (file trashed/rescanned/edited mid-run): engine must tolerate a vanished row or preview (skip, no crash) and never write analysis for a stale `content_hash`. Test in Task 5.
3. **User decisions vs regrouping**: decisions and manual constraints survive every regroup, strictness change and model bump; a reviewed group that gains a photo returns to the queue. Tests in Tasks 6 and 8.
4. **Huge libraries** (100k photos): candidate-pair generation must not be O(N²) (pHash multi-index buckets, time-sorted windows); regroup of 100k cached analyses completes in seconds. Test in Task 4 (20k synthetic items < 10 s).
5. **Packaged engine missing or broken** (e.g. antivirus quarantines it): app keeps working without CV; Similar shows "Photo analysis isn’t available on this computer." Test in Task 7.

---

## File Structure

```
engine/pyproject.toml, engine/uv.lock, engine/README.md
engine/picx_engine/__init__.py            ENGINE_MODEL_VERSION
engine/picx_engine/__main__.py            CLI entry: --db --cache-dir --models --idle-timeout
engine/picx_engine/imaging.py             load_preview, phash, hamming, sharpness, exposure
engine/picx_engine/models.py              Clip, FaceAnalyzer (YuNet + mesh + blendshapes)
engine/picx_engine/grouping.py            PRESETS, build_groups()
engine/picx_engine/scoring.py             rank_group()
engine/picx_engine/store.py               DB access (sqlite3)
engine/picx_engine/runner.py              Runner: analysis loop, pause/cancel, regroup
engine/picx_engine/server.py              JSON-RPC stdio server, idle timeout, priority
engine/picx_engine/data/prompts.npz       committed prompt embeddings
engine/models/face_landmarks.onnx, face_blendshapes.onnx, NOTICE.md   committed
engine/models/clip_vision_q.onnx, yunet.onnx                            fetched (gitignored)
engine/scripts/fetch_models.py            download + sha256 verify
engine/scripts/convert_mediapipe.py       dev-only, documents the tflite→onnx conversion
engine/scripts/build_prompts.py           dev-only, writes prompts.npz
engine/scripts/build_engine.py            PyInstaller onedir → engine/dist/picx-engine
engine/tests/...                          pytest
scripts/dump-schema.mjs                   writes engine/tests/fixtures/schema.sql from openDb()
src/main/db/schema.ts                     + migration v3
src/main/library/groups.ts                groups/decisions/constraints queries
src/main/engine/rpc.ts                    line-JSON client
src/main/engine/supervisor.ts             spawn/restart/skip/idle, command resolution
src/main/analysis.ts                      AnalysisService: scheduling, activity pause, scopes, status
src/shared/types.ts, api.ts               + group/analysis types and methods
src/renderer/src/components/SimilarView.tsx, GroupReview.tsx, AnalysisStatus.tsx
src/renderer/src/components/Thumb.tsx, TimelineGrid.tsx, SelectionActions.tsx (stacks, group actions)
```

---

### Task 1: Engine scaffold, models and prompts

**Files:** `engine/pyproject.toml`, `engine/picx_engine/__init__.py`, `engine/scripts/{fetch_models,convert_mediapipe,build_prompts}.py`, `engine/models/{face_landmarks.onnx,face_blendshapes.onnx,NOTICE.md}`, `engine/picx_engine/data/prompts.npz`, `.gitignore`, `package.json` scripts
**Test:** `engine/tests/test_models_present.py`

**Interfaces:**
- Produces: `ENGINE_MODEL_VERSION = 1`; `MODEL_FILES = {'clip': 'clip_vision_q.onnx', 'yunet': 'yunet.onnx', 'landmarks': 'face_landmarks.onnx', 'blendshapes': 'face_blendshapes.onnx'}`; `prompts.npz` arrays `aesthetic_pos` [k,512], `aesthetic_neg` [k,512] (L2-normalised). npm scripts `engine:setup` (`uv sync --project engine && uv run --project engine python engine/scripts/fetch_models.py`), `engine:test` (`uv run --project engine pytest engine/tests -q`).
- [ ] **Step 1:** `uv init --package --python 3.12` in `engine/`; deps `numpy`, `opencv-python-headless>=5`, `onnxruntime`; dev group `pytest`, `pyinstaller`, `tokenizers`.
- [ ] **Step 2:** `fetch_models.py` downloads CLIP quantized vision model and YuNet to `engine/models/` and verifies sha256 (pin hashes of the files downloaded during planning). Gitignore those two files.
- [ ] **Step 3:** `convert_mediapipe.py` (dev-only, documents: unzip `face_landmarker.task` float16 v1, `python -m tf2onnx.convert --tflite … --opset 17`). Commit the two converted ONNX files and `NOTICE.md` (Apache-2.0 attribution for MediaPipe, MIT for CLIP/YuNet with source URLs).
- [ ] **Step 4:** `build_prompts.py` (dev-only, downloads text model + tokenizer to a temp dir, pads with token 49407 to 77): `aesthetic_pos` = ["a beautiful, well composed photograph", "a sharp, high quality photo", "a stunning professional photo"]; `aesthetic_neg` = ["a blurry, low quality photo", "a badly composed, poorly lit snapshot", "an accidental photo of nothing"]. Commit `prompts.npz`.
- [ ] **Step 5: Test** `test_models_present.py`: every `MODEL_FILES` entry loads in `onnxruntime.InferenceSession`; `prompts.npz` arrays are [3,512] and unit-norm. Run `npm run engine:test` → PASS. Commit `feat(engine): scaffold, models and prompt embeddings`.

### Task 2: Imaging primitives

**Files:** `engine/picx_engine/imaging.py`; **Test:** `engine/tests/test_imaging.py`

**Interfaces:**
- Produces: `load_preview(path: str) -> np.ndarray | None` (BGR uint8, unicode-safe via `np.fromfile`+`cv2.imdecode`; None on any failure); `phash(img) -> int` (64-bit DCT pHash: gray, resize 32×32 INTER_AREA, DCT, top-left 8×8, bits = coeff > median excluding DC; returned as **signed** int64 for SQLite); `hamming(a: int, b: int) -> int`; `sharpness(gray) -> float` (variance of Laplacian on image resized to max side 1024; returns `log1p(var)`); `exposure(img) -> float` in [0,1] (`1 − clip(2·(lowClip+highClip)) ` blended 50/50 with `1 − |mean−0.5|·2` on luminance; lowClip = fraction ≤ 0.02, highClip = fraction ≥ 0.98).
- [ ] **Step 1: Failing tests:** same image resized ×0.5 → hamming ≤ 4; two unrelated synthetic images (gradient vs checkerboard) → hamming ≥ 20; Gaussian-blurred copy has lower sharpness; black and white images exposure < 0.3, mid-gray noise image > 0.7; `load_preview` on a path with `ảnh 📷` returns an array; on garbage bytes returns None; phash fits in signed int64.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit.

### Task 3: Model wrappers (CLIP, faces & eyes)

**Files:** `engine/picx_engine/models.py`; **Test:** `engine/tests/test_models.py`

**Interfaces:**
- Produces:
  - `class Models: def __init__(self, models_dir: str)`; lazy sessions with `intra_op_num_threads = max(1, cpu_count//2)`.
  - `Models.embed(img) -> np.ndarray` [512] float32 L2-normalised (CLIP preprocessing: shorter side → 224 bicubic, center crop 224, RGB, mean `[0.48145466,0.4578275,0.40821073]`, std `[0.26862954,0.26130258,0.27577711]`, NCHW).
  - `Models.aesthetic(emb) -> float` ∈[0,1]: softmax(100·[max(pos·e), max(neg·e)])[0].
  - `Models.faces(img) -> list[Face]`, `Face = (box: tuple[float,float,float,float], score: float, eyes_open: float | None, sharpness: float)`. YuNet on image scaled to max side 640, score ≥ 0.7, face width ≥ 2 % of image width, at most 8 largest faces. For each: rotate so the YuNet eye points are horizontal, square crop of side 1.5×max(w,h) centred on the box → 256×256 via `warpAffine`, RGB/255, landmarks model; presence = sigmoid(logit) — if < 0.5 then `eyes_open = None`; else blendshapes on landmark subset `SUBSET_146` (copy MediaPipe `kLandmarksSubsetIdxs`) → `eyes_open = 1 − (b[9]+b[10])/2`. `sharpness` = `imaging.sharpness` of the face crop.
- [ ] **Step 1: Failing tests:** `embed` of an image and of its 0.9-scaled copy have cosine ≥ 0.95, an unrelated image < 0.9; `aesthetic` in [0,1]; `faces` on a synthetic gradient returns `[]`; `eyes_from_blendshapes(np.array)` helper maps b[9]=b[10]=0.8 → 0.2. (Real-face accuracy is verified manually in Task 9.)
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit.

### Task 4: Grouping algorithm

**Files:** `engine/picx_engine/grouping.py`; **Test:** `engine/tests/test_grouping.py`

**Interfaces:**
- Produces: `PRESETS: dict[str, Preset]` per Global Constraints; `Item = (id: int, taken_at_ms: int, phash: int, emb: np.ndarray)`; `build_groups(items: list[Item], must: list[tuple[int,int]], cannot: list[tuple[int,int]], preset: Preset) -> list[list[int]]` (each group sorted ids, ≥ 2 members, no id twice).
  Algorithm (decided here):
  1. Union-find. First union all `must` pairs (ignoring ids not in items).
  2. Candidate edges: (a) near-duplicates — split each pHash into 8 bytes; bucket by (byteIndex, byteValue); pairs sharing a bucket with `hamming ≤ preset.phash` (pigeonhole guarantees recall for ≤ 7); weight = 1 − h/64. (b) same scene — items sorted by `taken_at`; for each item compare to following items within `preset.window_s`; edge if cosine ≥ `preset.cos`; weight = cosine.
  3. Sort edges by weight desc; union endpoints unless the merged set would contain a `cannot` pair or exceed 60 members.
- [ ] **Step 1: Failing tests:** identical pHash 3 days apart → grouped; same-scene embeddings 30 s apart grouped under normal, 10 min apart not grouped; cos 0.92 grouped under normal not strict; `cannot (a,b)` keeps them apart even though both match c (c joins the stronger one); `must (a,z)` groups dissimilar items; a 100-item chain of similar items yields groups ≤ 60; 20,000 random items with 500 planted bursts → runs < 10 s and recovers ≥ 95 % of planted pairs.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit.

### Task 5: Scoring and store

**Files:** `engine/picx_engine/scoring.py`, `engine/picx_engine/store.py`, `src/main/db/schema.ts` (migration v3), `scripts/dump-schema.mjs`, `engine/tests/fixtures/schema.sql`; **Test:** `engine/tests/test_scoring.py`, `engine/tests/test_store.py`, `tests/library/schemaDump.test.ts`

**Interfaces:**
- Migration v3 (main):
  ```sql
  CREATE TABLE analysis (media_id INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
    content_hash TEXT NOT NULL, model_version INTEGER NOT NULL, status TEXT NOT NULL CHECK (status IN ('ok','failed')),
    error TEXT, embedding BLOB, phash INTEGER, sharpness REAL, exposure REAL, aesthetic REAL, faces INTEGER,
    eyes_open REAL, face_sharpness REAL, analyzed_at INTEGER NOT NULL);
  CREATE TABLE groups (id INTEGER PRIMARY KEY, created_at INTEGER NOT NULL);
  CREATE TABLE group_members (media_id INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
    group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE, rank INTEGER NOT NULL,
    best INTEGER NOT NULL DEFAULT 0, score REAL NOT NULL, reason TEXT);
  CREATE INDEX group_members_group ON group_members(group_id);
  CREATE TABLE review_decisions (media_id INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
    decision TEXT NOT NULL CHECK (decision IN ('keep','reject','best')), decided_at INTEGER NOT NULL);
  CREATE TABLE group_constraints (media_a INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    media_b INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('must_link','cannot_link')),
    PRIMARY KEY (media_a, media_b), CHECK (media_a < media_b));
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  ```
- `scripts/dump-schema.mjs` (run with `node --experimental-strip-types` or via vitest helper) writes the `sqlite_master` SQL of a fresh `openDb(':memory:')` to `engine/tests/fixtures/schema.sql`; vitest `schemaDump.test.ts` fails when the committed file differs.
- `scoring.rank_group(members: list[Signals]) -> list[tuple[id, rank, best: bool, score, reason]]` with `Signals = (id, sharpness, exposure, aesthetic, faces, eyes_open, face_sharpness)`; weights per Global Constraints; reason = up to two of, in order: `"all eyes open"` (faces > 1, eyes ≥ 0.6) / `"eyes open"` (faces == 1, eyes ≥ 0.6, and some other member has eyes < 0.5), `"sharpest"` (top sharp or faceSharp), `"best exposure"` (top exposure by ≥ 0.05), `"most appealing"` (top aesthetic); fallback `"best overall"`; joined with `"; "`.
- `store.Store(db_path)`: `pending(ids: list[int] | None, full: bool) -> list[Pending(id, content_hash, preview_path)]` (photo, status ok, thumb_state ready; not analysed with current hash+version unless `full`; excludes `status='failed'` with same hash unless `full`); `save_ok(id, hash, signals, emb, phash)` and `save_failed(id, hash, error)` — both no-op if the media row's current `content_hash` ≠ `hash`; `grouping_inputs() -> (items, signals_by_id, must, cannot, preset_name)`; `replace_groups(groups_with_ranks)` in one transaction.
- [ ] **Step 1: Failing tests:** scoring — sharper member wins without faces with reason containing "sharpest"; with faces the open-eyes member wins over a sharper closed-eyes member, reason "eyes open"; single-signal ties are deterministic (lowest id). store — `pending` honours hash/version/full/failed rules; `save_ok` after the media's hash changed writes nothing; a trashed (deleted) media row mid-run → `save_ok` no-op without error; `replace_groups` leaves exactly the new groups. vitest schema-dump test.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit.

### Task 6: Runner and JSON-RPC server

**Files:** `engine/picx_engine/runner.py`, `server.py`, `__main__.py`; **Test:** `engine/tests/test_server.py`

**Interfaces:**
- CLI: `python -m picx_engine --db <file> --cache-dir <dir> --models <dir> [--idle-timeout 60] [--skip 12,34]`.
- Protocol (one JSON object per line). Requests `{"id": n, "method": m, "params": {...}}` → `{"id": n, "result": ...}` or `{"id": n, "error": "..."}`:
  - `analyze {ids: int[] | null, mode: "auto"|"regroup"|"full", foreground: bool}` → `{queued: int}`; jobs run sequentially; a new job for the same scope while one runs is merged.
  - `pause` / `resume` / `cancel` (current and queued jobs) / `status` → `{state: "idle"|"running"|"paused", done, total}` / `shutdown`.
  Events `{"event": ...}`: `progress {phase: "analyzing"|"grouping", done, total, current: id|null}`, `groups {count}`, `idle`, `error {message}`.
- Behaviour: `auto`/`full` analyse pending items (per-item exceptions → `save_failed`), emitting `progress` with `current` **before** each item; then always regroup (`grouping` phase) and emit `groups`. `regroup` skips analysis. Background jobs set below-normal priority (`os.nice(10)` / `SetPriorityClass(BELOW_NORMAL_PRIORITY_CLASS)`), foreground restores normal. Models are loaded lazily per job and released when idle. After `idle-timeout` seconds with no job, emit `idle` and exit 0. `--skip` ids are recorded `failed` with error `"engine crashed on this file"` at startup.
- [ ] **Step 1: Failing tests** (spawn `python -m picx_engine` via subprocess with a temp DB built from `fixtures/schema.sql`, 4 previews: 3 near-identical, 1 different): `analyze auto` → progress events then `groups {count: 1}`, group has 3 members and one best; `status` while paused reports `paused` and done stops increasing; `cancel` stops; `--skip` marks failed; `--idle-timeout 1` exits 0 after `idle`; malformed JSON line → `error` event, server keeps running.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit.

### Task 7: Engine supervisor and RPC client (main)

**Files:** `src/main/engine/rpc.ts`, `src/main/engine/supervisor.ts`; **Test:** `tests/engine/supervisor.test.ts`, `tests/engine/fake-engine.mjs`

**Interfaces:**
- `class RpcClient { constructor(proc: ChildProcess); call<T>(method, params?): Promise<T>; on('event', (e) => void); on('exit', (code) => void) }` (line-buffered stdout parsing; stderr captured to a ring buffer of 200 lines for diagnostics).
- `resolveEngineCommand(opts: {packaged: boolean, resourcesPath: string, appPath: string, env}): {cmd: string, args: string[]} | null` — env `PICX_ENGINE_CMD` (JSON array) wins; packaged → `<resources>/engine/picx-engine[.exe]` with `--models <resources>/engine-models`; dev → `uv run --project <appPath>/engine python -m picx_engine --models <appPath>/engine/models`; null when the packaged binary is missing.
- `class EngineSupervisor extends EventEmitter { constructor(opts: {command, dbPath, cacheDir}); ensure(): Promise<RpcClient | null>; call(method, params); available: boolean }` — spawns on demand; tracks the last `progress.current`; on non-zero exit while a job was running adds that id to `skip`, restarts (backoff 1 s, 5 s, 30 s; after 3 crashes within 2 min marks `available = false` and emits `'unavailable'`) and re-issues the interrupted `analyze` request; emits `'event'` for engine events.
- [ ] **Step 1: Failing tests** with `fake-engine.mjs` (node script speaking the protocol; env `FAKE_CRASH_ON=<id>` exits 139 when about to process that id): calls round-trip; crash on id 5 → restart with `--skip 5` and the run completes; three quick crashes → `unavailable`; `resolveEngineCommand` returns null when the packaged binary is absent and honours `PICX_ENGINE_CMD`.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit.

### Task 8: Groups, decisions and constraints (main) + analysis service + IPC

**Files:** `src/main/library/groups.ts`, `src/main/analysis.ts`, `src/main/library/media.ts` (stacks), `src/shared/{types,api}.ts`, `src/main/ipc.ts`, `src/main/index.ts`, `src/preload/index.ts`; **Test:** `tests/library/groups.test.ts`, `tests/main/analysis.test.ts`

**Interfaces:**
- Types: `GroupSummary {id, size, bestId, coverIds: number[] /*≤4*/, takenAt, needsReview: boolean, edited: boolean}`; `GroupMember {item: MediaItem, rank, score, reason: string|null, isBest: boolean, decision: 'keep'|'reject'|'best'|null, isNew: boolean}`; `GroupDetail {id, members: GroupMember[], edited: boolean}`; `Strictness = 'strict'|'normal'|'loose'`; `AnalysisScope = {kind:'library'} | {kind:'folder', id} | {kind:'album', id} | {kind:'ids', ids} | {kind:'group', id}`; `AnalysisStatus {available: boolean, state: 'idle'|'running'|'paused', phase: 'analyzing'|'grouping'|null, done, total, foreground: boolean}`. `MediaItem` gains `groupId: number|null`, `groupSize: number`. `MediaQuery` gains `stacks?: boolean`.
- `groups.ts`: effective best per group = member with decision `best` (latest `decided_at`) else engine `best=1`; reason for a user pick = `"Your pick"`. `listGroups(db, {needsReview?: boolean}, offset, limit): GroupSummary[]` ordered by `takenAt desc`; `countGroups`; `getGroup(db, id): GroupDetail | null` (members ordered: effective best first, then rank); `needsReview` = some member has no decision; `isNew` = member has no decision while another member has one. `setDecision(db, ids, decision | null)` — `best` clears other `best` decisions in the same group and sets the others' missing decisions to nothing; `reject` also sets `flag='reject'`; `keep`/`best` reset `flag` from `reject` to `none`. `groupTogether(db, ids)` (must_link chain over sorted ids, removing opposing cannot_link) covers create, add-to and merge; `removeFromGroup(db, mediaId, groupId)` (cannot_link to each remaining member, removing opposing must_link); `ungroup(db, groupId)` (cannot_link all pairs); `resetGroup(db, groupId)` (delete constraints touching members); `edited` = any constraint touches a member. `getStrictness/setStrictness`. `listMedia/countMedia/timeline` with `stacks: true` hide group members that are not the effective best; the best carries `groupId`/`groupSize`.
- `analysis.ts`: `class AnalysisService` — `start()`, `analyze(scope, mode, foreground = true)`, `pause()`, `resume()`, `cancel()`, `reportActivity()` (background jobs pause during activity and resume after 3 s quiet), `status`, events `'status'`, `'groupsChanged'`. Auto: after the thumb queue drains with new ready photos, and 10 s after launch, issue a background `auto` analyze for the library. Scopes resolve to id lists in main (`group` → current members). Constraint edits and strictness changes trigger a foreground `regroup`.
- IPC additions (`PicxApi`): `listGroups(filter, offset, limit)`, `countGroups(filter)`, `getGroup(id)`, `setDecision(ids, decision|null)`, `groupTogether(ids)`, `removeFromGroup(mediaId, groupId)`, `ungroup(groupId)`, `resetGroup(groupId)`, `getStrictness()`, `setStrictness(s)`, `analyze(scope, mode)`, `pauseAnalysis()`, `resumeAnalysis()`, `cancelAnalysis()`, `getAnalysisStatus()`, `reportActivity()`, events `onAnalysisStatus(cb)`, `onGroupsChanged(cb)`.
- [ ] **Step 1: Failing tests** (`groups.test.ts`, inserting engine tables directly): effective best follows a user `best` decision and reason "Your pick"; `setDecision best` on one member clears another's `best`; reject sets flag; stacks hide non-best members and `countMedia` drops accordingly; `needsReview` toggles when all members decided; a new member (no decision) makes a reviewed group need review and is `isNew`; `groupTogether` / `removeFromGroup` / `ungroup` / `resetGroup` write the expected constraint rows and flip `edited`; decisions survive deleting and recreating `groups`/`group_members` (simulated regroup). `analysis.test.ts` with a fake supervisor: activity pauses a background job and resumes after 3 s (fake timers); foreground jobs ignore activity; scope `folder` sends that folder's photo ids; strictness change sends `regroup`.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit.

### Task 9: Similar review UI, stacks, status

**Files:** `src/renderer/src/components/{SimilarView,GroupReview,AnalysisStatus}.tsx`, `Thumb.tsx`, `TimelineGrid.tsx`, `SelectionActions.tsx`, `Sidebar.tsx`, `StatusBar.tsx`, `LibraryView.tsx`, `store.ts`, `assets/main.css`

**Interfaces / copy:**
- Sidebar "Similar" enabled, with a count badge of groups needing review.
- SimilarView toolbar: title "Similar photos", segmented control **Strict / Normal / Loose**, "Analyse now ▾" (Library — Regroup only / Full re-analysis), "Move N rejected to trash" (all media with decision `reject`, via TrashDialog), filter toggle "To review / All groups". Empty states: no analysis yet → "Analysing your photos… groups will appear here as they’re found."; engine unavailable → "Photo analysis isn’t available on this computer."; nothing to review → "All caught up. No similar photos left to review."
- GroupReview (one group at a time; list of group cards on the left): members side by side; best has a green outline and the reason text ("Best pick · sharpest; eyes open"); new members show a "New" badge; each member shows its decision chip. Keys: ←/→ focus member, `K` keep, `X` reject, `B` make best, `Enter` open in viewer, `N` / `Space` next group, `A` accept (best → best, others without a decision → reject). Buttons: "Remove from group", "Ungroup", "Reset to automatic" (only when `edited`), "Analyse group again".
- Grid: stack badge `▣ n` on tiles with `groupSize > 1`; clicking the badge opens that group in Similar. Library/Folder/Album queries pass `stacks: true`.
- SelectionActions: "Group together" (≥ 2 selected) and "Analyse selection".
- StatusBar: analysis segment "Analysing photos… 3,200 / 10,000" with pause ⏸ / resume ▶ / cancel ✕ buttons; "Grouping…" during the grouping phase.
- Renderer reports activity (`reportActivity`, throttled to 1/s) on grid scroll, viewer navigation and key presses.
- [ ] **Step 1:** Implement. **Step 2:** `npm run build` green. **Step 3:** Manual check with the sample faces folder (closed vs open eye shots duplicated with slight crops/blur): the open-eyes shot is the best pick with reason containing "eyes open"; keyboard flow K/X/B/A/N works; strictness change regroups; trash-rejected dialog lists the right count (cancel it). Commit.

### Task 10: Packaging, CI and e2e

**Files:** `engine/scripts/build_engine.py`, `electron-builder.yml`, `.github/workflows/build.yml`, `THIRD_PARTY_LICENSES.md`, `e2e/similar.spec.ts`

- [ ] **Step 1:** `build_engine.py`: PyInstaller `--onedir --name picx-engine --collect-binaries onnxruntime` with `picx_engine/__main__.py`; output `engine/dist/picx-engine/`. electron-builder `extraResources`: `engine/dist/picx-engine → engine`, `engine/models → engine-models` (only the four `.onnx` + NOTICE).
- [ ] **Step 2:** CI: `astral-sh/setup-uv`, `npm run engine:setup`, `npm run engine:test`, `uv run --project engine python engine/scripts/build_engine.py` before `electron-builder`.
- [ ] **Step 3:** `THIRD_PARTY_LICENSES.md` adds Python deps (numpy BSD-3, opencv Apache-2.0, onnxruntime MIT) and the models (CLIP MIT, YuNet MIT, MediaPipe Apache-2.0).
- [ ] **Step 4: e2e** `similar.spec.ts` (dev engine via uv): folder with 3 near-identical photos (one blurred) + 1 different + 1 near-duplicate pair → after analysis Similar shows 2 groups; the sharp one is best with "sharpest"; library grid shows 3 tiles fewer than files and a `▣ 3` badge; `X` on a member then `N`; reviewed group leaves "To review"; "Group together" on two unrelated photos creates a group with "edited"; strictness Strict → regroup completes.
- [ ] **Step 5:** `npm run dist` on macOS; install; Similar works from the packaged app (packaged engine + models). Commit.
