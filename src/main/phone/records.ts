import { basename, dirname, join } from 'path'
import type { Db } from '../db/db'

/** One file of a phone item, as the phone lists it. */
export interface PhoneFile {
  folder: string
  name: string
  size: number
  captured?: number
}

export interface Phone {
  id: number
  deviceKey: string
  name: string
  archivePath: string | null
}

/**
 * A phone item (one Photos asset: edited render, original, Live videos, AAE files) and what became of it on the laptop.
 * copied — picx copied it into the archive; linked — the library already had identical bytes, nothing was copied;
 * removed_in_picx — the user deleted it in picx, so it is offered for removal from the phone;
 * gone_from_laptop — its laptop file vanished outside picx (offered as "Copy again", never removed from the phone).
 */
export interface PhoneItem {
  id: number
  phoneId: number
  key: string
  files: PhoneFile[]
  sha256: Record<string, string>
  mediaPath: string
  mediaId: number | null
  state: 'copied' | 'linked' | 'removed_in_picx' | 'gone_from_laptop'
}

type ItemRow = {
  id: number
  phone_id: number
  item_key: string
  files: string
  sha256: string
  media_path: string
  media_id: number | null
  state: PhoneItem['state']
}
const toItem = (r: ItemRow): PhoneItem => ({
  id: r.id,
  phoneId: r.phone_id,
  key: r.item_key,
  files: JSON.parse(r.files),
  sha256: JSON.parse(r.sha256),
  mediaPath: r.media_path,
  mediaId: r.media_id,
  state: r.state
})

/** Phones are known by their device key (serial), never by their name, which the user can change. */
export function upsertPhone(db: Db, deviceKey: string, name: string): Phone {
  db.prepare(
    `INSERT INTO phones (device_key, name, last_seen) VALUES (?, ?, ?)
     ON CONFLICT (device_key) DO UPDATE SET name = excluded.name, last_seen = excluded.last_seen`
  ).run(deviceKey, name, Date.now())
  return getPhoneByKey(db, deviceKey)!
}

function getPhoneByKey(db: Db, deviceKey: string): Phone | null {
  const r = db.prepare('SELECT id, device_key, name, archive_path FROM phones WHERE device_key = ?').get(deviceKey) as
    | { id: number; device_key: string; name: string; archive_path: string | null }
    | undefined
  return r ? { id: r.id, deviceKey: r.device_key, name: r.name, archivePath: r.archive_path } : null
}

export function getPhone(db: Db, id: number): Phone | null {
  const r = db.prepare('SELECT device_key FROM phones WHERE id = ?').get(id) as { device_key: string } | undefined
  return r ? getPhoneByKey(db, r.device_key) : null
}

export function setArchive(db: Db, phoneId: number, path: string | null): void {
  db.prepare('UPDATE phones SET archive_path = ? WHERE id = ?').run(path, phoneId)
}

/** Identity of a phone item: names repeat after the phone's counter wraps, so folder, date and size count too. */
export function itemKey(folder: string, asset: string, capturedAt: number, totalSize: number): string {
  return `${folder}/${asset}|${capturedAt}|${totalSize}`
}

export function getItem(db: Db, phoneId: number, key: string): PhoneItem | null {
  const r = db.prepare('SELECT * FROM phone_items WHERE phone_id = ? AND item_key = ?').get(phoneId, key) as ItemRow | undefined
  return r ? toItem(r) : null
}

export function getItemById(db: Db, id: number): PhoneItem | null {
  const r = db.prepare('SELECT * FROM phone_items WHERE id = ?').get(id) as ItemRow | undefined
  return r ? toItem(r) : null
}

export function listItems(db: Db, phoneId: number): PhoneItem[] {
  return (db.prepare('SELECT * FROM phone_items WHERE phone_id = ? ORDER BY id').all(phoneId) as ItemRow[]).map(toItem)
}

