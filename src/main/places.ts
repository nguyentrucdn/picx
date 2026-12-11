import { readFileSync } from 'fs'
import { gunzipSync } from 'zlib'
import type { Db } from './db/db'
import { foldText } from './db/schema'

/** A town this close (km) names the place; further away, only the country is given. */
const TOWN_KM = 30
/** Beyond this from any town (km), the place has no name (at sea, say). */
const COUNTRY_KM = 250

/**
 * Names a photo's location offline: the nearest town of 1,000 people or more (GeoNames), its region and country.
 * The list (resources/places/places.tsv.gz, made by scripts/build-places.mjs) is read once, the first time it is
 * needed.
 */
export class Places {
  private lat = new Float32Array(0)
  private lon = new Float32Array(0)
  private names: string[] = []
  private country: string[] = []
  private region: string[] = []
  private size: number[] = []
  private countries = new Map<string, string>()
  private regions = new Map<string, string>()
  /** Towns by 1° cell: `floor(lat),floor(lon)`. */
  private cells = new Map<string, number[]>()

  static fromFile(file: string): Places {
    return Places.fromText(gunzipSync(readFileSync(file)).toString('utf8'))
  }

  static fromText(text: string): Places {
    const p = new Places()
    const lines = text.split('\n')
    const lat: number[] = []
    const lon: number[] = []
    for (const line of lines) {
      if (!line) continue
      const f = line.split('\t')
      if (f[0] === 'C') p.countries.set(f[1], f[2])
      else if (f[0] === 'A') p.regions.set(f[1], f[2])
      else {
        const i = lat.length
        lat.push(+f[0])
        lon.push(+f[1])
        p.names.push(f[2])
        p.country.push(f[3])
        p.region.push(f[4])
        p.size.push(Number(f[5]) || 4)
        const key = `${Math.floor(+f[0])},${Math.floor(+f[1])}`
        const cell = p.cells.get(key)
        if (cell) cell.push(i)
        else p.cells.set(key, [i])
      }
    }
    p.lat = Float32Array.from(lat)
    p.lon = Float32Array.from(lon)
    return p
  }

  /** "Hoi An, Quang Nam, Vietnam"; just the country when no town is near; null when nowhere is. */
  nameAt(lat: number, lon: number): string | null {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90) return null
    // the nearest town, bigger towns counting as nearer: a city wins over a part of it, or a village at its edge
    let best = -1
    let bestKm = Infinity
    let bestScore = Infinity
    // cells around the place, out to COUNTRY_KM (a degree of latitude is 111 km; of longitude, less)
    const dy = Math.ceil(COUNTRY_KM / 111)
    const dx = Math.min(
      180,
      Math.ceil(COUNTRY_KM / (111 * Math.max(0.05, Math.cos((lat * Math.PI) / 180))))
    )
    const [cy, cx] = [Math.floor(lat), Math.floor(lon)]
    for (let y = cy - dy; y <= cy + dy; y++)
      for (let x = cx - dx; x <= cx + dx; x++) {
        const cell = this.cells.get(`${y},${((((x + 180) % 360) + 360) % 360) - 180}`)
        if (!cell) continue
        for (const i of cell) {
          const km = distanceKm(lat, lon, this.lat[i], this.lon[i])
          const score = km / (1 + 0.5 * Math.max(0, this.size[i] - 4))
          if (score < bestScore) {
            bestScore = score
            bestKm = km
            best = i
          }
        }
      }
    if (best < 0 || bestKm > COUNTRY_KM) return null
    const country = this.countries.get(this.country[best]) ?? null
    if (bestKm > TOWN_KM) return country
    const region = this.regions.get(`${this.country[best]}.${this.region[best]}`) ?? null
    return [this.names[best], region !== this.names[best] ? region : null, country]
      .filter(Boolean)
      .join(', ')
  }
}

function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = Math.PI / 180
  const a =
    Math.sin(((lat2 - lat1) * r) / 2) ** 2 +
    Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2
  return 12742 * Math.asin(Math.min(1, Math.sqrt(a)))
}

/** Name photos' locations not named yet (new photos, moved ones), at most `limit`. Returns how many were named. */
export function namePlaces(db: Db, places: Places, limit = 1_000_000): number {
  const rows = db
    .prepare(
      'SELECT id, lat, lon FROM media WHERE place IS NULL AND lat IS NOT NULL AND lon IS NOT NULL LIMIT ?'
    )
    .all(limit) as { id: number; lat: number; lon: number }[]
  const set = db.prepare('UPDATE media SET place = ?, place_search = ? WHERE id = ?')
  for (const r of rows) {
    const name = places.nameAt(r.lat, r.lon) ?? ''
    set.run(name, foldText(name), r.id)
  }
  return rows.length
}
