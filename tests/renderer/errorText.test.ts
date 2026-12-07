import { describe, expect, test } from 'vitest'
import { errorText } from '../../src/renderer/src/store'

describe('errorText', () => {
  test('export failures read as one friendly sentence, even when the reason spans lines', () => {
    const e = new Error("Error invoking remote method 'picx:exportImage': Error: PICX_EXPORT_FAILED: The disk said no.\nsystem error: x")
    expect(errorText(e)).toBe('The photo couldn’t be exported. The disk said no.')
  })

  test('saving the same search twice', () => {
    expect(errorText(new Error("Error invoking remote method 'picx:saveSearch': Error: PICX_COLLECTION_EXISTS"))).toBe('You already have a collection for those words.')
  })
})
