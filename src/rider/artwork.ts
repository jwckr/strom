import { Color } from 'three'
import type { DataTexture, MeshStandardMaterial } from 'three'
import { clubPalette, clubPrint } from './clubPrint'
import { insignia, script, word } from './lettering'
import { Print, blend, curve, jerseyKnit, printedTexture, sampled } from './print'
import type { RiderStyle } from './index'

const ivory = 0xfff4df,
  night = 0x121728
const red = 0xc40729,
  oxblood = 0x770924
const gold = 0xffb400,
  bronze = 0xb96c04
const navy = 0x091731,
  surf = 0x70fae5
const rust = 0xa53520,
  pine = 0x133937
const iris = 0x391371,
  lilac = 0xe0caff

export function palette(style: RiderStyle) {
  switch (style.kit) {
    case 'club':
      return clubPalette(style)
    case 'rhein':
      return { neck: red, trim: ivory, hem: oxblood, label: red, ink: ivory }
    case 'leader':
      return { neck: gold, trim: night, hem: 0xef9903, label: night, ink: gold }
    case 'alpine':
      return { neck: rust, trim: ivory, hem: ivory, label: pine, ink: ivory }
    case 'tide':
      return { neck: navy, trim: surf, hem: navy, label: navy, ink: surf }
    case 'violet':
      return { neck: lilac, trim: iris, hem: 0x270951, label: lilac, ink: iris }
    default: {
      const color = new Color(style.jersey)
      const contrast = color.g * 0.7 + color.r * 0.22 + color.b * 0.08 > 0.4 ? night : ivory
      return { neck: color.getHex(), trim: contrast, hem: color.getHex(), label: night, ink: ivory }
    }
  }
}

type Colors = ReturnType<typeof palette>

function pinstripes(p: Print, x: number, y: number, width: number, height: number, ink: number) {
  for (let i = x; i < x + width; i += 14) {
    p.rect(i, y, 0.95, height, ink)
    p.rect(i + 2.6, y, 0.55, height, ink)
  }
}

function rhein(p: Print, back: boolean) {
  p.gradient([74, oxblood], [285, red], [460, 0xd70528], [590, 0xa50821])
  pinstripes(p, -203, 108, 420, 459, 0xb50528)
  // The bridge spans the three rear pockets. The two pylons and their fans
  // are intentionally off-centre, like the view along the embankment.
  if (back) {
    for (const [x, y, w] of [
      [-65, 212, 41],
      [39, 253, 73],
    ]) {
      for (let i = 1; i <= 8; i++) {
        const height = 152 + (y - 152) * (0.58 + i * 0.052)
        for (const s of [-1, 1]) p.stroke([x, height, x + (s * i * w) / 8, 152], 0.94, 0xe13442)
      }
      p.fill(0xf65054, [x - 2, 126, x - 1, y, x + 1, y, x + 2, 126])
    }
    p.band(149, 3, 0xe43640)
    p.band(145, 1, 0xe43640)
  }
  const base = back ? 375 : 321
  p.band(base - 8, 3, ivory)
  p.band(base, 88, ivory)
  p.band(base + 93, 3, ivory)
  if (back) {
    word(p, '1288', 0, base + 44, 154, 60, red, 0.65)
    word(p, 'DÜSSELDORF', 0, 334, 152, 13, ivory, 4, 0)
    insignia(p, 0, 517, 41, ivory)
  } else {
    word(p, 'DÜSSELDORF', 0, base + 43, 240, 31, red, 1.3, 0.09)
    word(p, '1288', 70, 464, 61, 23, ivory, 0.72)
    insignia(p, -76, 464, 44, ivory)
  }
}

