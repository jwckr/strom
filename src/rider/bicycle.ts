import { Group, MeshStandardMaterial, type Skeleton, type Vector3 } from 'three'
import { Drive, cassette, chain, chainPositions, chainring, gap, guidePulley, jockeyPulley, lowerLink, plate, runLinks, steel, still, upperLink } from './drive'
import { lacquer, type Finishes } from './finishes'
import { follow, fork, frontAxle, frontEnd, frontHub, frontRotor, headBase, headEnd, headTop } from './fork'
import type { RiderStyle } from './index'
import { Surface, X, Y, mix, section, sides, tau, tint, v } from './geometry'

export const axle = v(0, .272, .095)
export const crankLength = .1725
// Cleat centre from the frame plane: 84 mm arm + 51.6 mm last + 2.4 mm clearance.
export const pedalWidth = .138
const pedalHalf = .013
export const tireRadius = .34
export const hood = (side: number) => v(side * .194, .947, -.547)
const black = 0x14161b, rubber = 0x23252b, carbon = 0x30333a, alloy = 0xa2a8b1
const rear = v(0, tireRadius, .502)
const seat = v(0, .787, .252), top = headTop, bottom = headBase
// The down tube runs straight into the middle of the head tube, clear of the front
// tyre. Distance from the bracket, half width, half depth. It is slimmest beside the
// tyre and deepens again until its lower edge meets the end of the head tube.
const neck = mix(bottom,top,.44)
const downTube = [
  [0,.039,.053],
  [.1,.028,.04],
  [.3,.0245,.0305],
  [.4,.0235,.0265],
  [.47,.023,.0255],
  [.54,.0235,.0265],
  [.62,.025,.032],
  [neck.distanceTo(axle),.02,.029],
]
const downAxis = neck.clone().sub(axle).normalize()
// Bottle axis above the tube axis. The gripping fingers need this room to the tube.
const bottleOffset = .089
// The rear edge of the seat tube is cut out along the tyre. Distance from the bracket,
// half width, then the reach to the front and the back. The front stays straight.
const seatAxis = seat.clone().sub(axle).normalize()
const seatTube = [
  [0,.031,.0558,.0558],
  [.058,.0251,.0452,.0432],
  [.09,.0219,.0394,.0336],
  [.1185,.019,.0342,.0277],
  [.15,.0185,.0333,.0235],
  [.184,.018,.0324,.0219],
  [.218,.0175,.0315,.0235],
  [.246,.0171,.0307,.0271],
  [.27,.0167,.03,.0288],
  [.3,.0162,.0291,.0291],
  [.3769,.015,.027,.027],
  [seat.distanceTo(axle),.022,.0396,.0396],
]
// The chainrings and cassette leave the right chainstay a narrow lane. Its width
// thins between tyre and rings and again beside the smallest cog. Centre x, y, z,
// then half width and half height. It starts in the shell wall behind the spindle
// and ends flat on the rear axle. The left one mirrors it, clear of its crank arm.
const chainStay = [
  [.0295,.2723,.1185,.011,.0235],
  [.03,.2728,.16,.0095,.0233],
  [.0322,.2768,.205,.0088,.0222],
  [.0405,.286,.265,.0086,.0202],
  [.0535,.2985,.33,.0082,.0184],
  [.0665,.3145,.4,.0068,.0175],
  [.0752,.3292,.46,.005,.0167],
  [.076,.34,.502,.0042,.0162],
]
// Both seatstays run straight from the seat tube to the outside of the cassette
// and the rotor. The flat lower end turns upright beside the hub, the upper end
// closes inside the seat tube.
const seatStay = [
  [.0757,.34,.502,.0042,.0145],
  [.0752,.3635,.4832,.0044,.0142],
  [.0695,.395,.458,.0052,.0134],
  [.0575,.466,.4012,.0058,.0113],
  [.043,.555,.33,.006,.0093],
  [.0338,.638,.2568,.0067,.0103],
  [.0295,.6585,.2384,.0075,.0116],
  [.0195,.6745,.2238,.0085,.0132],
  [.006,.69,.2097,.0065,.0125],
]
// Rounded plate around the rear axle. Its inner face stops short of the smallest cog
// and both stays end inside it.
const dropout = [[.0714,.0172],[.0726,.0186],[.0792,.0186],[.0804,.0172]]
const hubEnd = .066
const rearRotor = -.053
// Middle of the cog in use, the seventh of twelve. Both jockeys and the chain share it.
const chainLine = .0508
// Point on a circle around an axle, the angle running from the top to the back.
const around = (c: Vector3, x: number, r: number, a: number) => v(x,c.y+r*Math.cos(a),c.z+r*Math.sin(a))
interface Pulley { c: Vector3; r: number; way: number }
// Angle at which a straight run touches both pulleys. Way -1 turns against the wheel
// and counts its radius from the opposite side.
function tangent(a: Pulley, b: Pulley) {
  const y = b.c.y-a.c.y, z = b.c.z-a.c.z
  return Math.atan2(z,y)-Math.acos((a.way*a.r-b.way*b.r)/Math.hypot(y,z))
}
// Actual lens centres, shared with the two small additive glows at twilight.
export const rearLens = v(0, .866, .319)
export const frontLens = v(0, .879, -.525)

