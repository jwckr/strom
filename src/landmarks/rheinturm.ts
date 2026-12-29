import { BufferGeometry, Float32BufferAttribute, Points, PointsMaterial } from 'three'
import { framed, glass, lit, radial, shaft, TAU, warm, type Finish, type Masonry, type P } from './geometry'

const concrete = shaft.color
const rim = 0xd7d4ca
const shadow = 0x484548
const bearing = -1.03 // faces the Altstadt
/** Real milliseconds from dark to full brightness after the switch to dusk. */
export const FADE_IN_MS = 1400
const radius = (y: number) => 8.7 - 4.4 * (y - 6) / 144

export function rheinturm(b: Masonry) {
  const segment = (base: number, r: number, top: number, rt: number, f: Finish) =>
    b.ring(0, 0, base, r, top, rt, f, 56)
  const belt = (y: number, h: number, r: number, f: Finish) =>
    b.drum(0, 0, y, y + h, r, f, 56)
  segment(-6, 13.5, 0, 13.5, shadow)
  segment(0, 13.5, 6, 9.2, 0x9ca6a8)
  segment(6, 9.2, 6.35, radius(6.35), rim)
  segment(6.35, radius(6.35), 147, radius(147), shaft)
  // Tangent transition into the chalice, then the open and glazed levels.
  segment(147, radius(147), 150, 4.3, concrete)
  segment(150, 4.3, 153, 4.65, concrete)
  segment(153, 4.65, 156, 5.57, concrete)
  // Reflected light under the basket stops short of the clock. Vary broad
  // sectors of the restaurant, retaining the existing fine glazing bars.
  const dining = warm(glass(0x4c5860), ([x,y,z]) => {
    const a = Math.atan2(z,x)
    return (.3 + .14 * Math.cos(5*a) + .09 * Math.sin(9*a)) * (y < 176 ? .42 : 1)
  })
  segment(156, 5.57, 165.8, 11.24, warm(concrete, ([,y]) => -.014*(y-156)))
  segment(165.8, 11.24, 166.25, 12.35, warm(rim, -.17))
  segment(166.25, 12.35, 169.1, 13.94, shadow)
  segment(169.1, 13.94, 169.6, 14.22, rim)
  segment(169.6, 14.22, 174.1, 15.96, warm(glass(0x263e50), ([x,y,z]) =>
    (.09 + .055*Math.cos(8*Math.atan2(z,x))) * (y < 172 ? .35 : 1)))
  segment(174.1, 15.96, 174.5, 16.12, shadow)
  segment(174.5, 16.12, 178.85, 17.72, dining)
  segment(178.85, 17.72, 179.4, 17.75, rim)
  segment(179.4, 17.75, 179.5, 8.25, shadow)
  segment(179.5, 8.25, 186.9, 7.3, 0x999590)
  segment(186.9, 6.4, 194.4, 5.35, 0x67636a)
  for (const [y, r] of [[186.9, 15.25], [194.4, 13.25]]) {
    segment(y - 1.55, r * .46, y - .54, r, 0x68636e)
    belt(y - .55, .55, r, rim)
    segment(y - .71, r - .52, y - .61, r + .02, lit(0x9aa9db))
    segment(y - .61, r + .02, y - .36, r + .02, lit(0xb9ccea))
    b.tier = 1
    segment(y + .78, r - .18, y + .86, r - .18, rim)
    for (let k = 0; k < 36; k++) {
      const a = TAU * k / 36
      b.beam(radial(0, y, 0, a, r - .18), radial(0, y + .86, 0, a, r - .18), .095, rim)
      b.beam(radial(0, y - 1.63, 0, a, r * .46), radial(0, y - .76, 0, a, r - .82), .17, 0x87808b)
    }
    b.tier = 0
  }
  segment(194.4, 3.4, 218.4, 2.1, 0xdfdad0)
  segment(218.4, 2.1, 222.6, .99, 0xe15c3b)
  segment(222.6, .99, 226, .96, 0xb83229)
  segment(226, .96, 233.3, .89, 0xfff9ea)
  segment(233.3, .89, 240.5, .82, 0xca362b)
  b.disk(0, 0, 240.5, .82, lit(0xff3526), 12)
  segment(178.33, 17.58, 178.84, 17.79, lit(0xffc073))
  segment(169.11, 14.05, 169.47, 14.24, lit(0xffbc68))
  segment(174.22, 16.08, 174.43, 16.18, lit(0xb6835c))
  for (let j = 0; j < 72; j++) {
    const a = TAU * j / 72
    const stripe = (lo: number, r: number, hi: number, rt: number, width: number, f: Finish) =>
      b.quad(radial(0, lo, 0, a, r, -width), radial(0, hi, 0, a, rt, -width),
             radial(0, hi, 0, a, rt, width), radial(0, lo, 0, a, r, width), f)
    if (j % 7 === 0 || j % 5 === 1) stripe(174.58, 16.2, 178.3, 17.61, .65, lit(0xbf8048))
    if (j % 3 !== 0) stripe(177.71, 17.39, 178.32, 17.65, .66, lit(0xffc088))
    if (j % 4 === 3) stripe(173.13, 15.65, 173.73, 15.92, .57, lit(0xa5663b))
    b.tier = 1
    stripe(169.5, 14.28, 178.87, 17.83, .081, rim)
    stripe(166.2, 12.43, 169.15, 14.02, .055, 0xb1a699)
    if (j % 6 === 0) {
      for (const y of [187, 194.4]) {
        const p = radial(0, y, 0, a, y === 187 ? 14.5 : 12.8)
        b.beam(p, [p[0], y + 2.7 + (j % 4) * .68, p[2]], .24, rim)
      }
      b.roundel(radial(0, 190.74, 0, a, 6.48), a, 1, rim)
      for (const [y, r] of [[157, 6.25], [160, 7.96]])
        b.panel(radial(0, y, 0, a, r), a, .79, .84, 0x353639)
    }
    b.tier = 0
  }

  b.tier = 1
  for (let j = 0; j < 62; j++) {
    const y = 3.65 + 2.5 * j
    if (y > 6 && y < 150) b.panel(radial(0, y, 0, bearing, radius(y) + .04), bearing, .58, .58, shadow)
  }
  belt(0, 3.53, 13.63, 0x929e9f)
  belt(3.53, .23, 14.18, rim)
  for (let j = 0; j < 24; j++) {
    const a = TAU * j / 24
    if (j % 6 === 2) {
      b.panel(radial(0, 1.55, 0, a, 13.74), a, 3.29, 3.09, warm(framed(0x203949), .54))
      b.box(...radial(0, 3.22, 0, a, 14.22), 2.68, .21, 4.51, 0xd1d3cb, a)
    } else {
      b.roundel(radial(0, 1.93, 0, a, 13.74), a, .69, glass(0x1f343f))
    }
  }
  b.tier = 2
  for (let j = 0; j < 48; j++) {
    const a = TAU * j / 48
    b.beam(radial(0, 3.77, 0, a, 13.59), radial(0, 4.77, 0, a, 13.59), .07, rim)
  }
  segment(4.72, 13.59, 4.8, 13.59, rim)
  for (let j = 0; j < 7; j++) {
    const a = TAU * j / 7
    b.beam(radial(0, 194.4, 0, a, 3.45), radial(0, 218.2, 0, a, 2.16), .16, 0x887f73)
  }
}

