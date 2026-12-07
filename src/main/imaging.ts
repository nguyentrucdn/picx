import sharp from 'sharp'

// libvips caches recently read files and keeps them open. On Windows an open file can't be overwritten, renamed or
// moved to the trash, so the cache would block the user's own changes to their photos while picx runs. picx reads
// each original once per job, so the cache buys nothing.
sharp.cache(false)

export default sharp
