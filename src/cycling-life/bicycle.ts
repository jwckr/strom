import { arm, axle, crankY, crankZ, Form, Joint, legX, sides, tau, type Fit, type Point } from './form'

const black = 0x20232b,
  rim = 0x3e454d,
  silver = 0xa9b8bc,
  leather = 0x7f412a,
  ivory = 0xffecd0
const bracket: Point = [0, crankY, crankZ]

function wheel(g: Form, f: Fit, front: boolean) {
  const z = front ? -f.reach : f.reach
  const sidewall = f.gravel ? 0xc38a56 : f.market ? 0xeed6aa : black
  const w = f.gravel ? 0.022 : f.sport ? 0.015 : 0.02
  const inside = f.sport && !f.gravel ? 0.284 : 0.298
  const metal = f.sport ? rim : silver
  g.joint = front ? Joint.front : Joint.rear
  // Section from spoke bed over the sidewall and tread to the other lip.
  const profile: [number, number, number][] = g.far
    ? [
        [0.292, 0.014, black],
        [0.347, 0.022, black],
        [0.347, -0.022, black],
        [0.292, -0.014, black],
        [0.292, 0.014, black],
      ]
    : g.close
      ? [
          [inside, 0, rim],
          [inside + 0.007, 0.011, rim],
          [0.318, 0.013, metal],
          [0.32, 0.014, metal],
          [0.321, w, sidewall],
          [0.335, w, sidewall],
          [0.336, w, black],
          [0.347, w * 0.68, black],
          [axle, 0, black],
          [0.347, -w * 0.68, black],
          [0.336, -w, black],
          [0.335, -w, sidewall],
          [0.321, -w, sidewall],
          [0.32, -0.014, metal],
          [0.318, -0.013, metal],
          [inside + 0.007, -0.011, rim],
          [inside, 0, rim],
        ]
      : [
          [inside, 0, rim],
          [0.322, w, sidewall],
          [0.339, w, black],
          [axle, 0, black],
          [0.339, -w, black],
          [0.322, -w, sidewall],
          [inside, 0, rim],
        ]
  g.surface(profile.length, g.count(44, 26, 16), (i, a) => {
    const [r, x, c] = profile[i]
    g.vertex(x, axle + r * Math.cos(a), z + r * Math.sin(a), c)
  })
  const hub = (x: number): Point => [x, axle, z]
  const at = (a: number, r: number, x = 0): Point => [x, axle + r * Math.cos(a), z + r * Math.sin(a)]
  g.bar(hub(-0.046), hub(0.046), 0.022, metal)
  const spokes = g.count(24, 12, 5)
  for (let i = 0; i < spokes; i++) {
    const sign = i % 2 ? 1 : -1
    const a = (tau * i) / spokes
    g.bar(hub(sign * 0.028), at(a, inside + 0.01), g.close ? 0.00135 : 0.002, rim, 0.0013, 3)
  }
  if (!g.far) {
    // Off-centre details give a readable rolling phase through the fork.
    for (const s of sides) {
      const angle = front ? 0.45 : 2.55
      const x = s * 0.014
      g.bar(at(angle, inside + 0.014, x), at(angle + 0.18, inside + 0.014, x), 0.0045, ivory)
      if (!f.sport)
        g.oval(at(angle + 2.6, 0.245, 0.003 * s), 0.006, 0.014, 0.042, 0xffa01b, angle + 2.6, 6, 3)
    }
    g.bar(at(0, inside), at(0, inside - 0.038), 0.004, black)
  }
  if (g.close) {
    g.tube(
      hub(-0.038),
      hub(-0.034),
      [
        [0, 0.047],
        [0, 0.068],
        [1, 0.068],
        [1, 0.047],
        [0, 0.047],
      ],
      silver,
      20,
    )
    for (let i = 0; i < 5; i++) {
      const a = (i * tau) / 5
      g.bar(hub(-0.036), at(a, 0.049, -0.036), 0.005, silver, 0.008, 4)
    }
  }
  g.joint = Joint.frame
  if (!f.sport && !g.far) {
    const from = front ? -0.82 : -2.3,
      to = front ? 2.36 : 1.9
    const n = g.count(24, 13, 8)
    g.surface(n + 1, g.close ? 8 : 4, (i, a) => {
      const t = from + ((to - from) * i) / n
      const r = 0.371 - 0.006 * Math.sin(a) - 0.009 * Math.cos(a) ** 2
      g.vertex(
        0.029 * Math.cos(a),
        axle + r * Math.cos(t),
        z + r * Math.sin(t),
        f.market ? f.paint : black,
      )
    })
    for (const s of sides) g.bar(hub(s * 0.038), at(to - 0.35, 0.368, s * 0.02), 0.0035, silver)
  }
}