function leader(p: Print, back: boolean) {
  p.gradient([76, 0xea9206], [260, 0xfba704], [450, gold], [593, 0xffc908])
  // Fine, open fans catch up to each other at the shoulders.
  for (const s of [-1, 1]) {
    for (let i = 0; i < 31; i++) {
      const start = 107 + i * 7.9
      const ray = curve(
        0,
        start,
        s * 70,
        start + 38,
        s * (141 - i * 0.96),
        start + 26,
        s * 217,
        start + 129 + i * 4,
      )
      p.stroke(ray, i % 5 === 0 ? 2.45 : 1.2, blend(0xd77b04, 0xffac07, i / 31))
    }
    p.fill(0xf3a102, [s * 123, 100, s * 148, 309, s * 189, 429, s * 220, 429, s * 220, 100])
  }
  if (back) {
    insignia(p, 0, 479, 59, night)
    word(p, 'STROM', 0, 403, 203, 42, night, 0.72, 0.24)
    word(p, 'DÜSSELDORF', 0, 361, 123, 9, night, 5, 0)
    for (const s of [-1, 1]) p.rect(78 * s - 11, 360, 22, 1.45, night)
    // Paired laurel sprigs on the central pocket.
    for (const s of [-1, 1]) {
      const stem = curve(4 * s, 181, 25 * s, 185, 29 * s, 205, 28 * s, 219)
      p.stroke(stem, 1.3, bronze)
      for (let i = 1; i < 9; i += 2) {
        const x = stem[2 * i],
          y = stem[2 * i + 1]
        p.fill(
          bronze,
          curve(
            x,
            y,
            x + s * 2,
            y + 7,
            x + s * 8,
            y + 7,
            x + s * 10,
            y + 8,
            x + s * 8,
            y + 3,
            x + s * 6,
            y + 2,
            x,
            y,
          ),
        )
        p.fill(
          bronze,
          curve(
            x,
            y,
            x - s * 4,
            y + 2,
            x - s * 5,
            y + 5,
            x - s * 4,
            y + 10,
            x - s * 1,
            y + 7,
            x,
            y + 5,
            x,
            y,
          ),
        )
      }
    }
    word(p, '1', -1, 208, 16, 24, bronze)
  } else {
    word(p, 'STROM', 0, 366, 218, 46, night, 0.72, 0.24)
    insignia(p, 75, 459, 48, night)
  }
}

function tide(p: Print, back: boolean) {
  p.gradient([82, navy], [250, 0x0d2750], [418, 0x0c2041], [580, navy])
  // Two crossing currents, varying the spacing as each wave crests.
  for (let i = 0; i < 44; i++) {
    const t = i / 43
    const path = sampled(64, (u) => {
      const x = u * 440 - 220
      return [
        x,
        127 +
          241 * t +
          (0.12 + t * 0.28) * x +
          Math.sin(0.019 * x + 3.4 * t) * 42 +
          Math.sin(0.03 * x - 4 * t) * 18,
      ]
    })
    const color = i < 27 ? blend(0x144280, 0x03b7c8, i / 27) : blend(0x03b7c8, surf, (i - 27) / 16)
    p.stroke(path, i % 7 === 0 ? 3.8 : 1.5 + 1.6 * Math.sin(t * Math.PI), color)
  }
  for (let i = 0; i < 19; i++) {
    const y = 124 + i * 5.4
    p.stroke(
      curve(-220, y + 111, -86, y + 12, -49, y - 29, 66, y + 8, 137, y + 31, 170, y + 34, 220, y + 71),
      i % 4 ? 1 : 2.2,
      0x0a3761,
    )
  }
  if (back) {
    word(p, 'STROM', 0, 453, 175, 35, 0xc3ffef, 0.72)
    insignia(p, 0, 507, 34, surf)
  } else {
    insignia(p, 76, 460, 55, surf)
    word(p, 'STROM', -74, 460, 72, 16, ivory)
  }
}

function alpineBands(p: Print, y: number) {
  let top = y
  for (const [h, ink] of [
    [6, pine],
    [4, ivory],
    [13, 0x36726d],
    [13, 0xe29121],
    [11, 0xd75a22],
    [5, ivory],
  ]) {
    p.band(top, h, ink)
    top += h
  }
}

