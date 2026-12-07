# Search by content, and collections of topics and people — design

Status: approved 2026-12-07 (matching rule corrected while planning). Items marked **(call)** are Claude's proposals; the rest was agreed in conversation.

## Intent

Find photos by what is in them ("beach", "flower") without naming or tagging files, and have picx gather photos of
the same topic by itself, based on the analysis it already does.

**Goals**
- Type any English words; see photos that look like them.
- Ready-made topic collections that fill themselves and take in new photos as they are analyzed.
- Save any search as a collection.
- One collection per person, from the faces in photos. A photo can be in any number of collections.

**Two stages, built in order:** (1) search and topics, usable on its own; (2) people.

**Non-goals:** other languages; videos (not analyzed); knowing anyone’s name unless the user types it; reading text in photos; topics
discovered by clustering; content search of photos still on a phone.

**It fails if** photos leave the computer, if search or topics need photos re-analyzed, if collections are full of wrong
photos, or if any of this deletes or moves a file.

## Constraints

- Runs locally, on macOS (Apple Silicon and Intel), Windows and Linux. About 64 MB added for search, 39 MB for people.
- Uses the CLIP ViT-B/32 image embeddings already in `analysis.embedding`. `ENGINE_MODEL_VERSION` stays 1;
  faces get their own version, so adding people doesn’t redo the rest of the analysis.
- Main owns the database schema. The engine keeps answering while a job runs or is paused.

## Approaches

1. **Ship CLIP's text encoder (chosen).** Any words can be searched and saved. 64 MB.
2. Fixed word list embedded at build time. Nearly free, but only listed words work, so "save any search" is lost.
3. A larger model. Probably more accurate, but much bigger, and every photo must be analyzed again.

For topics: a ready-made list plus saved searches (chosen) over clusters, whose names are odd and contents shift.

### Evidence (the user's library, scores only: 80 photos, all with embeddings)

Text encoder: 0.19 s to load, 0.017 s per query. A fixed cosine cutoff does not work: at 0.24 "a baby" matched 28
photos and "a dog" none. Softmax against 24 other topics at 0.5 gave baby 11, beach 5, birthday party 5. Nobody has
yet checked whether those matches are *right*.

## What the user sees

### Search
- The existing box; placeholder "Search photos by content, name, folder, camera".
- Two sections: **Name matches (n)**, in the chosen date order, then **Looks like "…" (n)**, best first. An empty
  section is not shown. A photo in both appears once, under names.
- Filters, and the current folder, album or collection, narrow both sections.
- Name matches appear at once; content matches follow. Content search needs 3 characters or more **(call)**.
- If content search can't run, name search still works, with one line: "Content search isn't available."
  If some photos aren't analyzed yet: "N photos not analyzed yet." **(call)**
- **Save as collection** beside the content heading; suggested name = the words. It saves the *words*, over the whole
  library: filters, the current folder and name matches are not part of it **(call)**. The same words twice are
  refused, ignoring case.

### Collections (new sidebar item, below Albums)
- Cards like Albums: cover (highest-scoring photo), name, count. Biggest first **(call)**.
- A ready-made topic shows once it has 5 photos. Saved searches always show.
- A collection opens as the normal grid, by month. A photo can be in several.
- **Not in this collection** (selection toolbar and viewer): takes the photo out of that collection for good; the
  file is untouched. **Removed photos (n)** inside the collection lists them, with **Put back** **(call)**.
- **Rename** changes only the name. **Hide** any collection; **Show hidden (n)** brings it back. Only saved searches
  can be deleted; that deletes no photos **(call)**.

### With "Group similar photos" on **(call)**
One photo stands for its group. The best pick is shown if *any* photo of its group matches, so a match never vanishes
behind a best pick that doesn't. "Not in this collection" then takes out the whole group. Counts on cards, and the
5-photo minimum, count every photo.

### Ready-made topics **(call)**
Beach, Mountains, Lakes & rivers, Waterfalls, Forest, Snow, Sunsets, Fireworks, Flowers, Plants & gardens, Dogs,
Cats, Birds, Wild animals, Sea life, Food, Cakes & desserts, Drinks, Birthdays, Weddings, Christmas, Concerts,
Sports, Swimming, Camping, Cycling, Cars, Trains, Airplanes, Boats, City, Bridges, Landmarks, Rooms & interiors,
Babies, Group photos, Selfies, Art & drawings, Documents, Screenshots. (40)

### People (stage 2)

- The Collections screen has two parts: **People**, then **Topics** (with saved searches).
- **Off until turned on (call):** picx is a public app and face data is sensitive, so People starts as one card: "Find people in your
  photos. Face data stays on this computer." **[Find people]**. Settings has the same switch.
- Turning it off asks "Keep names and corrections?" **No** erases all face data, names and corrections; **Yes** only
  stops looking and hides People **(call)**. Photos are never touched.