function lights(parts: Surface, fittings: Surface) {
  // Soft loop on the aero post, angled saddle and two flush lenses. Build
  // into the existing finishes to keep the number of draws unchanged.
  parts.tube([v(0,.857,.274),v(0,.875,.279)],.0163,rubber,12,1.8,X,.65)
  parts.tube([v(0,.866,.292),v(0,.866,.303),v(0,.866,.314)],
    [.013,.014,.012],black,12,1.62,X,.58)
  fittings.tube([v(0,.866,.313),v(0,.866,.317),rearLens],
    [.0118,.011,.009],0xc01524,12,1.62,X,.69)
  follow(true, parts, fittings)
  parts.tube([v(0,.879,-.454),v(0,.879,-.478),v(0,.879,-.508),v(0,.879,-.523)],
    [.017,.019,.018,.02],carbon,12,.87,X,.65)
  fittings.tube([v(0,.879,-.52),frontLens],[.0178,.016],0xe8f5fb,12,.88,X,.68)
  follow(false, parts, fittings)
}

function wheel(parent: Group, back: boolean, aero: boolean, materials: Finishes, caster = 0) {
  const group = new Group()
  parent.add(group)
  if (back) group.position.copy(rear)
  group.name = back ? 'Rear wheel' : 'Front wheel'
  const center = v()
  const rim = new Surface(),
    metal = new Surface(),
    tire = new Surface()
  const depth = aero ? 0.262 : 0.291
  const gap = aero ? 0.012 : 0.006
  // The unmarked slick is rotationally symmetric except for the loaded
  // contact patch. Keep that patch under the axle as the rim rotates.
  const casing = [
    [-0.011, 0.312],
    [-0.014, 0.317],
    [-0.0148, 0.322],
    [-0.0148, 0.323],
    [-0.0146, 0.327],
    [-0.013, 0.332],
    [-0.01, 0.336],
    [-0.006, 0.339],
    [0, tireRadius],
    [0.006, 0.339],
    [0.01, 0.336],
    [0.013, 0.332],
    [0.0146, 0.327],
    [0.0148, 0.323],
    [0.0148, 0.322],
    [0.014, 0.317],
    [0.011, 0.312],
  ]
  const rubberTones = [
    0x73492f, 0xb18a61, 0xaf8055, 0x211d1c, 0x29272a, 0x1e1f21, 0x262528, 0x27282b, 0x333337,
  ]
  tire.grid(
    128,
    casing.length,
    (a, j) => {
      const [x, r] = casing[j]
      const y = r * Math.cos(a),
        z = r * Math.sin(a)
      const compression = y < 0 ? 0.00048 * Math.max(0, 1 - (z / 0.046) ** 2) : 0
      return v(x, Math.max(-tireRadius, y - compression), z)
    },
    (_, j) => rubberTones[Math.min(j, casing.length - 1 - j)],
    true,
  )
  rim.lathe(
    center,
    [
      [-0.012, 0.314],
      [-0.014, 0.313],
      [-0.0145, 0.307],
      [-0.0135, depth + gap],
      [-0.009, depth + 0.003],
      [0, depth],
      [0.009, depth + 0.003],
      [0.0135, depth + gap],
      [0.0145, 0.307],
      [0.014, 0.313],
      [0.012, 0.314],
    ].reverse() as [number, number][],
    (_, j) => (j === 0 || j === 10 ? carbon : 0x1d2027),
    96,
  )
  // Low contrast, angled rim graphics also make wheel rotation legible.
  for (const s of sides) {
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        const a = (i * tau) / 3 + j * 0.065
        rim.grid(
          3,
          2,
          (u, k) => {
            const t = a + u * (0.054 - j * 0.01) + k * (aero ? 0.06 : 0.023)
            const r = k ? 0.306 : depth + gap
            return v(s * (0.0138 + 0.001 * k), r * Math.cos(t), r * Math.sin(t))
          },
          j === 0 ? 0x70747e : 0x434751,
          false,
          s > 0,
        )
      }
    }
  }
  const hub = back ? hubEnd : frontHub
  rim.line(v(-hub), v(hub), 0.013, black, 16)
  const count = aero ? 24 : 28
  for (const s of sides) {
    const flange = s > 0 && back ? 0.026 : s < 0 ? -0.026 : 0.036
    rim.line(v(flange - 0.003), v(flange + 0.003), 0.023, carbon, 20)
    metal.line(v(s * (hub - 0.01)), v(s * hub), 0.009, alloy, 12)
    for (let i = 0; i < count / 2; i++) {
      const t = (tau * (i * 2 + (s === 1 ? 1 : 0))) / count
      const a = t + (i % 2 ? 0.93 : -0.93)
      const end = v(0, depth * Math.cos(t), depth * Math.sin(t))
      const start = v(flange, 0.02 * Math.cos(a), 0.02 * Math.sin(a))
      // Both ends disappear, one in the flange and one under the nipple. They need no caps.
      rim.tube([start, end], 0.00115, carbon, 5, 1, undefined, 1, false)
      metal.line(mix(start, end, 0.975), end, 0.0016, alloy, 5)
    }
  }
  rim.line(v(0, -depth), v(0, -depth + 0.022), 0.0025, black)
  metal.line(v(0, -depth + 0.022), v(0, -depth + 0.026), 0.0027, alloy)
  const rotorX = back ? rearRotor : frontRotor
  rotor(metal, rotorX)
  const slick = tire.standard(group, 'Tyre and sidewalls', 0.79)
  rim.mesh(group, 'Carbon rim and spokes', materials.carbon)
  metal.standard(group, 'Rotor and hardware', 0.265, 0.67)
  return {
    group,
    spin(rotation: number, steering = 0) {
      group.rotation.set(-rotation, steering, 0, 'YXZ')
      slick.rotation.x = rotation - caster
    },
  }
}