function alpine(p: Print, back: boolean) {
  p.gradient([90, 0xe7d7bb], [333, ivory], [334, rust], [590, 0x8c281c])
  alpineBands(p, 304)
  if (back) {
    p.fill(
      0xd3be9e,
      [-166, 128, -98, 189, -80, 175, -14, 245, 21, 201, 58, 224, 142, 136, 142, 112, -166, 112],
    )
    p.fill(
      0xb6a687,
      [-154, 156, -83, 214, -59, 187, -26, 203, 18, 173, 81, 238, 156, 159, 156, 118, -154, 118],
    )
    p.fill(
      0x8e977b,
      [-142, 195, -104, 171, -46, 154, 35, 201, 70, 181, 104, 197, 144, 157, 144, 110, -142, 110],
    )
    p.fill(ivory, [-35, 223, -14, 245, 1, 226, -15, 232, -12, 227, -21, 231])
    p.fill(ivory, [57, 213, 81, 238, 98, 220, 82, 227, 83, 222, 77, 226])
    script(p, 0, 425, 191, ivory)
    p.stroke([-27, 506, -3, 532, 4, 524, 10, 530, 27, 506], 3, ivory)
    p.stroke([-12, 506, 4, 524], 3, ivory)
  } else {
    script(p, 0, 413, 183, ivory)
    insignia(p, 76, 484, 35, ivory)
  }
}

function violet(p: Print, sleeve: boolean, back: boolean) {
  const scale = sleeve ? 0.52 : 1
  p.gradient(
    [76 * scale, 0x270951],
    [245 * scale, 0x4c18a2],
    [361 * scale, 0x8150de],
    [490 * scale, 0xc6a0fa],
    [573 * scale, lilac],
  )
  // Nested asymmetric contour lines, folded gently around three summits.
  for (const [cx, cy, phase] of [
    [-188, 446, 2.1],
    [125, 250, 1],
    [149, 582, -1],
  ]) {
    for (let i = 1; i <= 24; i++) {
      const path = sampled(96, (t) => {
        const a = t * Math.PI * 2
        const r =
          (8 + i * 6.6) * (1 + 0.11 * Math.cos(3 * a + phase) + 0.064 * Math.sin(5 * a + 0.07 * i))
        const x = r * Math.cos(a),
          y = r * Math.sin(a)
        return [
          cx + x * 0.84 - y * 0.42,
          (cy + y + 0.28 * x + 21 * Math.sin((x + y * 0.3) / 50)) * scale,
        ]
      })
      const shade = cy < 300 ? (i % 5 ? 0x9861f2 : 0xe894fe) : i % 5 ? 0x9357d9 : 0x8142ce
      p.stroke(path, (i % 5 ? 1.05 : 2.1) * Math.sqrt(scale), shade)
    }
  }
  if (sleeve) return
  if (back) {
    insignia(p, 0, 470, 60, iris)
    word(p, 'STROM', 0, 404, 138, 25, iris, 2.9, 0)
  } else {
    insignia(p, 71, 455, 53, iris)
    word(p, 'STROM', -78, 455, 72, 14, iris, 2.9, 0)
  }
}

function body(p: Print, style: RiderStyle, colors: Colors, back: boolean) {
  p.panel = back ? 'back' : 'front'
  switch (style.kit) {
    case 'rhein':
      rhein(p, back)
      break
    case 'leader':
      leader(p, back)
      break
    case 'tide':
      tide(p, back)
      break
    case 'alpine':
      alpine(p, back)
      break
    case 'violet':
      violet(p, false, back)
      break
    default: {
      p.band(0, 640, colors.neck)
      if (back) {
        word(p, 'STROM', 0, 421, 139, 28, colors.trim, 1, 0.25)
        word(p, 'DÜSSELDORF', 0, 389, 101, 8, colors.trim, 4, 0)
      } else insignia(p, 72, 453, 49, colors.trim)
    }
  }
  // Heat-bonded lower band and stand collar.
  p.band(60, 50, colors.hem)
  p.band(109, 1.7, blend(colors.hem, night, 0.34))
  p.band(112, 1, blend(colors.hem, ivory, 0.28))
  p.band(578, 40, colors.neck)
  p.band(579, 1.5, blend(colors.neck, night, 0.36))
  p.band(600, 2.5, colors.trim)
  if (back) {
    // Woven maker's tab on the centre pocket.
    p.rect(-24, 135, 48, 19, colors.label)
    word(p, 'STROM', 0, 144, 37, 8, colors.ink, 0.84)
  }
  p.weave()
}

