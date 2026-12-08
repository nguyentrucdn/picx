import sharp from './imaging'

/** Longest side of a copied photo: apps paste it uncompressed, so full size can be hundreds of megabytes. */
const MAX = 4096

/** A photo ready to paste: upright, then turned `turns` quarters clockwise. */
const prepared = (path: string, turns: number): ReturnType<typeof sharp> =>
  sharp(path)
    .autoOrient()
    .rotate((((turns % 4) + 4) % 4) * 90)
    .resize({ width: MAX, height: MAX, fit: 'inside', withoutEnlargement: true })

export const copyPng = (path: string, turns = 0): Promise<Buffer> => prepared(path, turns).png({ compressionLevel: 3 }).toBuffer()

/** The same, for printing. */
export const printJpeg = (path: string, turns = 0): Promise<Buffer> => prepared(path, turns).flatten({ background: '#fff' }).jpeg({ quality: 95 }).toBuffer()
