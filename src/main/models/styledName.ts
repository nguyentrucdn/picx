/** Styled pictures in the cache are named `<target>-<size>-<mtimeMs>-<styleId>[-<ref>].png`; target is a media id or `clip-<hex>`. */
const NAME = /^(\d+|clip-[0-9a-f]{16})-(\d+)-(\d+)-([a-z0-9-]{1,40}?)(?:-([0-9a-f]{16}))?\.png$/

export function styledName(
  target: string,
  size: number,
  mtimeMs: number,
  styleId: string,
  ref?: string
): string {
  return `${target}-${size}-${Math.floor(mtimeMs)}-${styleId}${ref ? `-${ref}` : ''}.png`
}

/** The style a cached picture was made with; null for anything else. */
export function styledStyle(file: string): string | null {
  return NAME.exec(file)?.[4] ?? null
}