// A 156 mm steel track, punched through both faces. Polar sectors share
// their boundary angles so the little windows read from either side.
function rotor(metal: Surface, x: number) {
  const count = 24,
    half = 0.00095
  const steel = 0xc3c7c7
  const radial = (r: number, t: number, side = 0) => v(x + side * half, r * Math.cos(t), r * Math.sin(t))
  metal.lathe(
    v(),
    [
      [x - half, 0.078],
      [x + half, 0.078],
    ],
    alloy,
    96,
  )
  metal.lathe(
    v(),
    [
      [x + half, 0.061],
      [x - half, 0.061],
    ],
    carbon,
    96,
  )
  for (let i = 0; i < count; i++) {
    const t = (tau * i) / count
    const hole = (a: number, s: number) =>
      radial(0.0695 + 0.003 * Math.cos(a), t + 0.061 * Math.sin(a), s)
    const edge = (a: number, s: number) => {
      const c = Math.cos(a),
        d = Math.sin(a)
      const scale = 1 / Math.max(Math.abs(c), Math.abs(d))
      return radial(0.0695 + 0.0085 * c * scale, t + (Math.PI / count) * d * scale, s)
    }
    for (const s of sides) {
      metal.grid(
        8,
        2,
        (a, j) => (j ? edge(a, s) : hole(a, s)),
        (_, j) => (j ? steel : alloy),
        true,
        s > 0,
      )
    }
    metal.grid(8, 2, (a, j) => hole(a, j ? 1 : -1), carbon, true, true)
    if (i % 4) continue
    const pin = radial(0.063, t + 0.45)
    metal.tube(
      [radial(0.014, t), radial(0.047, t + 0.28), pin],
      [0.002, 0.0016, 0.0017],
      carbon,
      8,
      4.2,
      X,
    )
    metal.line(
      pin.clone().addScaledVector(X, -0.002),
      pin.clone().addScaledVector(X, 0.002),
      0.0035,
      alloy,
      9,
    )
  }
}

function cockpit(parts: Surface, fittings: Surface, {bike, tape}: RiderStyle) {
  const overlap = tape ? tint(tape,.62) : black
  parts.tube([top, v(0,.866,-.349), v(0,.878,-.465)], [.027,.023,.022], black, 12, 1, X, .67)
  fittings.line(v(0,.855,-.354),v(0,.861,-.352),.025,carbon,16)
  for (const s of sides) {
    const p = (y: number, z: number, x = .194) => v(s*x, y, z)
    parts.tube([p(.878,-.465,0),p(.878,-.46,.12),p(.878,-.46,.16),p(.88,-.473,.185),p(.882,-.495)],
      [.015,.010,.011,.013,.014], black, 12, 1.65, Y, .8)
    const drop = [p(.88,-.485),p(.878,-.514),p(.86,-.544),p(.835,-.561),
      p(.808,-.566,.196),p(.781,-.555,.2),p(.765,-.533,.205),p(.759,-.498,.209),
      p(.754,-.456,.212),p(.749,-.412,.215)]
    parts.tube(drop,.0156,tape ?? rubber,12)
    for (let i = 1; i < drop.length; i++) {
      for (const t of [.22,.72]) {
        // The ends lie on the tape below and need no caps.
        parts.tube([mix(drop[i-1],drop[i],t),mix(drop[i-1],drop[i],t+.035)],.01585,overlap,10,1,undefined,1,false)
      }
    }
    parts.line(p(.749,-.412,.215),p(.749,-.407,.215),.0154,bike,16)
    fittings.line(p(.749,-.407,.215),p(.749,-.406,.215),.011,carbon,14)
    parts.line(p(.749,-.406,.215),p(.749,-.405,.215),.004,black,6)
    parts.tube([p(.878,-.491),p(.894,-.529),p(.916,-.555),p(.951,-.577),p(.964,-.581),p(.969,-.584),p(.971,-.585)],
      [.016,.019,.02,.018,.014,.011,.007], black, 12, 1.32, X, .77)
    parts.tube([p(.929,-.575),p(.89,-.59),p(.865,-.601),p(.824,-.603),p(.798,-.597)],
      [.011,.011,.007,.006,.007], carbon, 8, .75, X, .7)
    fittings.line(p(.911,-.58,.18), p(.911,-.58,.208),.004,alloy)
  }
}

export const nozzleHeight = .214

