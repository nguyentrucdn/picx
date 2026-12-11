# Find photos by place and by the words in them

## Why

The user mostly uses picx to find photos and to edit them. picx already stored each photo's location, but nothing
used it, and search couldn't find words written in photos. The user approved this scope: place names and text in
photos (English is enough). There is no map, because the user wants finding, not browsing. Keywords and captions are
left out.

## What the user sees

- **Places:** search for a town, region or country ("Hoi An", "Vietnam", "Đà Nẵng" or "da nang"). Matches start
  at the beginning of a word, and accents are ignored. Results appear in their own section, **Taken in “…” (n)**.
  The Info panel shows the place above the coordinates; clicking it searches for the town.
- **Words in photos:** once the text model is downloaded, photos are read in the background, newest first. Search
  finds words from the start of a word, under **Text in photo (n)**. While photos are being read, the search notes
  "Reading the words in photos: N to go". A search with no matches offers the download.
- **Section order:** people, name matches, places, words, then "Looks like" (content).
- **Settings › AI models:** a new **Finding photos** section. Tap to select, depth and fix shake, missing from
  Settings after project 4, are now listed under Finding parts and Tools.

## Decisions (mine, within the approved scope)

- **Place names:** GeoNames towns of 1,000+ people, with regions and countries (CC BY 4.0, credited in
  THIRD_PARTY_LICENSES). They are bundled as `resources/places/places.tsv.gz` (2.2 MB), made by
  `scripts/build-places.mjs`.
- **Choosing the town:** the nearest town, with bigger towns counting as nearer (distance ÷ (1 + 0.5 × (population
  digits − 4))), so a city wins over a district of it. A town within 30 km is named; beyond that only the country;
  beyond 250 km, nothing.
- **When places are named:** in batches of 500, 2 s after launch and whenever new photos finish indexing. A photo
  whose location changes is named again.
- **Text model:** PaddleOCR PP-OCRv4: the multilingual detector (SWHL/RapidOCR) and the English recogniser
  (breezedeus). Both are Apache-2.0, about 12 MB together, downloaded from their publishers. Catalog entries can now
  have an `extra` second file, downloaded and checked like the first; the model is ready only when both are there.
- **Reading:** lines are taken as upright boxes, and tilted or vertical text isn't read. Lines with no letter or digit
  are dropped. A photo that can't be read is stored with no words, so it isn't retried forever. Reading takes about
  0.2 s a photo on an M1 Pro.
- **Stored words:** `photo_text`, keyed by the photo's `content_hash`, so an edited or replaced file is read again.
- **When reading runs:** with the same "analyse automatically" setting as content analysis. `PICX_AUTO_TEXT=0`
  turns it off for tests.

## Not done

Saved searches and topic collections still match by content only, not by place or words. There is no map. Video
isn't read.
