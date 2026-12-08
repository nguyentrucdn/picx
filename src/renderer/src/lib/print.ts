/** Print one picture on one page, the way round that fits it best. Opens the system's print window. */
export async function printPicture(bytes: Uint8Array, type: string): Promise<void> {
  const url = await new Promise<string>((done, fail) => {
    const r = new FileReader()
    r.onload = () => done(r.result as string)
    r.onerror = () => fail(r.error)
    r.readAsDataURL(new Blob([new Uint8Array(bytes)], { type }))
  })
  const img = new Image()
  img.className = 'print-photo'
  img.src = url
  await img.decode()
  const page = document.createElement('style')
  page.textContent = `@page { size: ${img.naturalWidth > img.naturalHeight ? 'landscape' : 'portrait'}; margin: 10mm; }`
  document.body.append(page, img)
  const done = (): void => {
    img.remove()
    page.remove()
  }
  window.addEventListener('afterprint', done, { once: true })
  window.print()
}

/** Whether this is ⌘P / Ctrl+P. */
export const isPrintKey = (e: KeyboardEvent): boolean => e.key.toLowerCase() === 'p' && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey
