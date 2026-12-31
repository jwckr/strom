import { paint } from '../grafenberg/site'

/** One metre is 50 texels. The west end has three high windows above
 * a stepped round portal, with blind rosettes in both aisles. */
export function westEnd() {
  return paint(1120, 1120, (g) => {
    g.translate(560, 1120)
    g.scale(50, -50)
    const stone = '#ba644d',
      white = '#f6ead7',
      shade = '#85402f',
      dark = '#343331'
    function fill(x: number, y: number, w: number, h: number, color: string) {
      g.fillStyle = color
      g.fillRect(x, y, w, h)
    }
    function arch(x: number, y: number, r: number, top: number, color: string) {
      g.fillStyle = color
      g.beginPath()
      g.moveTo(x - r, y)
      g.lineTo(x - r, top)
      g.arc(x, top, r, Math.PI, 0, true)
      g.lineTo(x + r, y)
      g.closePath()
      g.fill()
    }
    function disc(x: number, y: number, r: number, color: string) {
      g.fillStyle = color
      g.beginPath()
      g.arc(x, y, r, 0, Math.PI * 2)
      g.fill()
    }
    function rose(x: number, y: number, r: number) {
      disc(x, y, r, '#c29b59')
      for (let j = 0; j < 8; j++) {
        const a = (Math.PI * j) / 4
        disc(x + Math.cos(a) * r * 0.58, y + Math.sin(a) * r * 0.58, r * 0.32, white)
      }
      disc(x, y, r * 0.61, white)
    }
    fill(-11.2, 0, 22.4, 22.4, stone)
    for (let i = 1; i < 110; i++) fill(-11.2, i / 5, 22.4, 0.024, '#9f4f3d')
    for (const sign of [-1, 1]) {
      const x = sign * 8.46
      arch(x, 0, 2.1, 5.25, white)
      rose(x, 4.52, 1.43)
      disc(x, 6.6, 0.5, '#b3a68e')
      disc(x, 6.6, 0.32, dark)
    }
    fill(-4.37, 0, 8.74, 7.3, white)
    for (const sign of [-1, 1]) {
      // Paired blind arches on either side of the highest lancet.
      const x = sign * 3.08
      for (const u of [-0.618, 0.618]) {
        arch(x + u, 7.43, 0.63, 15.75, shade)
        arch(x + u, 7.43, 0.63, 15.63, white)
      }
    }
    arch(0, 7.43, 1.29, 15.07, shade)
    arch(0, 7.43, 1.29, 14.95, white)
    for (const x of [-3.08, 0, 3.08]) {
      const head = x ? 13.16 : 14.8
      const r = x ? 0.57 : 0.76
      arch(x, 8.32, r, head, '#9a816a')
      arch(x, 8.42, r - 0.09, head, '#392b28')
      arch(x, 8.56, r - 0.22, head, '#232833')
      for (let j = 9; j < head + 0.3; j += 0.7) fill(x - r + 0.2, j, 2 * r - 0.4, 0.05, '#534947')
      fill(x - 0.026, 8.6, 0.052, head - 8.3, '#635a52')
    }
    for (let j = -3; j <= 3; j++) {
      const x = j * 1.17
      const y = 20.22 - 1.11 * Math.abs(j)
      arch(x, 16.98, 0.47, y, white)
      if (j % 2 === 0) {
        disc(x, y - 0.45, 0.33, dark)
        rose(x, y - 0.45, 0.27)
      }
    }
    fill(-5.65, 7.25, 11.3, 0.13, '#796256')
    fill(-5.65, 7.38, 11.3, 0.16, '#c6b7a3')
    fill(-11.2, 0, 22.4, 0.76, '#4e413d')
    ;['#bcb4a5', dark, '#d7cdbb', dark, '#aa8e69', dark, '#ccbaa5', '#291d19'].forEach((color, j) => {
      arch(0, 0, 2.64 - j * 0.16, 4.11, color)
    })
    for (let j = -6; j <= 6; j++) fill(j * 0.21 - 0.033, 0, 0.068, 3.76, '#553425')
    fill(-0.035, 0, 0.07, 3.78, '#120e0b')
    for (const sign of [-1, 1]) {
      fill(sign * 0.19 - 0.035, 1.48, 0.07, 0.47, '#d5a555')
      fill(sign * 2.15 - 0.63, 3.94, 1.26, 0.14, '#ad863e')
    }
  })
}