function drivetrain(g: Form, f: Fit) {
  const x = 0.061
  if (!g.far) {
    g.bar([x, axle, f.reach], [x + 0.009, axle, f.reach], 0.048, rim)
    for (const s of sides)
      g.bar([x, crankY + s * 0.096, crankZ], [x, axle + s * 0.046, f.reach], 0.005, rim)
    if (f.market) g.oval([x, 0.379, 0.258], 0.021, 0.042, 0.32, 0x337f78, -0.056, 10)
  }
  g.joint = Joint.crank
  if (!g.far) {
    const center = (x: number): Point => [x, crankY, crankZ]
    g.tube(
      center(0.057),
      center(0.069),
      [
        [0, 0.078],
        [0, 0.099],
        [1, 0.099],
        [1, 0.078],
        [0, 0.078],
      ],
      f.sport ? black : silver,
      g.close ? 24 : 12,
    )
    for (let i = 0; i < 5; i++) {
      const a = (tau * i) / 5
      g.bar(
        center(0.065),
        [0.065, crankY + 0.085 * Math.cos(a), crankZ + 0.085 * Math.sin(a)],
        0.014,
        rim,
        0.008,
        5,
      )
    }
  }
  for (const s of sides) {
    const a: Point = [s * 0.076, crankY, crankZ]
    const b: Point = [s * 0.076, crankY + s * arm, crankZ]
    g.bar(a, b, 0.021, f.market ? silver : black, 0.013)
    g.bar(b, [s * 0.14, b[1], b[2]], 0.012, black)
    g.joint = s === 1 ? Joint.rightPedal : Joint.leftPedal
    g.oval([s * legX, b[1], b[2]], 0.051, 0.012, 0.05, black, 0, 6, 3)
    g.joint = Joint.crank
  }
  g.joint = Joint.frame
}

function barCentre(f: Fit): Point {
  const [, h, z] = f.grip
  return [0, h - (f.sport ? 0.035 : 0.018), f.market ? -0.447 : f.sport ? z + 0.112 : z]
}

// The city bikes already have a lens above the mudguard. On sports
// bikes the lamp sits at the centre of the bars. Forward in the bind pose is -Z.
export function headlight(g: Form, f: Fit) {
  g.joint = Joint.frame
  const centre = barCentre(f)
  const y = f.sport ? centre[1] : 0.78
  const z = f.sport ? centre[2] - 0.05 : -f.reach - 0.082
  if (f.sport && !g.far) g.bar(centre, [0, y, z], 0.024, black, 0.033, 8)
  const lens: Point[] = []
  for (let i = 0; i < 8; i++) {
    const a = (i * tau) / 8
    lens.push([0.033 * Math.sin(a), y + 0.033 * Math.cos(a), z])
  }
  g.panel(lens, 0xffffff, 3)
}

function cockpit(g: Form, f: Fit, top: Point) {
  const [width, h, z] = f.grip
  const centre = barCentre(f)
  g.line([top, [0, centre[1] - 0.035, top[2] + 0.025], centre], 0.018, rim)
  for (const s of sides) {
    const x = width * s
    if (f.sport) {
      const tape = f.gravel ? 0x493e47 : black
      g.line(
        [centre, [x * 0.88, h - 0.027, z + 0.105], [x, h - 0.025, z + 0.073], [x, h - 0.016, z + 0.014]],
        0.016,
        tape,
      )
      g.line(
        [
          [x, h - 0.023, z + 0.032],
          [x, h - 0.044, z - 0.012],
          [x * 1.03, h - 0.071, z - 0.022],
          [x * 1.04, h - 0.099, z - 0.014],
          [x * 1.06, h - 0.127, z + 0.002],
          [x * 1.08, h - 0.143, z + 0.027],
          [x * 1.1, h - 0.148, z + 0.104],
        ],
        0.015,
        tape,
      )
      if (!g.far) g.oval([x * 1.1, h - 0.148, z + 0.104], 0.015, 0.015, 0.007, black, 0, 7)
      g.bar([x, h - 0.043, z - 0.012], [x, h + 0.03, z - 0.03], 0.021, black, 0.014)
      if (!g.far)
        g.line(
          [
            [x, h - 0.025, z - 0.042],
            [x, h - 0.089, z - 0.055],
            [x * 1.05, h - 0.125, z - 0.044],
          ],
          0.006,
          rim,
        )
    } else {
      const inner: Point = [x * 0.68, h - 0.016, z - (f.market ? 0.052 : 0)]
      g.line([centre, [x * 0.6, h - 0.035, centre[2]], inner], 0.013, silver)
      g.bar(inner, [x * 1.18, h - 0.012, z + (f.market ? 0.026 : 0)], 0.017, f.market ? leather : black)
      if (!g.far)
        g.line([inner, [x * 0.79, h - 0.023, z - 0.069], [x * 1.11, h - 0.026, z - 0.052]], 0.006, rim)
    }
    if (!g.far && !f.sport) {
      g.line(
        [
          [x * 0.75, h - 0.02, z - 0.044],
          [x * 0.5, h - 0.2, z - 0.072],
          [0, 0.724, top[2] - 0.07],
        ],
        0.003,
        black,
        4,
      )
    }
  }
  if (!f.sport && !g.far) {
    g.bar([0, 0.78, -f.reach + 0.155], [0, 0.78, -f.reach + 0.053], 0.014, rim)
    g.bar([-0.16, h - 0.026, centre[2]], [-0.16, h + 0.019, z - 0.037], 0.009, rim)
    g.bar([0, 0.78, -f.reach + 0.07], [0, 0.78, -f.reach - 0.066], 0.039, rim)
    g.oval([0, 0.78, -f.reach - 0.069], 0.032, 0.032, 0.011, ivory)
    g.oval([-0.16, h + 0.019, z - 0.037], 0.024, 0.019, 0.024, silver)
  }
}

function basket(g: Form, f: Fit) {
  const p: Point = [0, 0.818, -0.64]
  const straw = 0xad6634,
    edge = 0x77412b
  g.loft(
    p,
    [
      [0, 0.126, 0.097],
      [0.018, 0.143, 0.111],
      [0.175, 0.181, 0.137],
      [0.19, 0.176, 0.136, 0, edge],
      [0.188, 0.154, 0.119, 0, edge],
      [0.07, 0.116, 0.085],
      [0.06, 0, 0],
    ],
    straw,
    0,
    g.count(24, 12, 8),
    true,
  )
  if (g.close) {
    for (let i = 0; i <= 7; i++) {
      const h = 0.025 + i * 0.022,
        rx = 0.147 + i * 0.005,
        rz = 0.116 + i * 0.0037
      g.loft(
        p,
        [
          [h - 0.005, rx - 0.003, rz - 0.003],
          [h, rx + 0.002, rz + 0.002],
          [h + 0.005, rx - 0.003, rz - 0.003],
        ],
        i % 2 ? 0xd09050 : 0xc78748,
        0,
        20,
        true,
      )
    }
    for (let i = 0; i < 16; i++) {
      const a = ((i + 0.5) * tau) / 16
      const shape = (v: number) => Math.sign(v) * Math.sqrt(Math.abs(v))
      const x = shape(Math.cos(a)),
        z = shape(Math.sin(a))
      g.bar(
        [0.143 * x, 0.831, p[2] + 0.114 * z],
        [0.185 * x, 1.005, p[2] + 0.142 * z],
        0.004,
        edge,
        0.004,
        4,
      )
    }
    for (const s of sides) g.bar([s * 0.041, axle, -f.reach], [s * 0.128, 0.82, -0.67], 0.005, rim)
  }
  if (g.far) {
    g.oval([-0.066, 1.05, -0.65], 0.073, 0.052, 0.076, 0xdc4453)
    return
  }
  // Brown paper parcel and tulips, visible above the rim against the coat.
  g.loft(
    [0.076, 0.97, -0.63],
    [
      [-0.04, 0.057, 0.063],
      [0.087, 0.067, 0.074],
      [0.09, 0, 0, 0, edge],
    ],
    0xdab075,
    0.14,
    8,
    true,
  )
  for (let i = 0; i < 7; i++) {
    const x = -0.087 + Math.cos(i * 2.39) * 0.07,
      z = -0.65 + Math.sin(i * 2.39) * 0.062
    const h = 1.069 + 0.044 * Math.cos(i * 3.86)
    g.bar([-0.061, 0.968, -0.634], [x, h, z], 0.007, 0x466730)
    g.oval([x, 1.022, z], 0.021, 0.051, 0.018, 0x527f41, i % 2 ? -0.6 : 0.82, 5, 3)
    g.oval([x, h, z], 0.025, 0.034, 0.026, [0xef4550, 0xffccb9, 0xc52c47][i % 3], 0.3, 6, 4)
  }
}

