import type { FaceSpot, Sticker } from '@shared/edits'

/** Where an accessory sits on a face, measured from its eyes. */
export interface AnchorRule {
  /**
   * eyes / head: the middle of the eyes; nose-mouth: halfway from the nose to the middle of the mouth; chin: the middle
   * of the mouth; cheeks: each eye (two accessories).
   */
  at: 'eyes' | 'nose-mouth' | 'head' | 'cheeks' | 'chin'
  /** Width, in eye distances. */
  width: number
  /** How far up the face from that point its middle goes, in eye distances (negative: down). */
  up: number
}

export interface Accessory {
  id: string
  name: string
  /** picx's own art: simple flat drawings. */
  svg: string
  anchor: AnchorRule
}

const svg = (w: number, h: number, body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${body}</svg>`

const lensBridge = (y: number, colour = '#222'): string =>
  `<path d="M78 ${y} Q100 ${y - 12} 122 ${y}" fill="none" stroke="${colour}" stroke-width="7" stroke-linecap="round"/>`

const heart = (cx: number, cy: number, s: number): string =>
  `<path d="M${cx} ${cy + s * 0.9} C${cx - s * 1.6} ${cy - s * 0.1} ${cx - s * 0.9} ${cy - s * 1.3} ${cx} ${cy - s * 0.45} C${cx + s * 0.9} ${cy - s * 1.3} ${cx + s * 1.6} ${cy - s * 0.1} ${cx} ${cy + s * 0.9}Z"/>`

const star = (cx: number, cy: number, r: number): string => {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const a = -Math.PI / 2 + (i * Math.PI) / 5
    const d = i % 2 ? r * 0.45 : r
    return `${(cx + d * Math.cos(a)).toFixed(1)},${(cy + d * Math.sin(a)).toFixed(1)}`
  })
  return `<polygon points="${pts.join(' ')}"/>`
}

const flower = (cx: number, cy: number, colour: string): string =>
  `<g fill="${colour}">${[0, 72, 144, 216, 288]
    .map((a) => {
      const r = (a * Math.PI) / 180
      return `<circle cx="${(cx + 9 * Math.sin(r)).toFixed(1)}" cy="${(cy - 9 * Math.cos(r)).toFixed(1)}" r="8"/>`
    })
    .join('')}</g><circle cx="${cx}" cy="${cy}" r="6" fill="#ffd23f"/>`

export const ACCESSORIES: Accessory[] = [
  {
    id: 'glasses-round',
    name: 'Round glasses',
    svg: svg(
      200,
      70,
      `<g fill="rgba(170,215,255,0.25)" stroke="#222" stroke-width="7"><circle cx="50" cy="35" r="30"/><circle cx="150" cy="35" r="30"/></g>${lensBridge(32)}`
    ),
    anchor: { at: 'eyes', width: 2.3, up: 0 }
  },
  {
    id: 'sunglasses',
    name: 'Sunglasses',
    svg: svg(
      200,
      70,
      `<path d="M8 12 H92 Q92 62 52 62 Q12 62 8 12Z M108 12 H192 Q188 62 148 62 Q108 62 108 12Z" fill="#151515" stroke="#000" stroke-width="5" stroke-linejoin="round"/><path d="M22 20 L40 20 L28 40Z M122 20 L140 20 L128 40Z" fill="rgba(255,255,255,0.35)"/><rect x="88" y="10" width="24" height="7" rx="3" fill="#000"/>`
    ),
    anchor: { at: 'eyes', width: 2.4, up: 0.05 }
  },
  {
    id: 'heart-glasses',
    name: 'Heart glasses',
    svg: svg(
      200,
      80,
      `<g fill="rgba(255,60,110,0.8)" stroke="#c4003a" stroke-width="5">${heart(50, 40, 30)}${heart(150, 40, 30)}</g>${lensBridge(30, '#c4003a')}`
    ),
    anchor: { at: 'eyes', width: 2.4, up: 0 }
  },
  {
    id: 'star-glasses',
    name: 'Star glasses',
    svg: svg(
      200,
      90,
      `<g fill="rgba(255,205,40,0.85)" stroke="#b07800" stroke-width="5" stroke-linejoin="round">${star(50, 47, 42)}${star(150, 47, 42)}</g>${lensBridge(40, '#b07800')}`
    ),
    anchor: { at: 'eyes', width: 2.5, up: 0 }
  },
  {
    id: 'eye-mask',
    name: 'Party mask',
    svg: svg(
      200,
      80,
      `<path d="M6 30 Q30 0 100 22 Q170 0 194 30 Q196 70 140 72 Q110 72 100 56 Q90 72 60 72 Q4 70 6 30Z" fill="#7b2cbf" stroke="#3c096c" stroke-width="4"/><ellipse cx="58" cy="40" rx="24" ry="14" fill="#000" opacity="0.85"/><ellipse cx="142" cy="40" rx="24" ry="14" fill="#000" opacity="0.85"/><g fill="#ffd23f"><circle cx="20" cy="26" r="4"/><circle cx="180" cy="26" r="4"/><circle cx="100" cy="30" r="4"/></g>`
    ),
    anchor: { at: 'eyes', width: 2.6, up: 0.05 }
  },
  {
    id: 'party-hat',
    name: 'Party hat',
    svg: svg(
      100,
      130,
      `<path d="M50 14 L94 126 Q50 136 6 126Z" fill="#3a86ff"/><path d="M38 44 L62 44 L67 58 L33 58Z M27 74 L73 74 L78 88 L22 88Z M16 104 L84 104 L89 118 L11 118Z" fill="#ffbe0b"/><circle cx="50" cy="12" r="11" fill="#ff006e"/>`
    ),
    anchor: { at: 'head', width: 1.5, up: 2.1 }
  },
  {
    id: 'top-hat',
    name: 'Top hat',
    svg: svg(
      200,
      170,
      `<rect x="45" y="6" width="110" height="140" rx="8" fill="#1b1b1b"/><rect x="45" y="104" width="110" height="20" fill="#9b1c31"/><rect x="5" y="138" width="190" height="24" rx="12" fill="#111"/>`
    ),
    anchor: { at: 'head', width: 2.6, up: 2.1 }
  },
  {
    id: 'crown',
    name: 'Crown',
    svg: svg(
      200,
      110,
      `<path d="M10 100 L10 30 L55 62 L100 8 L145 62 L190 30 L190 100Z" fill="#f4c430" stroke="#b8860b" stroke-width="5" stroke-linejoin="round"/><rect x="10" y="84" width="180" height="16" fill="#d4a017"/><circle cx="100" cy="60" r="10" fill="#e63946"/><circle cx="50" cy="78" r="7" fill="#2a9d8f"/><circle cx="150" cy="78" r="7" fill="#2a9d8f"/>`
    ),
    anchor: { at: 'head', width: 2.2, up: 1.65 }
  },
  {
    id: 'cowboy-hat',
    name: 'Cowboy hat',
    svg: svg(
      240,
      110,
      `<path d="M70 70 Q66 12 100 10 Q120 22 140 10 Q174 12 170 70Z" fill="#a0522d"/><path d="M4 66 Q30 92 120 92 Q210 92 236 66 Q220 104 120 106 Q20 104 4 66Z" fill="#8b4513"/><rect x="70" y="58" width="100" height="12" fill="#4a2511"/>`
    ),
    anchor: { at: 'head', width: 3.4, up: 1.63 }
  },
  {
    id: 'beanie',
    name: 'Beanie',
    svg: svg(
      200,
      130,
      `<path d="M14 104 Q14 22 100 20 Q186 22 186 104Z" fill="#e63946"/><rect x="8" y="96" width="184" height="30" rx="10" fill="#c1121f"/><g stroke="#a4161a" stroke-width="5">${[30, 60, 90, 120, 150, 175].map((x) => `<line x1="${x}" y1="100" x2="${x}" y2="122"/>`).join('')}</g><circle cx="100" cy="16" r="15" fill="#f1faee"/>`
    ),
    anchor: { at: 'head', width: 2.9, up: 1.55 }
  },
  {
    id: 'bunny-ears',
    name: 'Bunny ears',
    svg: svg(
      200,
      180,
      `<g fill="#f5f5f5" stroke="#d0d0d0" stroke-width="4"><ellipse cx="62" cy="80" rx="28" ry="78" transform="rotate(-12 62 80)"/><ellipse cx="138" cy="80" rx="28" ry="78" transform="rotate(12 138 80)"/></g><g fill="#ffb3c6"><ellipse cx="62" cy="86" rx="14" ry="56" transform="rotate(-12 62 86)"/><ellipse cx="138" cy="86" rx="14" ry="56" transform="rotate(12 138 86)"/></g><rect x="20" y="160" width="160" height="14" rx="7" fill="#ff8fab"/>`
    ),
    anchor: { at: 'head', width: 2.2, up: 2.0 }
  },
  {
    id: 'cat-ears',
    name: 'Cat ears',
    svg: svg(
      200,
      90,
      `<g fill="#2b2b2b"><path d="M10 88 L30 6 L82 70Z"/><path d="M190 88 L170 6 L118 70Z"/></g><g fill="#ff8fab"><path d="M28 74 L36 26 L66 64Z"/><path d="M172 74 L164 26 L134 64Z"/></g>`
    ),
    anchor: { at: 'head', width: 2.6, up: 1.6 }
  },
  {
    id: 'halo',
    name: 'Halo',
    svg: svg(
      200,
      60,
      `<ellipse cx="100" cy="30" rx="88" ry="22" fill="none" stroke="#ffd23f" stroke-width="12"/><ellipse cx="100" cy="30" rx="88" ry="22" fill="none" stroke="#fff6c2" stroke-width="4"/>`
    ),
    anchor: { at: 'head', width: 2.4, up: 1.9 }
  },
  {
    id: 'devil-horns',
    name: 'Devil horns',
    svg: svg(
      200,
      90,
      `<g fill="#d00000" stroke="#6a040f" stroke-width="4" stroke-linejoin="round"><path d="M20 88 Q10 30 40 4 Q36 46 66 80Z"/><path d="M180 88 Q190 30 160 4 Q164 46 134 80Z"/></g>`
    ),
    anchor: { at: 'head', width: 2.4, up: 1.55 }
  },
  {
    id: 'flower-crown',
    name: 'Flower crown',
    svg: svg(
      240,
      70,
      `<path d="M6 50 Q120 10 234 50" fill="none" stroke="#2d6a4f" stroke-width="6"/><g fill="#52b788"><ellipse cx="40" cy="46" rx="12" ry="6" transform="rotate(-30 40 46)"/><ellipse cx="200" cy="46" rx="12" ry="6" transform="rotate(30 200 46)"/><ellipse cx="120" cy="22" rx="12" ry="6"/></g>${flower(22, 48, '#ff8fab')}${flower(70, 33, '#ffffff')}${flower(120, 28, '#ff5d8f')}${flower(170, 33, '#cdb4db')}${flower(218, 48, '#ffd6a5')}`
    ),
    anchor: { at: 'head', width: 3.0, up: 1.35 }
  },
  {
    id: 'moustache',
    name: 'Moustache',
    svg: svg(
      160,
      60,
      `<path d="M80 18 Q60 4 40 16 Q20 30 4 20 Q8 52 40 50 Q66 48 80 32 Q94 48 120 50 Q152 52 156 20 Q140 30 120 16 Q100 4 80 18Z" fill="#3b2416"/>`
    ),
    anchor: { at: 'nose-mouth', width: 1.3, up: 0 }
  },
  {
    id: 'clown-nose',
    name: 'Clown nose',
    svg: svg(
      100,
      100,
      `<circle cx="50" cy="50" r="46" fill="#e5383b"/><ellipse cx="36" cy="32" rx="14" ry="10" fill="#ff8a8c"/>`
    ),
    anchor: { at: 'nose-mouth', width: 0.55, up: 0.3 }
  },
  {
    id: 'blush',
    name: 'Rosy cheeks',
    svg: svg(
      120,
      70,
      `<ellipse cx="60" cy="35" rx="56" ry="31" fill="#ff5d8f" opacity="0.45"/><ellipse cx="60" cy="35" rx="36" ry="19" fill="#ff5d8f" opacity="0.35"/>`
    ),
    anchor: { at: 'cheeks', width: 0.8, up: -0.75 }
  },
  {
    id: 'beard',
    name: 'Beard',
    svg: svg(
      200,
      170,
      `<path d="M4 4 Q8 120 100 166 Q192 120 196 4 Q170 40 150 44 Q130 18 100 22 Q70 18 50 44 Q30 40 4 4Z M64 58 Q100 40 136 58 Q120 80 100 80 Q80 80 64 58Z" fill="#5c3a21" fill-rule="evenodd"/>`
    ),
    anchor: { at: 'chin', width: 2.0, up: -0.8 }
  },
  {
    id: 'bow-tie',
    name: 'Bow tie',
    svg: svg(
      160,
      80,
      `<path d="M80 40 L8 6 Q0 40 8 74Z M80 40 L152 6 Q160 40 152 74Z" fill="#c1121f" stroke="#780000" stroke-width="4" stroke-linejoin="round"/><rect x="66" y="26" width="28" height="28" rx="6" fill="#9d0208"/>`
    ),
    anchor: { at: 'chin', width: 1.4, up: -1.7 }
  }
]

export const accessory = (id: string): Accessory | undefined => ACCESSORIES.find((a) => a.id === id)

/** Height over width of an accessory's picture, from its viewBox. */
export function artAspect(id: string): number {
  const v = accessory(id)
    ?.svg.match(/viewBox="([^"]+)"/)?.[1]
    .trim()
    .split(/[\s,]+/)
    .map(Number)
  return v && v[2] > 0 && v[3] > 0 ? v[3] / v[2] : 1
}

/**
 * Stickers putting an accessory on a face (two for cheeks), sized and turned with the line of its eyes. Positions are
 * 0–1 of a srcW × srcH photo; sizes are fractions of its long side.
 */
export function placeAccessory(
  face: FaceSpot,
  id: string,
  rule: AnchorRule,
  srcW: number,
  srcH: number
): Sticker[] {
  const px = ([x, y]: [number, number]): [number, number] => [x * srcW, y * srcH]
  const [re, le, nose, mr, ml] = face.points.map(px)
  const eyes: [number, number] = [le[0] - re[0], le[1] - re[1]]
  const d = Math.hypot(...eyes) || 1
  const angle = Math.atan2(eyes[1], eyes[0])
  // the face's up, as seen: the eye line turned a quarter counter-clockwise
  const up: [number, number] = [Math.sin(angle), -Math.cos(angle)]
  const mid = (a: [number, number], b: [number, number]): [number, number] => [
    (a[0] + b[0]) / 2,
    (a[1] + b[1]) / 2
  ]
  const mouth = mid(mr, ml)
  const from: [number, number][] =
    rule.at === 'cheeks'
      ? [re, le]
      : rule.at === 'nose-mouth'
        ? [mid(nose, mouth)]
        : rule.at === 'chin'
          ? [mouth]
          : [mid(re, le)]
  const L = Math.max(srcW, srcH)
  return from.map(([x, y]) => ({
    kind: 'art',
    id,
    x: (x + up[0] * rule.up * d) / srcW,
    y: (y + up[1] * rule.up * d) / srcH,
    size: (rule.width * d) / L,
    angle: Math.round(((angle * 180) / Math.PI) * 10) / 10,
    flip: false
  }))
}

/** The accessory's picture, to show or draw. */
export const artUrl = (id: string): string =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(accessory(id)?.svg ?? '')}`
