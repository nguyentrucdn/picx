import { lookOf, normalizeEdits } from '@shared/edits'
import type { UserPreset } from '@shared/types'
import type { Db } from '../db/db'

const KEY = 'edit_presets'
const MAX = 100

function clean(x: unknown): UserPreset[] {
  if (!Array.isArray(x)) return []
  const out = new Map<string, UserPreset>()
  for (const p of x as { name?: unknown; look?: unknown }[]) {
    const name = typeof p?.name === 'string' ? p.name.trim().slice(0, 40) : ''
    if (name) out.set(name.toLowerCase(), { name, look: lookOf(normalizeEdits(p.look)) })
  }
  return [...out.values()].slice(0, MAX)
}

export function listPresets(db: Db): UserPreset[] {
  const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY) as { value: string } | undefined
  try {
    return clean(JSON.parse(r?.value ?? '[]'))
  } catch {
    return []
  }
}

export function savePresets(db: Db, list: unknown): UserPreset[] {
  const next = clean(list)
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(KEY, JSON.stringify(next))
  return next
}