function bottles(parent: Group, parts: Surface, {bike, bottle}: RiderStyle, skeleton: Skeleton) {
  const bidon = new Surface()
  const axis = downAxis
  const base = axle.clone().addScaledVector(axis, .328).addScaledVector(X.clone().cross(axis), bottleOffset)
  for (const down of [true,false]) {
    const dir = down ? axis : seat.clone().sub(axle).normalize()
    const out = X.clone().cross(dir).multiplyScalar(down ? 1 : -1)
    const foot = down ? base : axle.clone().addScaledVector(dir, .106).addScaledVector(out, .074)
    function at(t: number, d = 0, x = 0) {
      return foot.clone().addScaledVector(dir,t).addScaledVector(out,d).addScaledVector(X,x)
    }
    const profile = [[0,.029],[.005,.034],[.014,.036],[.101,.036],[.112,.032],[.122,.027],
      [.134,.027],[.145,.033],[.158,.033],[.16,.034],[.175,.032],[.18,.014],[.19,.01],
      ...(down ? [[.198,.009],[.208,.009],[.21,.011],[nozzleHeight,.01]] : [[.198,.011]])]
    const body = down ? bidon : parts
    const rings = profile.map(([t,r]) => down
      ? section(v(0,t),v(r),v(0,0,-r))
      : section(at(t),v(r),out.clone().multiplyScalar(r)))
    const dye = bottle ?? (down ? 0xe7e6df : 0x505560)
    body.loft(rings, (_,j) => j >= 9 ? black : j < 2 || j === 8 ? bike : dye, 16)
    if (down) {
      // Bolted standoffs span the varying depth of the aero section.
      for (const t of [.012,.076]) {
        parts.line(at(t,.026-bottleOffset),at(t,-.042),.008,carbon,10)
        parts.line(at(t,-.047),at(t,-.044),.010,black,10)
      }
      parts.line(at(0,-.045),at(.094,-.045),.006,black)
    }
    for (const s of sides) {
      // The low lip on the down tube leaves the neck free for a full grip.
      const lip = down ? .094 : .13
      parts.tube([at(0,-.038),at(.01,0,s*.035),at(.04,.023,s*.03),at(lip-.025,.014,s*.035),
        at(lip,-.018,s*(down ? .034 : .023)),at(lip-.002,-.045)],.004,black,7,1.8)
      // The embossed ribs stay attached to the rail when the bottle leaves.
      const rail = (u: number) => mix(at(.04,.023,s*.034),at(.069,.014,s*.039),u)
      for (let j=0;j<3;j++) {
        if (down) parts.line(rail(j*.32),rail(j*.32+.19),.002,carbon,6)
        else parts.line(at(.055+j*.012,0,s*.036),at(.061+j*.012,0,s*.036),.002,bike,6)
      }
    }
  }
  // The bottle has no bones. Its own material keeps Three from swapping shaders in every frame.
  const bottleMesh = bidon.standard(parent,'Down tube bottle',.49,.07)
  parts.mesh(parent,'Contact points and cages',bottleMesh.material.clone(),skeleton)
  bottleMesh.position.copy(base)
  bottleMesh.quaternion.setFromUnitVectors(Y,axis)
  return bottleMesh
}

/** Two halves and pads astride the rotor, joined above its rim. The outer half
 * reaches forward to a foot on the back of the left seatstay. */
function rearCaliper(parts: Surface, fittings: Surface) {
  const arc = (rows: number[][]) => rows.map(([x,r,a]) => around(rear,x,r,a))
  const body = [-.12,.1,.32,.54]
  parts.tube(arc(body.map((a) => [rearRotor+.0078,.071,a])),.0045,carbon,10,2.7,X,.65)
  parts.tube(arc([[-.0672,.0715,-.52],[-.064,.07,-.32],...body.map((a) => [rearRotor-.0078,.071,a])]),
    .0045,carbon,10,[1.7,2,2.7,2.7,2.7,2.7],X,.65)
  parts.tube(arc(body.map((a) => [rearRotor,.0845,a])),.0115,carbon,10,.36,X,.65)
  for (const s of sides) {
    parts.tube(arc([0,.2,.4].map((a) => [rearRotor+s*.0027,.0725,a])),.0012,black,6,4,X,.65)
  }
  const [low, high] = [seatStay[2],seatStay[3]].map(([x,y,z]) => v(-x,y,z))
  const up = high.clone().sub(low).normalize(), out = X.clone().cross(up)
  const at = (t: number, d: number) => low.clone().addScaledVector(up,t).addScaledVector(out,d)
  parts.tube([at(-.009,.0148),at(.027,.0142)],.005,carbon,10,1,X,.65)
  // Both bolts pass through the stay from its front. They are slimmer than its flat
  // front edge and stand just proud of it.
  for (const [t,face] of [[-.001,.0136],[.019,.0132]]) fittings.line(at(t,-face),at(t,.014),.0021,alloy,8)
}