export function bicycle(g: Form, f: Fit) {
  wheel(g, f, true)
  wheel(g, f, false)
  drivetrain(g, f)
  const seat: Point = [0, 0.765, f.hipZ - 0.037]
  const head: Point = [0, f.sport ? 0.779 : 0.86, -f.reach + 0.173]
  const fork: Point = [0, 0.648, -f.reach + 0.104]
  const saddle: Point = [0, f.hipY - 0.087, f.hipZ]
  g.bar(bracket, seat, 0.019, f.paint, 0.016)
  g.bar(seat, saddle, 0.014, rim)
  g.loft(
    saddle,
    [
      [-0.036, 0.045, 0.086],
      [-0.014, 0.078, 0.13, -0.032],
      [0.009, 0.076, 0.126, -0.03],
      [0.023, 0.043, 0.082],
    ],
    f.market ? leather : black,
    0,
    g.count(12, 8, 6),
  )
  g.bar(bracket, fork, f.market ? 0.022 : 0.027, f.paint, 0.021)
  if (f.market) g.line([[0, 0.47, 0.12], [0, 0.48, -0.01], [0, 0.54, -0.174], head], 0.015, f.paint)
  else g.bar(seat, head, 0.016, f.paint, 0.021)
  g.bar(fork, head, 0.025, f.paint)
  if (!g.far) {
    g.bar([-0.075, crankY, crankZ], [0.075, crankY, crankZ], 0.036, rim)
    g.bar([0, 0.668, fork[2] + 0.01], [0, 0.7, fork[2] + 0.027], 0.027, ivory)
    if (f.sport) {
      const bottle: Point = [0, 0.419, 0.068]
      g.tube(
        bottle,
        [0, 0.634, 0.12],
        [
          [0, 0.029],
          [0.03, 0.035],
          [0.58, 0.036],
          [0.62, 0.036, f.accent],
          [0.73, 0.034, f.accent],
          [0.76, 0.03],
          [0.86, 0.031],
          [0.88, 0.034, rim],
          [0.96, 0.029, rim],
          [1, 0.01, black],
        ],
        ivory,
      )
      if (f.gravel) {
        g.loft(
          [0, 0.69, -0.101],
          [
            [-0.079, 0.024, 0.094, 0.069],
            [-0.043, 0.044, 0.171, 0.053],
            [0.047, 0.046, 0.202],
            [0.054, 0.046, 0.2, 0, 0xbc8253],
            [0.071, 0.041, 0.201],
          ],
          0x303743,
          0,
          10,
          true,
        )
      }
    }
  }
  for (const s of sides) {
    const rear: Point = [s * 0.043, axle, f.reach]
    g.bar(rear, [s * 0.033, crankY, crankZ], 0.011, f.paint, 0.016)
    g.bar(rear, seat, 0.009, f.paint, 0.012)
    const hub: Point = [s * 0.041, axle, -f.reach]
    const bend: Point = [s * 0.043, 0.607, fork[2] - 0.006]
    g.bar(hub, bend, 0.012, f.paint, 0.019)
    g.bar(bend, fork, 0.019, f.paint)
    if (!f.sport && !g.far) {
      g.bar(rear, [s * 0.061, 0.75, 0.688], 0.007, rim)
      g.bar(rear, [s * 0.061, 0.75, 0.422], 0.006, rim)
      g.bar([s * 0.061, 0.746, 0.334], seat, 0.006, rim)
      g.bar([s * 0.061, 0.75, 0.688], [s * 0.061, 0.746, 0.334], 0.009, rim)
    }
  }
  if (!f.sport && !g.far) {
    for (const z of [0.334, 0.52, 0.688]) g.bar([-0.063, 0.748, z], [0.063, 0.748, z], 0.007, rim)
    g.oval([0, 0.726, 0.696], 0.041, 0.025, 0.014, 0xbc302b, 0, 8)
  }
  cockpit(g, f, head)
  if (f.market) basket(g, f)
}
