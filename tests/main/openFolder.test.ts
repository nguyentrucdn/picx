import { describe, expect, test } from 'vitest'
import { libraryDirAllowed } from '../../src/main/library/folders'
import { fileManagerName } from '../../src/renderer/src/lib/fileManager'

describe('libraryDirAllowed', () => {
  test('a library folder and anything inside it', () => {
    expect(libraryDirAllowed('/lib', '/lib/')).toBe(true)
    expect(libraryDirAllowed('/lib', '/lib')).toBe(true)
    expect(libraryDirAllowed('/lib', '/lib/trip/day2/')).toBe(true)
    expect(libraryDirAllowed('C:\\P', 'C:\\P\\T\\')).toBe(true)
  })
  test('nothing outside it, no look-alike siblings, no climbing out', () => {
    expect(libraryDirAllowed('/lib', '/libx/')).toBe(false)
    expect(libraryDirAllowed('/lib', '/etc/')).toBe(false)
    expect(libraryDirAllowed('/lib', '/lib/../etc/')).toBe(false)
    expect(libraryDirAllowed('C:\\P', 'C:\\P\\..\\Windows\\')).toBe(false)
    expect(libraryDirAllowed('/lib', '')).toBe(false)
  })
})

describe('fileManagerName', () => {
  test('named after the system', () => {
    expect(fileManagerName('darwin')).toBe('Finder')
    expect(fileManagerName('win32')).toBe('Explorer')
    expect(fileManagerName('linux')).toBe('file manager')
  })
})