function frame(parent: Group, style: RiderStyle, skeleton: Skeleton) {
  // Slightly darker lower flanks under the clear coat. The highlights
  // themselves follow the environment and sun as the fork banks.
  const paint = (angle: number) => tint(style.bike,.9-.115*Math.sin(angle)+.035*Math.cos(2*angle))
  const enamel = new Surface(), parts = new Surface(), fittings = new Surface()
  follow(false, enamel, parts, fittings)
  lights(parts, fittings)
  // Truncated airfoil sections with enlarged junctions at the BB and headset.
  enamel.tube(downTube.map(([t]) => axle.clone().addScaledVector(downAxis,t)),
    downTube.map((p) => p[1]),paint,16,downTube.map((p) => p[2]/p[1]),X,.75)
  const toWheel = X.clone().cross(seatAxis)
  enamel.tube([...seatTube.map(([t,,fore,aft]) =>
    axle.clone().addScaledVector(seatAxis,t).addScaledVector(toWheel,(aft-fore)/2)),v(0,.806,.258)],
    [...seatTube.map((p) => p[1]),.021],paint,16,
    [...seatTube.map(([,half,fore,aft]) => (fore+aft)/2/half),1.8],X,.72)
  enamel.tube([seat,mix(seat,top,.18),mix(seat,top,.74),top],
    [.021,.016,.018,.026],paint,14,.8,X,.68)
  enamel.tube([headEnd,bottom,mix(top,bottom,.54),top],
    [.026,.028,.023,.027],paint,16,1.45,X,.74)
  enamel.line(axle.clone().addScaledVector(X,-.041),axle.clone().addScaledVector(X,.041),.037,style.bike,18)
  parts.tube([seat,v(0,.917,.292)],.014,black,12,1.84,X,.66)
  parts.tube([v(0,.801,.257),v(0,.807,.259),v(0,.81,.26)],[.0216,.0214,.016],carbon,16,1.79,X,.72)
  parts.line(v(-.02,.909,.291),v(.02,.909,.291),.013,carbon)
  parts.tube([v(0,.949,.102),v(0,.951,.117),v(0,.95,.186),v(0,.944,.244),
    v(0,.942,.305),v(0,.947,.343),v(0,.954,.363),v(0,.955,.371)],
    [.009,.021,.022,.042,.071,.074,.059,.03],black,14,.225,X,.7)
  for (const s of sides) {
    fittings.line(v(s*.02,.805,.263),v(s*.023,.805,.263),.0035,alloy,8)
    fittings.line(v(s*.0225,.805,.263),v(s*.0235,.805,.263),.0019,black,6)
    parts.tube([v(s*.021,.944,.189),v(s*.042,.94,.244),v(s*.071,.938,.305),
      v(s*.073,.942,.343),v(s*.057,.95,.363),v(s*.03,.953,.371)],.00175,carbon,6)
    const stay = (rows: number[][], e: number) => enamel.tube(rows.map(([x,y,z]) => v(s*x,y,z)),
      rows.map((p) => p[3]),paint,10,rows.map((p) => p[4]/p[3]),X,e)
    stay(chainStay,.8)
    stay(seatStay,.7)
    enamel.tube(dropout.map(([x]) => rear.clone().addScaledVector(X,s*x)),dropout.map((p) => p[1]),paint,20)
    fittings.tube([v(s*.02,.942,.177),v(s*.019,.912,.24),v(s*.019,.912,.314),v(s*.03,.942,.344)],.0036,carbon)
    const end = (x: number) => rear.clone().addScaledVector(X,s*x)
    // The hub turns against this end, so it starts beside it.
    parts.line(end(hubEnd+.0005),end(.081),.012,black,16)
    fittings.line(end(.081),end(.082),.008,alloy,14)
    fittings.line(end(.082),end(.083),.0043,black,6)
    // Offset chevrons follow the down tube and are visible from either side.
    const outward = X.clone().cross(downAxis)
    for (let i=0;i<4;i++) {
      const mark = axle.clone().addScaledVector(downAxis,.315 + .0273*i).addScaledVector(X,s*(.0261-.0003*i))
      enamel.tube([mark.clone().addScaledVector(outward,-.017),mark.clone().addScaledVector(outward,.017).addScaledVector(Y,.012)],
        .0019, i===3 ? 0xf1552a : 0x25282c,6,4,X,.65)
    }
  }
  rearCaliper(parts, fittings)
  follow(true, enamel, parts, fittings)
  fork(enamel, parts, fittings, paint)
  cockpit(parts, fittings, style)
  follow(false, enamel, parts, fittings)
  enamel.mesh(parent,'Aero frame and fork',lacquer(.32,.17),skeleton)
  fittings.mesh(parent,'Fittings',new MeshStandardMaterial({vertexColors: true, roughness: .31, metalness: .45}),skeleton)
  return bottles(parent,parts,style,skeleton)
}

