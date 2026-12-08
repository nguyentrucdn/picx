/** What a video shows now, as PNG bytes. */
export async function frameOf(v: HTMLVideoElement): Promise<Uint8Array> {
  const c = new OffscreenCanvas(v.videoWidth, v.videoHeight)
  c.getContext('2d')!.drawImage(v, 0, 0)
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer())
}