/** From bottom to top, ones then tens for seconds, minutes and hours.
 * Dark by day and at sunset. setDusk is the switch of all other city lights. */
export function towerLights() {
  const position: number[] = []
  const color: number[] = []
  const add = (p: P, r: number, g: number, b: number) => {
    position.push(...p)
    color.push(r, g, b)
  }
  const banks = [[41.15, 9], [66.15, 5], [81.15, 9], [106.15, 5], [121.15, 9], [146.15, 2]]
  for (const [base, count] of banks) {
    for (let i = 0; i < count; i++) {
      const y = base + 2.5 * i
      add(radial(0, y, 0, bearing, radius(y) + .22), 0, 0, 0)
    }
  }
  for (const y of [63.65, 103.65, 143.65]) add(radial(0, y, 0, bearing, radius(y) + .23), 4, .94, .08)
  for (const y of [78.65, 118.65, 186.65]) {
    for (let i = 0; i < 4; i++) add(radial(0, y, 0, bearing + i * TAU / 4, y > 180 ? 15.42 : radius(y) + .22), 6, .055, .01)
  }
  add([0, 240.5, 0], 8, .04, .02)
  const geometry = new BufferGeometry()
  const colors = new Float32BufferAttribute(color, 3)
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3))
  geometry.setAttribute('color', colors)
  const material = new PointsMaterial({ size: 2.5, vertexColors: true, transparent: true, depthWrite: false })
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace('#include <fog_vertex>',
      `gl_PointSize = clamp(gl_PointSize, 3.1, 11.);
       #include <fog_vertex>`)
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>',
      `#include <color_fragment>
       if (diffuseColor.r < .01) discard;
       diffuseColor.a *= 1. - smoothstep(.18, .5, length(gl_PointCoord - .5));`)
  }
  const points = new Points(geometry, material)
  points.name = 'Lichtzeitpegel'
  points.visible = false
  let dusk = false
  let since = -Infinity
  let last = -1
  function update(seconds: number) {
    // Deterministic evening start for the simulator, independent of host timezone.
    const now = (19 * 3600 + 24 * 60 + 37 + Math.floor(seconds)) % 86400
    if (now === last) return
    last = now
    let index = 0
    for (let k = 0; k < banks.length; k++) {
      const value = Math.floor(now / 60 ** Math.floor(k / 2)) % 60
      const digit = k % 2 ? Math.floor(value / 10) : value % 10
      for (let j = 0; j < banks[k][1]; j++) {
        const on = j < digit ? 1 : 0
        colors.setXYZ(index++, on * 5, on * 4.3, on * 3.4)
      }
    }
    colors.needsUpdate = true
  }
  update(0)
  function setDusk(enabled: boolean) {
    if (enabled === dusk) return
    dusk = enabled
    since = performance.now()
    fade()
  }
  /** Follows real time, as the world clock stands still in a paused replay.
   * Only the opacity changes. The digits keep their buffer and colours. */
  function fade(settled = false) {
    if (settled) since = -Infinity
    const t = dusk ? Math.min(1, (performance.now() - since) / FADE_IN_MS) : 0
    const level = t * t * (3 - 2 * t)
    material.opacity = level
    points.visible = level > 0
    return level
  }
  return { points, update, setDusk, fade }
}
