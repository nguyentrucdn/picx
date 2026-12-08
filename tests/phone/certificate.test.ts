import { X509Certificate } from 'crypto'
import { expect, test } from 'vitest'
import { makeCertificate, stillGood } from '../../src/main/phone/certificate'

test('makes a certificate that checks out, and is replaced before it ends', () => {
  const now = Date.now()
  const c = makeCertificate(now)
  const x = new X509Certificate(c.cert)
  expect(x.verify(x.publicKey)).toBe(true)
  expect(x.subject).toBe('CN=picx')
  expect(x.subjectAltName).toBe('DNS:picx.local')
  expect(x.keyUsage).toEqual(['1.3.6.1.5.5.7.3.1'])
  expect(Date.parse(x.validFrom)).toBeLessThan(now)
  expect(stillGood(c, now)).toBe(true)
  expect(stillGood(c, now + 380 * 86_400_000)).toBe(false)
  expect(stillGood({ key: c.key, cert: 'nonsense' }, now)).toBe(false)
  expect(stillGood({ key: makeCertificate(now).key, cert: c.cert }, now)).toBe(false)
  expect(stillGood(undefined, now)).toBe(false)
})
