import { EventEmitter } from 'events'
import { recipeSupported } from '@shared/models'
import type { Db } from './db/db'
import type { CatalogSource } from './models/catalog'
import type { ModelStore } from './models/store'

/** A photo still to read: a photo (not a video) whose words weren't read from it as it is now. */
const UNREAD = `FROM media m LEFT JOIN photo_text pt ON pt.media_id = m.id
  WHERE m.kind = 'photo' AND m.status = 'ok' AND (pt.media_id IS NULL OR pt.content_hash != m.content_hash)`

/**
 * Reads the words in every photo with the downloaded text model, one photo at a time in the background (newest
 * first), and keeps them in `photo_text` for search. Runs while there are photos to read, the model is there and
 * `enabled()`; started again by kick() (launch, new photos, the model downloaded). Events: 'progress'.
 */
export class TextReader extends EventEmitter {
  private running = false

  constructor(
    private o: {
      db: Db
      store: ModelStore
      catalog: CatalogSource
      engine: { call(method: string, params: Record<string, unknown>): Promise<unknown> }
      /** A file of the photo the engine can open (a JPEG for HEIC and RAW); null if there is none. */
      source(id: number): Promise<string | null>
      enabled(): boolean
    }
  ) {
    super()
  }

  /** The downloaded text model: its two files and recipe. */
  private model(): { det: string; rec: string; recipe: unknown } | null {
    for (const e of this.o.catalog.current().models) {
      if (e.use !== 'text' || !e.extra || !recipeSupported(e.recipe) || !e.recipe.charset) continue
      const det = this.o.store.file(e.id)
      const rec = this.o.store.extraFile(e.id)
      if (det && rec) return { det, rec, recipe: e.recipe }
    }
    return null
  }

  /** Photos whose words aren't read yet; 0 without the model (nothing will be read). */
  unread(): number {
    if (!this.model()) return 0
    return (this.o.db.prepare(`SELECT count(*) AS n ${UNREAD}`).get() as { n: number }).n
  }

  /** Start reading, unless already reading or there is nothing to do. */
  kick(): void {
    if (this.running) return
    this.running = true
    void this.loop().finally(() => {
      this.running = false
      this.emit('progress')
    })
  }

  private async loop(): Promise<void> {
    let done = 0
    for (;;) {
      const model = this.model()
      if (!model || !this.o.enabled()) return
      const next = this.o.db
        .prepare(
          `SELECT m.id AS id, m.content_hash AS hash ${UNREAD} ORDER BY m.taken_at DESC LIMIT 1`
        )
        .get() as { id: number; hash: string } | undefined
      if (!next) return
      let text = ''
      try {
        const photo = await this.o.source(next.id)
        if (photo) {
          const r = (await this.o.engine.call('read_text', {
            photo,
            model: model.det,
            reader: model.rec,
            recipe: model.recipe
          })) as { text: string }
          text = r.text.normalize('NFC').toLowerCase()
        }
      } catch (err) {
        // can't be read (a broken file, the engine gone): kept as having no words, so it isn't tried forever
        if (/engine exited|engine not running|unavailable/.test(String(err))) return
      }
      this.o.db
        .prepare(
          `INSERT INTO photo_text (media_id, content_hash, text, read_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(media_id) DO UPDATE SET content_hash = excluded.content_hash, text = excluded.text, read_at = excluded.read_at`
        )
        .run(next.id, next.hash, text, Date.now())
      if (++done % 20 === 0) this.emit('progress')
      await new Promise((r) => setTimeout(r, 0))
    }
  }
}