function transmission(parent: Group, materials: Finishes) {
  const crank = new Group()
  crank.position.copy(axle)
  crank.name = 'Crank'
  parent.add(crank)
  const moving = new Surface(), metal = new Surface()
  const drive = new Drive(metal)
  moving.rim(v(),.049,.081,.102,.003,carbon,64)
  moving.rim(v(),.047,.062,.073,.002,black,48)
  moving.line(v(-.067),v(.067),.022,black,20)
  for (let i=0;i<4;i++) {
    const t = tau*i/4+.28
    const hole = v(.052,.085*Math.cos(t),.085*Math.sin(t))
    moving.tube([v(.052),hole],[.006,.004],rubber,8,3,X,.65)
    moving.line(hole,v(.058,hole.y,hole.z),.005,alloy,10)
    moving.line(v(.058,hole.y,hole.z),v(.059,hole.y,hole.z),.0028,black,6)
  }
  for (const s of sides) {
    // Parallel faces around the spindle, with material beyond its bore.
    const seat = .076, z = -s*crankLength
    moving.tube([v(.059*s,0,.01*s),v(.064*s,0,-.021*s),v(seat*s,0,-.139*s),
      v(seat*s,0,z-.008*s),v(seat*s,0,z-.012*s)],
      [.009,.01,.008,.008,.006],black,12,1.8,X,.69)
    const spindle = (x: number) => v(s*x,0,z)
    moving.line(spindle(seat),spindle(pedalWidth+.01),.006,carbon,12)
    moving.line(spindle(pedalWidth-pedalHalf),spindle(pedalWidth+pedalHalf),.009,rubber,16)
  }
  for (let i=0;i<12;i++) {
    const x = .031+i*.0033, r = .066-i*.0038
    // Smaller cogs need fewer corners to stay as close to their circle as the largest one.
    metal.lathe(rear,[[x-.001,.014],[x-.001,r],[x+.001,r],[x+.001,r-.002],[x+.001,.014]],
      (_,j)=>j===1 || j===2 ? 0xd5d9de : 0x747a84,Math.max(24,Math.round(32*Math.sqrt(r/.066))))
  }
  drive.rest(cassette)
  // The hanger grows out of the dropout below the axle. The body reaches inwards
  // from its bolt, so that the cage hangs in line with the cog.
  const guide = v(chainLine,.274,.556), jockey = v(chainLine,.204,.509)
  const pivot = v(.0785,.309,.511)
  // Open at the bore, which their axle fills.
  for (const pos of [jockey,guide]) {
    metal.lathe(pos,[[-.0015,.005],[-.0015,.023],[.0015,.023],[.0015,.005]],carbon,20)
    drive.rest(pos === guide ? guidePulley : jockeyPulley)
  }
  metal.tube([v(.0759,.324,.5055),v(.0759,.312,.51),v(.0759,.303,.513)],.003,carbon,10,[3.3,3.2,2.2],X,.7)
  metal.line(pivot,pivot.clone().setX(.096),.0105,black,16)
  metal.line(pivot.clone().setX(.095),pivot.clone().setX(.0972),.0055,alloy,12)
  metal.tube([v(.0865,.309,.511),v(.087,.2955,.531),v(.078,.28,.55),v(.0685,.274,.556)],
    [.009,.0095,.0105,.009],black,12,1.2,X,.75)
  metal.line(guide.clone().setX(.0568),guide.clone().setX(.0748),.012,black,16)
  const down = jockey.clone().sub(guide), reach = down.length()
  down.normalize()
  for (const s of sides) {
    metal.tube([-.011,-.006,reach+.006,reach+.011].map((t) => guide.clone().addScaledVector(down,t).addScaledVector(X,s*.0055)),
      .0012,carbon,10,[5,9,7.5,4],X,.8)
  }
  for (const pos of [guide,jockey]) metal.line(pos.clone().addScaledVector(X,-.0072),pos.clone().addScaledVector(X,.0072),.0055,alloy,10)
  // Over the cog, down before the guide pulley and behind the jockey, then forward
  // and around the ring. Every arc runs from one tangent point to the next.
  const cog = {c: rear, r: .044, way: 1}, upper = {c: guide, r: .0245, way: -1}
  const lower = {c: jockey, r: .0245, way: 1}, ring = {c: axle, r: .102, way: 1}
  const arc = (x: number, from: Pulley, on: Pulley, to: Pulley, n: number) => {
    const start = tangent(from,on), turn = (((tangent(on,to)-start)*on.way)%tau+tau)%tau*on.way
    return Array.from({length: n+1},(_,i) => around(on.c,x,on.way*on.r,start+turn*i/n))
  }
  const returning = [...arc(chainLine,ring,cog,upper,12),...arc(chainLine,cog,upper,lower,3),
    ...arc(chainLine,upper,lower,ring,8)]
  const forward = arc(.05,lower,ring,cog,26)
  const path = [forward.at(-1)!,...returning,...forward]
  // Slim enough at the back to pass between the neighbouring cogs.
  const slim = (p: Vector3) => returning.includes(p)
  // The path holds the ring's end, 13 points on the cog, 4 on the upper jockey, 9 on the lower.
  const links = chainPositions(path,13+4,returning.length,tau*ring.r/chainring)
  drive.rest(still)
  metal.tube(path,path.map((p) => slim(p) ? .002 : .0034),steel,6,path.map((p) => slim(p) ? 1.7 : 1),X,.65)
  drive.tube(chain,path,links,6)
  for (const j of [0,returning.length]) {
    const a=path[j], b=path[j+1]
    for (let i=0;i<runLinks;i++) {
      const width = .004-.0019*(j ? 1-i/runLinks : i/runLinks)
      const link = [mix(a,b,i/runLinks),mix(a,b,(i+plate)/runLinks)]
      metal.tube(link,width,gap,6,.004/width,X)
      drive.tube(j ? lowerLink : upperLink,link,[links[j]+i,links[j]+i+plate],6)
    }
  }
  moving.mesh(crank,'Cranks, pedals and chainrings',materials.carbon)
  const turn = drive.attach(metal.standard(parent,'Rear mech, cassette and chain',.31,.57),
    [0,returning.length].map((j) => path[j+1].clone().sub(path[j]).divideScalar(runLinks)),[rear,guide,jockey])
  return (phase: number, step: number) => {
    crank.rotation.x = -phase
    turn(phase,step)
  }
}

export function* bicycle(parent: Group, style: RiderStyle, materials: Finishes) {
  const { bars, skeleton, mount, caster, steer } = frontEnd(parent)
  const bottle = frame(parent, style, skeleton)
  yield
  const wheels: ReturnType<typeof wheel>[] = []
  for (const back of [false, true]) {
    wheels.push(wheel(back ? parent : mount, back, style.wheels === 'aero', materials, back ? 0 : caster))
    yield
  }
  const pedal = transmission(parent, materials)
  spin(0, 0, 0)
  /** `step` is how far the crank turns in a 60 Hz frame. */
  function spin(rotation: number, phase: number, curvature: number, step = 0) {
    // Fork, brake and handlebar turn with the wheel. Cap the deflection to keep the
    // tyre off the down tube even on unusually tight imported paths.
    const angle = Math.atan((rear.z - frontAxle.z) * Math.max(-0.04, Math.min(0.04, curvature)))
    const [front, back] = wheels
    front.spin(rotation, angle)
    back.spin(rotation)
    steer(angle, front.group)
    pedal(phase, step)
  }
  return { spin, bottle, bars }
}