function sleeve(p: Print, style: RiderStyle, colors: Colors, left: boolean) {
  p.panel = left ? 'left' : 'right'
  const x = left ? 36 : -36
  switch (style.kit) {
    case 'rhein':
      p.band(-10, 300, ivory)
      p.band(0, 34, red)
      p.band(40, 4, red)
      p.band(48, 2, red)
      insignia(p, x, 92, 48, red)
      break
    case 'leader':
      p.gradient([0, 0xf79906], [248, 0xffc408])
      p.band(0, 6, night)
      if (left) {
        p.band(34, 28, night)
        p.band(66, 4, night)
        word(p, 'STROM', x, 48, 63, 13, gold)
      } else insignia(p, x, 86, 43, night)
      break
    case 'alpine':
      p.gradient([0, ivory], [60, ivory], [61, rust], [270, 0x8c281c])
      alpineBands(p, 32)
      p.band(0, 5, pine)
      break
    case 'tide':
      p.band(-10, 300, navy)
      for (let i = 0; i < 24; i++) {
        const y = 43 + i * 4.5
        p.stroke(
          curve(-155, y, -52, y + 65, 43, y - 49 + i * 1.6, 155, y),
          i % 6 ? 1.45 : 3,
          blend(surf, 0x12507d, i / 24),
        )
      }
      p.band(0, 5, surf)
      word(p, 'STROM', x, 18, 57, 11, surf)
      break
    case 'violet':
      violet(p, true, false)
      p.band(0, 35, iris)
      insignia(p, x, 18, 32, lilac)
      break
    default:
      p.band(-10, 300, colors.neck)
      p.band(0, 34, blend(colors.neck, night, 0.16))
      if (left) p.band(34, 7, colors.trim)
      insignia(p, x, 76, 44, colors.trim)
  }
  p.band(31, 1, blend(colors.hem, night, 0.32))
  if (style.kit !== 'alpine') p.band(33, 1, blend(colors.hem, ivory, 0.35))
  p.weave()
}

export function jerseyPrint(style: RiderStyle, colors: Colors = palette(style)) {
  if ('club' in colors) return clubPrint(colors.club)
  const sheet = new Print()
  for (const first of [true, false]) {
    body(sheet, style, colors, first)
    sleeve(sheet, style, colors, first)
  }
  return sheet.texture()
}

// The shop and the moving rider can be on screen simultaneously. Hold only
// the designs actually in use, including a separate key for each custom dye.
type Textile = { map: DataTexture; normalMap: DataTexture; users: number }
const textiles = new Map<string, Textile>()

/** Styles with the same key share one print. */
export function printKey(style: RiderStyle, colors: Colors = palette(style)) {
  if ('club' in colors) return colors.club.key
  return !style.kit || style.kit === 'solid' ? style.jersey.toLowerCase() : style.kit
}
export const isPrinted = (key: string) => textiles.has(key)

export function dress(
  material: MeshStandardMaterial,
  style: RiderStyle,
  colors: Colors,
  print?: Uint8Array<ArrayBuffer>,
) {
  const key = printKey(style, colors)
  const textile = textiles.get(key) ?? {
    map: print ? printedTexture(print) : jerseyPrint(style, colors),
    normalMap: jerseyKnit(),
    users: 0,
  }
  if (!textile.users) textiles.set(key, textile)
  textile.users++
  material.map = textile.map
  material.normalMap = textile.normalMap
  function release() {
    material.removeEventListener('dispose', release)
    if (--textile.users) return
    textiles.delete(key)
    textile.map.dispose()
    textile.normalMap.dispose()
  }
  material.addEventListener('dispose', release)
}