- A person shows once they're in 5 photos, or as soon as they are named **(call)**. Card: their clearest face, name or
  **Add name**, photo count. Named people first, then by count.
- **Name** a person. Giving two people the same name offers to merge them **(call)**.
- **Merge** two or more people. **Not this person** takes the photo out of that person for good; **Removed photos (n)**
  puts it back, as for topics. **Hide** a person; **Show hidden (n)**.
- When unsure, picx makes two groups of one person rather than mixing two people.
- Expected to be weaker: babies and young children, side views, blurry or small faces.
- Typing a name in search also shows that person's photos, in a section **Anna (n)** before name matches **(call)**.
- With "Group similar photos" on, the same rules as topics.

## How it works

**Engine**
- New files: CLIP text encoder (`text_model_quantized.onnx`) and `tokenizer.json`, fetched with pinned SHA-256.
  `tokenizers` becomes a runtime dependency. They load on first search and are *not* in `preload()` or the
  supervisor's required-files check, so a missing text model never stops analysis.
- Topic prompts are embedded at build time into `data/`, from one topic list kept in the engine.
- **Matching:** each query is judged on its own, so a photo can match many topics. A photo's similarity to the query is
  compared with how similar a fixed bank of ordinary photos is to the *same* query (how many standard deviations
  above their average); it matches above a set limit. This evens out words that score high or low for every photo.
  (Softmax against other topics, the first idea, would make topics compete for a photo.) The bank is numbers only,
  made from openly licensed photos; it and the limit are tuned as below.
- `search {text}` → `[{id, score}]`, answered on the request thread, so it works during a paused or running job.
  Embeddings are cached in memory and reloaded when the analysis changes. Requests reset the idle-exit clock.
- Collections are recomputed at the end of every regroup and on a `refresh_collections` request. Memberships are replaced in one transaction.

**Database (migration)**
- `collections`: id, kind (`topic`/`search`), key (topics; unique), name, query, embedding (saved searches), hidden, created_at.
- `collection_items`: collection_id, media_id, score. Written by the engine, like groups.
- `collection_excluded`: collection_id, media_id. Written by the app; the engine never touches it.
  `mergeUserData` moves these rows with the photo.
- All cascade on photo or collection deletion. The engine adds missing topics and never overwrites a name or hidden.

**App**
- `MediaQuery` gains `collectionId` and a reference to a search result set kept in main, so paging, counts and the
  viewer's order all agree. A newer search supersedes an older answer.
- If the engine exits as a search arrives, main retries once. Failed searches don't count as analysis crashes.
- Opening Collections sends `refresh_collections`, so it also works with automatic analysis off, for photos already
  analyzed.

**People (stage 2)**
- Approaches: **group faces first, name later (chosen)**; or the user tags a few photos of each person first (more
  work, only chosen people).
- Model: SFace from OpenCV Zoo (Apache-2.0, 39 MB, 99.40 % on its published test), on faces YuNet already finds,
  aligned by YuNet's five points. Optional like the text model: if missing, only People is unavailable.
- `faces`: photo, content hash, box, quality, embedding, version, detected at; one row per face, up to 8 a photo.
  `face_scans` records scanned photos (with zero faces too). Only photos whose analysis found faces are scanned; new
  photos join as they are analyzed. A changed file is scanned again. In the user's library: 54 photos, 78 faces.
- `people`: id, name, hidden. `person_faces`: face → person, with whether the user decided it. `person_excluded`:
  person + photo. Two faces in the same photo are never joined automatically as one person.
- **Grouping:** faces too small, blurry or turned don't start a person, but may join a clear match. New faces join an
  existing person or start a new one; existing people are **never reshuffled**, so ids, names and corrections hold.
  A merge is kept as a must-join, an exclusion as a must-not-join; a photo's re-scan re-applies both by photo.
- Faces, like collections, cascade when a photo leaves the library, and `mergeUserData` moves corrections.

## Checks

- **Matching quality:** a labelled, openly licensed photo set (dev only, not shipped). Target: at least 9 in 10
  photos placed in a ready-made collection are right **(call)**. A topic that can't reach it is dropped and reported.
- **People quality:** on a labelled, openly licensed face set (dev only, not shipped): at least 98 in 100 faces in a person's group
  belong to them, even if that means more split groups **(call)**.
- People tests: naming and corrections survive new photos, re-scan and restart; merge; erase leaves no face rows;
  nothing face-related runs while off; two faces in one photo stay apart.
- The user looks through their own collections before this is merged.
- Speed: results within 1 s for 50,000 photos once the engine is running **(call)**.
- Tests first: matching, exclusions surviving recompute, renames surviving, grouped matches, search during a paused
  job, missing text model, engine exit mid-search, superseded searches, migration of an existing library.
- End to end: search → save → remove a photo → restart → still removed.
- Bundle check on all platforms: the packaged engine answers a search (stage 2: and recognizes a face).

## Left to the builder

Prompt wording, the photo bank and limit (by the quality check), result-set storage, component structure, icons.
