/** At most this many photos are reviewed at once in Remove text and logos. */
export const MAX_MARKS_PHOTOS = 100

/** What to say when a selection can't be reviewed; null when it can. */
export const marksSelectionNote = (photos: number): string | null =>
  photos === 0
    ? 'Only photos can be edited this way.'
    : photos > MAX_MARKS_PHOTOS
      ? `Choose up to ${MAX_MARKS_PHOTOS} photos at a time.`
      : null
