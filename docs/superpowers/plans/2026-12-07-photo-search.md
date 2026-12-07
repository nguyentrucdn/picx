# Photo Search and Topic Collections (stage 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Search photos by what is in them, and gather them into topic collections that fill themselves.

**Architecture:** The Python engine gains CLIP's text encoder and compares words with the image embeddings already stored. It answers `search`/`embed` on its request thread and writes `collection_items`. Main keeps search results in a temp table so every existing query (list, count, timeline, position) sees them; the renderer adds search sections and a Collections screen.

**Tech Stack:** Python 3.12, onnxruntime, numpy, tokenizers; Electron, TypeScript, node:sqlite, React, zustand; pytest, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-07-photo-search-design.md` (stage 1; People is a later plan)

## Global Constraints

- Nothing leaves the computer; no file is deleted or moved. Works on macOS arm64/x64, Windows, Linux.
- `ENGINE_MODEL_VERSION` stays 1; no photo is re-analyzed.
- A missing or broken text model never stops analysis: not in `preload()`, `MODEL_FILES` (engine) or `MODEL_FILES` (supervisor).
- Main owns the schema. The engine writes `collection_items` and inserts missing topics; never `collection_excluded`, nor an existing `name`/`hidden`.
- Content search needs 3 characters or more. A topic shows at 5 photos or more; saved searches always.
- Permissive licenses only. Quality-check photos are never shipped or committed.
- Branch `photo-search`; end commit messages with the attribution line. Don't push or merge without the user's go-ahead.

## Review Focus

1. A photo that fits several topics (a cake at a birthday) is in all of them. → Task 2
2. Odd search text (emoji, accents, only spaces, `%`, a pasted page over 77 tokens) gives results or none, never an error. → Tasks 1, 4
3. Content results arriving after the viewer opened, or after the words changed, never switch the photo on screen or show the old words' results. → Task 6
4. Photos trashed, missing or replaced since a search or refresh don't appear as matches. → Tasks 3, 4
5. A search while analysis is paused or running, or just as the idle engine exits, still answers. → Tasks 3, 4

---

### Task 1: Text encoder in the engine

**Files:**
- Create: `engine/src/picx_engine/text.py`, `engine/tests/test_text.py`
- Modify: `engine/scripts/fetch_models.py`, `engine/scripts/build_prompts.py`, `engine/pyproject.toml`, `engine/uv.lock`, `engine/models/NOTICE.md`, `THIRD_PARTY_LICENSES.md`, `.gitignore`, `electron-builder.yml`, `engine/tests/test_models_present.py`, `engine/tests/test_server.py`

**Interfaces:**
- Produces: `TEXT_FILES = {"model": "clip_text_q.onnx", "tokenizer": "clip_tokenizer.json"}`; `class TextEncoder(models_dir: str)` with `embed(texts: list[str]) -> np.ndarray` ([n, 512] float32, L2-normalised; loads on first use; raises `TextUnavailable` if files are missing or broken).

- [ ] **Step 1:** Steady the known flaky test: in `test_cancel_stops_the_job` replace `time.sleep(1.0)` and the state assertion with polling `status` every 0.1 s, up to 30 s, until `idle`. Run it; PASS. Commit `test: wait for a cancelled job to stop`.
- [ ] **Step 2:** Write failing tests in `test_text.py`:
  - `test_words_match_their_photo`: `e = embed(["a photo of a dog", "a photo of a puppy", "a photo of a bridge"])`; `e.shape == (3, 512)`, norms ≈ 1, `e[0] @ e[1] > e[0] @ e[2]`.
  - `test_odd_text_embeds`: `["🎂", "bãi biển", "%", "word " * 500]` all finite; no exception.
  - `test_long_text_keeps_its_end_marker`: the token ids built for `"word " * 500` have length 77 and end in 49407.
  - `test_missing_files_raise_text_unavailable` (empty dir).
- [ ] **Step 3:** `uv run --project engine pytest engine/tests/test_text.py -q` → FAIL (no module).
- [ ] **Step 4:** Implement. Add both files to `fetch_models.py` (URLs as in `build_prompts.py`; pin SHA-256 of the downloads). Move `tokenizers` to runtime dependencies. `build_prompts.py` uses `TextEncoder` (its `prompts.npz` output must stay byte-equal in values: `np.allclose`).
- [ ] **Step 5:** Packaging: gitignore both files; `electron-builder.yml` engine-models filter adds `clip_tokenizer.json` (today only `*.onnx` is copied); licenses: CLIP MIT, tokenizers Apache-2.0.
- [ ] **Step 6:** `npm run engine:setup && npm run engine:test` → all pass. Commit `feat(engine): embed search text`.

### Task 2: Matching, topics, and the quality check

**Files:**
- Create: `engine/src/picx_engine/matching.py`, `engine/src/picx_engine/data/topics.json`, `engine/src/picx_engine/data/topics.npz` (generated), `engine/src/picx_engine/data/bank.npz` (generated), `engine/scripts/build_topics.py`, `engine/scripts/eval_topics.py`, `engine/tests/test_matching.py`, `docs/topic-quality.md`

**Interfaces:**
- Consumes: `TextEncoder.embed`.
- Produces: `class Topic(NamedTuple): key: str; name: str; vec: np.ndarray`; `topics() -> list[Topic]`; `query_vec(text: str, enc: TextEncoder) -> np.ndarray` (embeds `f"a photo of {text}"`); `match(images: np.ndarray, q: np.ndarray) -> np.ndarray` (score per image: z against the bank); `MATCH_MIN: float`.

`match`: `ref = bank @ q; return (images @ q - ref.mean()) / ref.std()`. A match is `score >= MATCH_MIN`.

- [ ] **Step 1:** Failing tests: `test_a_photo_can_match_several_topics` (an image vector = normalised sum of two topics' vectors plus the bank mean scores ≥ `MATCH_MIN` for both); `test_score_ignores_a_querys_overall_level` (adding a constant direction shared by bank and images leaves scores unchanged, `atol=1e-4`); `test_there_are_at_most_40_topics_with_unique_keys_and_names`; `test_no_images_gives_no_scores` (shape (0,)).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** `topics.json`: the spec's 40 names in its order, each `{key, name, prompts: [2–4 "a photo of …"]}`; a topic's vector is the normalised mean of its prompts. `build_topics.py` writes `topics.npz`.
- [ ] **Step 4:** `eval_topics.py --cache DIR`: from Open Images V7 validation (images CC BY 2.0), download at most 4,000 images: up to 60 human-verified positives for each topic that has a class, and the rest at random. Embed with `Models.embed`. Use 1,000 of the random images (float16) as `bank.npz`; **the rest only for scoring**. Print per topic: matches, precision, recall, at several limits.
- [ ] **Step 5:** Pick `MATCH_MIN` as the lowest limit with at least 90 % precision overall; below 90 % for one topic → reword prompts, then drop the topic. Unverified matches, and topics with no class: judge from contact sheets of these public images (never the user's photos). Record per-topic numbers, dropped topics and limits of the method in `docs/topic-quality.md`.
- [ ] **Step 6:** Run tests → PASS. Commit `feat(engine): match photos to words and topics`.

### Task 3: Collections in the database and engine

**Files:**
- Create: `engine/src/picx_engine/collections.py`, `engine/tests/test_collections.py`
- Modify: `src/main/db/schema.ts`, `engine/tests/fixtures/schema.sql` (via `UPDATE_SCHEMA=1`), `tests/library/schemaDump.test.ts`, `engine/src/picx_engine/{store,runner,server}.py`, `engine/tests/test_server.py`

**Interfaces:**
- Consumes: `topics()`, `match`, `MATCH_MIN`, `query_vec`, `TextEncoder`, `TextUnavailable`.
- Produces (schema): `collections(id PK, kind CHECK IN ('topic','search'), key TEXT UNIQUE, name TEXT NOT NULL, query TEXT, embedding BLOB, hidden INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`; `collection_items(collection_id, media_id, score REAL NOT NULL, PK both)`; `collection_excluded(collection_id, media_id, PK both)`; both cascade from `collections` and `media`; index on each `media_id`.
- Produces (RPC): `search {text} → {hits: [[id, score], …], unanalyzed: int}` best first; `embed {text} → {embedding: base64 of 512 float32 LE}`; `refresh_collections {} → {}`. `TextUnavailable` is an RPC error starting `TextUnavailable`.
- Produces (Python): `Store.embeddings() -> tuple[np.ndarray, np.ndarray]` (ids, matrix; only `status='ok'` analysis with the current content hash and version, photos not missing); `refresh(store: Store) -> None`.

- [ ] **Step 1:** Failing tests.
  - vitest: migrating a library of the previous version keeps its media and adds three empty tables; deleting a photo removes its rows in both tables. (Fix the existing "upgrading" test, which assumes the *last* migration is the companions one, and the `[3-9]` version pattern if needed.)
  - pytest `test_collections.py`: refresh adds topics and items ≥ `MATCH_MIN`; a renamed and hidden topic stays so; `collection_excluded` is untouched; a saved search (embedding) fills; a photo whose file changed since analysis, or is missing, is left out; a dropped topic's items are cleared; a second refresh gives the same rows.
  - pytest `test_server.py`: `search` returns hits with the right photo first (stored embedding = the query's own vector); answers while paused and while a job runs; a missing text model gives an error *and* `analyze` still works; `refresh_collections` works without the text model; a request resets the idle clock (`--idle-timeout 2`, a `status` each second for 4 s → still running).
- [ ] **Step 2:** Run both → FAIL.
- [ ] **Step 3:** Implement. `search`, `embed`, `refresh_collections` run on the request thread with `count_store` under `_count_lock`; cache the matrix keyed on `(count(*), max(analyzed_at))` plus current ids. `_regroup` calls `refresh(self.store)` *before* emitting `groups`; a refresh failure is logged to stderr and never fails the regroup. Replace items in one `BEGIN IMMEDIATE`, guarded by `WHERE EXISTS` like `replace_groups`.
- [ ] **Step 4:** Speed test `test_50k_photos_search_under_a_second` (random embeddings, warm cache, matching only). Run all → PASS. Commit `feat(engine): search and collections`.

### Task 4: Content search in main

**Files:**
- Create: `src/main/library/search.ts`, `src/main/contentSearch.ts`, `tests/library/contentSearch.test.ts`, `tests/main/contentSearch.test.ts`
- Modify: `src/main/library/media.ts`, `src/shared/types.ts`, `src/shared/api.ts`, `src/main/ipc.ts`, `src/main/index.ts`, `tests/engine/fake-engine.mjs`

**Interfaces:**
- Consumes: RPC `search`, `embed`, `refresh_collections`.
- Produces: `MediaQuery.search?: number` (a result set), `MediaQuery.collectionId?: number`, `MediaQuery.removedFrom?: number`; `TimelineBucket.label?: string`; `saveHits(db, hits: [number, number][]): number` (temp table `search_hits(token, media_id, score)`, newest 20 sets kept); `class ContentSearch(db, sup)` with `search(text): Promise<{ token: number | null; unanalyzed: number }>` (null = unavailable), `embed(text): Promise<Buffer>`, `refresh(): Promise<void>`; API `searchContent(text)` with the same result as `search`.

Query rules: with `text` and `search`, an item matches by name *or* by hit. Order: name matches by `sort`, then hits by score descending, id. `timeline` then returns up to two buckets, `{key:'name', label:'Name matches (n)'}` and `{key:'content', label:'Looks like “text” (n)'}`, in place of months. With `stacks`, "matches" (name, hit, collection) means any non-missing member of the item's group matches, and its score is the best among them. `collectionId`: in `collection_items` and not in `collection_excluded`. `removedFrom`: in `collection_excluded`. Every other filter applies as today.

- [ ] **Step 1:** Failing tests (library): sections, order and counts agree across `listMedia`, `countMedia`, `timeline`, `mediaPosition`; a photo in both is once, under names; `kind: 'video'` gives no content matches; folder, album and collection narrow both; in an album the sections replace album order; stacked: a best pick that doesn't match stands for a member that does; a missing photo never appears; text `50%_` is literal; an unknown token acts as no hits.
- [ ] **Step 2:** Failing tests (main, extended fake engine): engine exits on the first `search` → retried once, then answers; exits twice → `token: null`; those exits don't make `EngineSupervisor.available` false; `TextUnavailable` → `token: null`; blank or under-3-character text never calls the engine.
- [ ] **Step 3:** Run → FAIL. Implement; run `npm test` → PASS.
- [ ] **Step 4:** Commit `feat: search photos by content (main)`.

### Task 5: Collections in main

**Files:**
- Create: `src/main/library/collections.ts`, `tests/library/collections.test.ts`
- Modify: `src/main/library/merge.ts`, `tests/library/merge.test.ts`, `src/shared/{types,api}.ts`, `src/main/ipc.ts`, `src/renderer/src/store.ts` (`errorText`)

**Interfaces:**
- Produces: `interface Collection { id: number; kind: 'topic' | 'search'; name: string; count: number; removed: number; coverId: number | null; hidden: boolean }`; API `listCollections(): Promise<Collection[]>`, `saveSearch(text, name): Promise<Collection>`, `renameCollection(id, name)`, `setCollectionHidden(id, hidden)`, `deleteCollection(id)`, `excludeFromCollection(id, mediaIds, wholeGroups: boolean)`, `putBackInCollection(id, mediaIds)`, `refreshCollections()` — the rest `Promise<void>`. Error `PICX_COLLECTION_EXISTS` → "You already have a collection for those words."

- [ ] **Step 1:** Failing tests: the list is biggest first, counts skip excluded and missing photos, the cover is the highest score; a visible topic under 5 is left out (but listed if hidden); exclude takes it out of list, count and cover, and put back restores it; `wholeGroups` excludes every group member; rename keeps query and embedding, and refuses an empty name; deleting a topic is refused; deleting a saved search keeps all media rows; saving "Cake " after "cake" is refused; `mergeUserData` moves exclusions (both-excluded too).
- [ ] **Step 2:** Run → FAIL. Implement; `saveSearch` = embed, insert, refresh. Mutations call `svc.changed()`. Run `npm test` → PASS.
- [ ] **Step 3:** Commit `feat: collections (main)`.

### Task 6: Search on screen

**Files:**
- Create: `e2e/search.spec.ts`
- Modify: `src/renderer/src/components/{SearchBar,LibraryView,TimelineGrid}.tsx`, `src/renderer/src/lib/layout.ts`, `src/renderer/src/store.ts`, stylesheet, `tests/renderer/layout.test.ts`

**Interfaces:**
- Consumes: `searchContent`, `saveSearch`, `TimelineBucket.label`.
- Produces: store `setSearch(token: number | undefined): void` (keeps the selection); changing `text` through `setQuery` clears `search`; `TimelineGrid` prop `headerExtra?: (key: string) => React.ReactNode`.

- [ ] **Step 1:** Failing tests: vitest, `buildRows` uses `label` when present. e2e, with the real engine and drawn images whose `analysis.embedding` rows the test sets to the text vectors of "dog" / "beach" (via `embed`): typing `beach` shows the `Looks like “beach” (1)` heading and that tile; a file named `beach.jpg` is under Name matches; a content result that arrives while the viewer is open leaves the photo on screen unchanged, and shows after closing; typing `beach` then at once `dog` ends with dog results only; with `PICX_ENGINE_CMD` set to a failing command, name search works and "Content search isn't available." shows.
- [ ] **Step 2:** Run → FAIL. Implement: `LibraryView` runs `searchContent` when trimmed `text` has ≥ 3 characters, again on `useGroupsVersion`; ignores superseded answers; holds the token back while `viewerIndex != null`. Headers show in albums too while `search` is set. Placeholder, notices and **Save as collection** (inline name form, suggested name = the words) as in the spec.
- [ ] **Step 3:** `npm run build && npx playwright test e2e/search.spec.ts` → PASS. Commit `feat: search photos by content`.

### Task 7: Collections on screen

**Files:**
- Create: `src/renderer/src/components/CollectionsView.tsx`, `e2e/collections.spec.ts`
- Modify: `src/renderer/src/{App.tsx,store.ts}`, `components/{Sidebar,SelectionActions,LibraryView,Viewer}.tsx`, stylesheet

**Interfaces:**
- Consumes: everything from Task 5. Produces: `View` gains `'collections'`.

- [ ] **Step 1:** Failing e2e: search → Save as collection → its card shows in Collections → open → select → **Not in this collection** → the tile goes, the file is still on disk → restart the app → still gone → **Removed photos (1)** → **Put back** → returns. Also: rename; hide and **Show hidden (1)**; a topic card has no delete; a 5-photo topic shows with automatic analysis off; from the viewer, **Not in this collection** shows only for photos in that collection (the viewer walks the folder); with grouping on, removing the stack removes all its photos.
- [ ] **Step 2:** Run → FAIL. Implement, following `AlbumsView`. Sidebar item "Collections" below Albums. Opening the screen calls `refreshCollections()`. Viewer membership: `mediaPosition({ sort, collectionId }, id) >= 0`. Empty state: "No collections yet. They appear as picx analyzes your photos."
- [ ] **Step 3:** Run both new specs → PASS. Commit `feat: topic collections`.

### Task 8: Package and hand over

**Files:**
- Modify: `scripts/check-packaged-app.mjs`, `README.md`

- [ ] **Step 1:** Extend the packaged check: start the bundled engine on a throwaway database, send `embed {text: "beach"}`, expect a 512-float answer (fails if `tokenizers`, the text model or the tokenizer file is not bundled).
- [ ] **Step 2:** Full run: `npm run engine:test && npm test && npm run build && npx playwright test` → all pass. Package to `dist-next/v7`; the packaged check passes; note the size difference from v6.
- [ ] **Step 3:** Commit. Ask the user to look through their own collections, with the spec's caveats and `docs/topic-quality.md` results. **Wait for their OK before merging or pushing.**
