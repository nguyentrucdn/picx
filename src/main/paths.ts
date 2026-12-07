import { mkdir, rename, rm } from 'fs/promises'
import { dirname, join } from 'path'
import { existsSync } from 'fs'
import sharp from './imaging'
import type { EditParams } from '@shared/edits'
import type { Db } from './db/db'
import { getEdits, saveEdits } from './library/edits'
import { getById } from './library/media'

const shard = (hash: string): string => hash.slice(0, 2)

export function thumbPath(userData: string, hash: string): string {
  return join(userData, 'cache', 'thumbs', shard(hash), `${hash}.webp`)
}

export function previewPath(userData: string, hash: string): string {
  return join(userData, 'cache', 'previews', shard(hash), `${hash}.jpg`)
}

export function editedThumbPath(userData: string, hash: string, version: number): string {
  return join(userData, 'cache', 'edited', shard(hash), `${hash}-e${version}.webp`)
}

export function editedPreviewPath(userData: string, hash: string, version: number): string {
  return join(userData, 'cache', 'edited', shard(hash), `${hash}-e${version}.jpg`)
}

export function fullresPath(userData: string, hash: string): string {
  return join(userData, 'cache', 'fullres', shard(hash), `${hash}.jpg`)
}

/** Store the edited preview (≤ 2048 px JPEG rendered by the editor) and derive its 320 px thumb. */
export async function saveEditedDerivatives(userData: string, hash: string, version: number, jpeg: Buffer): Promise<void> {
  const preview = editedPreviewPath(userData, hash, version)
  const thumb = editedThumbPath(userData, hash, version)
  await mkdir(dirname(preview), { recursive: true })
  const tmp = `${preview}.tmp`
  await sharp(jpeg).resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toFile(tmp)
  await rename(tmp, preview)
  const tmpT = `${thumb}.tmp`
  try {
    await sharp(preview).resize({ width: 320, height: 320, fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toFile(tmpT)
    await rename(tmpT, thumb)
  } catch (err) {
    await rm(tmpT, { force: true })
    throw err
  }
}

/** Saved edits plus whether the edited thumb/preview exist for the file's current content. */
export function editStateFor(
  db: Db,
  userData: string,
  id: number
): { params: EditParams; version: number; derivativesReady: boolean } | null {
  const e = getEdits(db, id)
  const m = e && getById(db, id)
  if (!e || !m) return null
  const ready =
    existsSync(editedThumbPath(userData, m.contentHash, e.version)) &&
    existsSync(editedPreviewPath(userData, m.contentHash, e.version))
  return { ...e, derivativesReady: ready }
}

/**
 * Save edits, then their edited preview/thumb. The edits are the user's work and are kept even if the
 * derivatives can't be written (bad bytes, disk full): the original derivatives are served meanwhile
 * and the editor rebuilds them on next open (derivativesReady false). Returns the new version.
 */
export async function saveEditsAndDerivatives(
  db: Db,
  userData: string,
  id: number,
  params: EditParams,
  previewJpeg: Buffer
): Promise<number> {
  const m = getById(db, id)
  if (!m) throw new Error('PICX_NOT_FOUND')
  const version = saveEdits(db, id, params)
  if (version > 0) {
    try {
      await saveEditedDerivatives(userData, m.contentHash, version, previewJpeg)
    } catch (err) {
      console.warn(`edited preview for ${id} not written:`, err instanceof Error ? err.message : err)
    }
  }
  return version
}