/** Record a copied (or linked) item; links it to its library photo right away if the scanner already has it. */
export function recordCopied(
  db: Db,
  phoneId: number,
  key: string,
  o: {
    files: PhoneFile[]
    sha256: Record<string, string>
    mediaPath: string
    state: 'copied' | 'linked'
    /** The laptop file's library identity (scanner content hash and size). */
    contentHash: string
    size: number
  }
): void {
  db.prepare(
    `INSERT INTO phone_items (phone_id, item_key, files, sha256, media_path, content_hash, size, media_id, state, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, (SELECT id FROM media WHERE path = ? AND content_hash = ? AND size = ?), ?, ?)
     ON CONFLICT (phone_id, item_key) DO UPDATE SET files = excluded.files, sha256 = excluded.sha256,
       media_path = excluded.media_path, content_hash = excluded.content_hash, size = excluded.size,
       media_id = excluded.media_id, state = excluded.state, updated_at = excluded.updated_at`
  ).run(
    phoneId,
    key,
    JSON.stringify(o.files),
    JSON.stringify(o.sha256),
    o.mediaPath,
    o.contentHash,
    o.size,
    o.mediaPath,
    o.contentHash,
    o.size,
    o.state,
    Date.now()
  )
}

/** Called by the trash path for every photo it moves to the trash, before the library row is deleted. */
export function markTrashed(db: Db, mediaId: number): void {
  db.prepare(
    `UPDATE phone_items SET state = 'removed_in_picx', updated_at = ?
     WHERE media_id = ? AND EXISTS (SELECT 1 FROM media m WHERE m.id = ? AND m.content_hash = phone_items.content_hash AND m.size = phone_items.size)`
  ).run(Date.now(), mediaId, mediaId)
}

/**
 * Bring item states in line with the library after scans: link copies the scanner has indexed; a file that is back
 * (restored from the trash, or found again) is no longer marked or stranded; a file missing from disk (deleted
 * outside picx) is stranded. Items whose folder was removed from the library simply lose their link.
 */
export function syncWithLibrary(db: Db): void {
  const now = Date.now()
  // A link holds only while the library row still holds the same bytes: a different photo later stored at the same
  // path (the scanner reuses the row) must never stand in for the phone photo.
  db.prepare(
    `UPDATE phone_items SET media_id = NULL, updated_at = ?
     WHERE media_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM media m WHERE m.id = phone_items.media_id
       AND m.content_hash = phone_items.content_hash AND m.size = phone_items.size)`
  ).run(now)
  const same = `SELECT id FROM media m WHERE m.path = phone_items.media_path AND m.content_hash = phone_items.content_hash AND m.size = phone_items.size`
  db.prepare(`UPDATE phone_items SET media_id = (${same}), updated_at = ? WHERE media_id IS NULL AND EXISTS (${same})`).run(now)
  db.prepare(
    `UPDATE phone_items SET state = 'copied', updated_at = ?
     WHERE state IN ('removed_in_picx','gone_from_laptop')
       AND EXISTS (SELECT 1 FROM media m WHERE m.id = phone_items.media_id AND m.status = 'ok')`
  ).run(now)
  db.prepare(
    `UPDATE phone_items SET state = 'gone_from_laptop', updated_at = ?
     WHERE state IN ('copied','linked')
       AND EXISTS (SELECT 1 FROM media m WHERE m.id = phone_items.media_id AND m.status = 'missing')`
  ).run(now)
}

/** Photos deleted in picx and still on the phone — never one of whose other files is still a photo the user kept. */
export function pendingRemovals(db: Db, phoneId: number): PhoneItem[] {
  return (
    db.prepare("SELECT * FROM phone_items WHERE phone_id = ? AND state = 'removed_in_picx' ORDER BY id").all(phoneId) as ItemRow[]
  )
    .map(toItem)
    .filter((it) => {
      if (it.files.length < 2) return true
      const kept = db.prepare("SELECT 1 FROM media WHERE path = ? AND size = ? AND status != 'missing'")
      return !it.files.some(
        (f) => f.name !== basename(it.mediaPath) && kept.get(join(dirname(it.mediaPath), f.name), f.size)
      )
    })
}

export function strandedItems(db: Db, phoneId: number): PhoneItem[] {
  return (
    db.prepare("SELECT * FROM phone_items WHERE phone_id = ? AND state = 'gone_from_laptop' ORDER BY id").all(phoneId) as ItemRow[]
  ).map(toItem)
}

/** Forget an item: it was removed from the phone, or the phone no longer has it. */
export function removeItem(db: Db, itemId: number): void {
  db.prepare('DELETE FROM phone_items WHERE id = ?').run(itemId)
}

/** Library photos that might already hold a phone item's bytes (same size, file present); the caller hashes them. */
export function libraryCandidates(db: Db, size: number): { id: number; path: string }[] {
  return db.prepare("SELECT id, path FROM media WHERE size = ? AND status = 'ok' ORDER BY id").all(size) as { id: number; path: string }[]
}
