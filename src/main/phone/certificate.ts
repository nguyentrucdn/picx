import { createPrivateKey, generateKeyPairSync, randomBytes, sign, X509Certificate } from 'crypto'

export interface Certificate {
  key: string
  cert: string
}

const DAY = 86_400_000

const der = (tag: number, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts)
  const n = body.length
  const length = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255]
  return Buffer.concat([Buffer.from([tag, ...length]), body])
}
const seq = (...parts: Buffer[]): Buffer => der(0x30, ...parts)
const oid = (hex: string): Buffer => der(0x06, Buffer.from(hex, 'hex'))
const time = (ms: number): Buffer => der(0x17, Buffer.from(new Date(ms).toISOString().replace(/[-:T]|\.\d+/g, '').slice(2)))

/** picx's own certificate, so that the phone's page is secure: Safari only lets secure pages save to Photos. */
export function makeCertificate(now: number): Certificate {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const algorithm = seq(oid('2a8648ce3d040302')) // ECDSA with SHA-256
  const name = seq(der(0x31, seq(oid('550403'), der(0x0c, Buffer.from('picx')))))
  const serial = randomBytes(16)
  serial[0] = (serial[0] & 0x7f) | 0x40 // positive, and no leading zero
  const extensions = seq(
    seq(oid('551d11'), der(0x04, seq(der(0x82, Buffer.from('picx.local'))))), // subject alternative name
    seq(oid('551d25'), der(0x04, seq(oid('2b06010505070301')))) // for servers
  )
  const body = seq(
    der(0xa0, der(0x02, Buffer.from([2]))), // version 3
    der(0x02, serial),
    algorithm,
    name,
    seq(time(now - DAY), time(now + 390 * DAY)),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
    der(0xa3, extensions)
  )
  const cert = seq(body, algorithm, der(0x03, Buffer.from([0]), sign('sha256', body, privateKey)))
  const lines = cert.toString('base64').match(/.{1,64}/g)!.join('\n')
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    cert: `-----BEGIN CERTIFICATE-----\n${lines}\n-----END CERTIFICATE-----\n`
  }
}

/** Whether a saved certificate can be used for a while yet. */
export function stillGood(c: Partial<Certificate> | undefined, now: number): c is Certificate {
  try {
    const x = new X509Certificate(c!.cert!)
    return x.checkPrivateKey(createPrivateKey(c!.key!)) && Date.parse(x.validFrom) <= now && Date.parse(x.validTo) > now + 14 * DAY
  } catch {
    return false
  }
}
