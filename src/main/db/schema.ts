import type { DatabaseSync } from 'node:sqlite'

/** Text folded for matching place names: lower case, without accents (Đà Nẵng → da nang). */
export function foldText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
}

/** Text used by search: NFC-normalized, lowercased in JS (SQLite lower() is ASCII-only). */
export function searchText(path: string, cameraModel: string | null): string {
  return `${path}\n${cameraModel ?? ''}`.normalize('NFC').toLowerCase()
}

export type Migration = string | ((db: DatabaseSync) => void)

/** Ordered migrations; index + 1 is the resulting PRAGMA user_version. */
export const migrations: Migration[] = [
  `
  CREATE TABLE folders (
    id INTEGER PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
    added_at INTEGER NOT NULL,
    online INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE media (
    id INTEGER PRIMARY KEY,
    folder_id INTEGER NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
    path TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('photo','video')),
    size INTEGER NOT NULL,
    mtime_ms INTEGER NOT NULL,
    content_hash TEXT NOT NULL,
    width INTEGER,
    height INTEGER,
    orientation INTEGER,
    taken_at INTEGER NOT NULL,
    camera_make TEXT,
    camera_model TEXT,
    lat REAL,
    lon REAL,
    duration_ms INTEGER,
    status TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok','offline','missing')),
    thumb_state TEXT NOT NULL DEFAULT 'pending' CHECK (thumb_state IN ('pending','ready','failed','unsupported')),
    rating INTEGER NOT NULL DEFAULT 0 CHECK (rating BETWEEN 0 AND 5),
    flag TEXT NOT NULL DEFAULT 'none' CHECK (flag IN ('none','pick','reject')),
    indexed_at INTEGER NOT NULL
  );
  CREATE INDEX media_taken ON media(taken_at);
  CREATE INDEX media_hash ON media(content_hash, size);
  CREATE INDEX media_folder ON media(folder_id);
  CREATE TABLE companions (
    id INTEGER PRIMARY KEY,
    media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    path TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL CHECK (role IN ('live_video','raw','aae')),
    size INTEGER,
    mtime_ms INTEGER
  );
  CREATE INDEX companions_media ON companions(media_id);
  CREATE TABLE albums (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE album_items (
    album_id INTEGER NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
    media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    PRIMARY KEY (album_id, media_id)
  );
  CREATE TABLE trash_log (
    id INTEGER PRIMARY KEY,
    path TEXT NOT NULL,
    companion_paths TEXT NOT NULL,
    trashed_at INTEGER NOT NULL
  );
  `,
  (db) => {
    db.exec("ALTER TABLE media ADD COLUMN search_text TEXT NOT NULL DEFAULT ''")
    const rows = db.prepare('SELECT id, path, camera_model FROM media').all() as {
      id: number
      path: string
      camera_model: string | null
    }[]
    const upd = db.prepare('UPDATE media SET search_text = ? WHERE id = ?')
    for (const r of rows) upd.run(searchText(r.path, r.camera_model), r.id)
  },
  `
  CREATE TABLE analysis (
    media_id INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
    content_hash TEXT NOT NULL,
    model_version INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('ok','failed')),
    error TEXT,
    embedding BLOB,
    phash INTEGER,
    sharpness REAL,
    exposure REAL,
    aesthetic REAL,
    faces INTEGER,
    eyes_open REAL,
    face_sharpness REAL,
    analyzed_at INTEGER NOT NULL
  );
  CREATE TABLE groups (id INTEGER PRIMARY KEY, created_at INTEGER NOT NULL);
  CREATE TABLE group_members (
    media_id INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
    group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    rank INTEGER NOT NULL,
    best INTEGER NOT NULL DEFAULT 0,
    score REAL NOT NULL,
    reason TEXT
  );
  CREATE INDEX group_members_group ON group_members(group_id);
  CREATE TABLE review_decisions (
    media_id INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
    decision TEXT NOT NULL CHECK (decision IN ('keep','reject','best')),
    decided_at INTEGER NOT NULL
  );
  CREATE TABLE group_constraints (
    media_a INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    media_b INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('must_link','cannot_link')),
    PRIMARY KEY (media_a, media_b),
    CHECK (media_a < media_b)
  );
  CREATE INDEX group_constraints_b ON group_constraints(media_b);
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  -- Effective best per group: the user's latest "best" decision, else the engine's pick. Written by the
  -- engine on every regroup and by the app when the user picks a best; read for stacks and reviews.
  CREATE TABLE group_best (
    group_id INTEGER PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
    media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE
  );
  `,
  `
  CREATE TABLE edits (
    media_id INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
    params TEXT NOT NULL,
    version INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE edit_version_seq (id INTEGER PRIMARY KEY CHECK (id = 1), last INTEGER NOT NULL);
  INSERT INTO edit_version_seq (id, last) VALUES (1, 0);
  `,
  // iPhone edited pairs: the original photo becomes a linked file ('original') of the edited render.
  `
  CREATE TABLE companions_new (
    id INTEGER PRIMARY KEY,
    media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    path TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL CHECK (role IN ('live_video','raw','aae','original')),
    size INTEGER,
    mtime_ms INTEGER
  );
  INSERT INTO companions_new (id, media_id, path, role, size, mtime_ms) SELECT id, media_id, path, role, size, mtime_ms FROM companions;
  DROP TABLE companions;
  ALTER TABLE companions_new RENAME TO companions;
  CREATE INDEX companions_media ON companions(media_id);
  `,
  // Phones: which phone item became which library file, and what the user removed in picx.
  `
  CREATE TABLE phones (
    id INTEGER PRIMARY KEY,
    device_key TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    archive_path TEXT,
    last_seen INTEGER NOT NULL
  );
  CREATE TABLE phone_items (
    id INTEGER PRIMARY KEY,
    phone_id INTEGER NOT NULL REFERENCES phones(id) ON DELETE CASCADE,
    item_key TEXT NOT NULL,
    files TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    media_path TEXT NOT NULL,
    -- identity of the laptop file (the library's content_hash and size): a link holds only while these match
    content_hash TEXT NOT NULL,
    size INTEGER NOT NULL,
    media_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
    state TEXT NOT NULL CHECK (state IN ('copied','linked','removed_in_picx','gone_from_laptop')),
    updated_at INTEGER NOT NULL,
    UNIQUE (phone_id, item_key)
  );
  CREATE INDEX phone_items_media ON phone_items(media_id);
  CREATE INDEX phone_items_path ON phone_items(media_path);
  `,
  // Collections: ready-made topics and saved searches. The engine writes collection_items (and adds topics);
  // collection_excluded holds what the user took out, and only the app writes it.
  `
  CREATE TABLE collections (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('topic','search')),
    key TEXT UNIQUE,
    name TEXT NOT NULL,
    query TEXT,
    embedding BLOB,
    hidden INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE collection_items (
    collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    score REAL NOT NULL,
    PRIMARY KEY (collection_id, media_id)
  );
  CREATE INDEX collection_items_media ON collection_items(media_id);
  CREATE TABLE collection_excluded (
    collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    PRIMARY KEY (collection_id, media_id)
  );
  CREATE INDEX collection_excluded_media ON collection_excluded(media_id);
  `,
  // People: the engine writes faces, scans, and which face is whose, only while the setting find_people is '1'.
  // The app writes names, merges and person_excluded (photos the user took out of a person).
  `
  CREATE TABLE face_scans (
    media_id INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
    content_hash TEXT NOT NULL,
    version INTEGER NOT NULL
  );
  CREATE TABLE faces (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    content_hash TEXT NOT NULL,
    x REAL NOT NULL,
    y REAL NOT NULL,
    w REAL NOT NULL,
    h REAL NOT NULL,
    quality REAL NOT NULL,
    clear INTEGER NOT NULL,
    embedding BLOB NOT NULL
  );
  CREATE INDEX faces_media ON faces(media_id);
  CREATE TABLE people (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT,
    hidden INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE person_faces (
    face_id INTEGER PRIMARY KEY REFERENCES faces(id) ON DELETE CASCADE,
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE
  );
  CREATE INDEX person_faces_person ON person_faces(person_id);
  CREATE TABLE person_excluded (
    person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
    media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    face_id INTEGER REFERENCES faces(id) ON DELETE SET NULL,
    PRIMARY KEY (person_id, media_id)
  );
  CREATE INDEX person_excluded_media ON person_excluded(media_id);
  CREATE INDEX person_excluded_face ON person_excluded(face_id);
  `,
  // Sync to phone, by content: 'existing' was there when its folder was chosen, so isn't sent; 'waiting' was downloaded
  // but not confirmed; 'sent' is on the phone. sha256 is of the bytes sent (a finished copy, for an edited photo).
  `
  CREATE TABLE phone_sent (
    content_hash TEXT NOT NULL,
    size INTEGER NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('existing','waiting','sent')),
    sha256 TEXT,
    tries INTEGER NOT NULL DEFAULT 0,
    sent_at INTEGER,
    PRIMARY KEY (content_hash, size)
  );
  CREATE INDEX phone_sent_sha ON phone_sent(sha256);
  CREATE INDEX phone_items_content ON phone_items(content_hash, size);
  `,
  // Where a photo was taken, named (town, region, country) from its location; NULL until looked up, '' for nowhere
  // named. place_search: the same, folded for search (lower case, no accents). photo_text: words read in a photo by
  // the text model, for the photo's contents at the time (content_hash), lower case, one line per line of text.
  `
  ALTER TABLE media ADD COLUMN place TEXT;
  ALTER TABLE media ADD COLUMN place_search TEXT;
  CREATE TABLE photo_text (
    media_id INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
    content_hash TEXT NOT NULL,
    text TEXT NOT NULL,
    read_at INTEGER NOT NULL
  );
  `,
  // Bulk undo: each photo's edits before the last bulk change (params NULL: it had none), and the edit version that
  // change saved (a photo edited since is left alone). One run is kept. photo_text.boxes: where the text lines are,
  // JSON [{x, y, w, h}] in 0–1 of the photo; NULL when read before boxes were kept.
  `
  CREATE TABLE bulk_undo (
    media_id INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
    params TEXT,
    version_after INTEGER NOT NULL,
    label TEXT NOT NULL,
    made_at INTEGER NOT NULL
  );
  ALTER TABLE photo_text ADD COLUMN boxes TEXT;
  `
]
