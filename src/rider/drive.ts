import { Color, Float32BufferAttribute, MeshStandardMaterial } from 'three'
import type { Mesh, Vector3 } from 'three'
import { smooth, tau } from './geometry'
import type { Surface } from './geometry'
import { FRAME_S, SLOWEST_FRAME_S } from './timing'

/** The chain follows the crank, never the wheel. Its colours travel along a mesh that stays
 * in place, so that no part moves closer to its neighbours and no extra draw is needed.
 *
 * Everything repeats after a whole crank turn. A replay knows only the angle of the crank. */
export const chainring = 50
/** Links of the closed chain, a multiple of `glint`. */
export const chainLinks = 110
/** Links per straight run, and around the chainring. */
export const runLinks = 32
export const ringLinks = 25
/** Length of a link that is dark. */
export const plate = 0.47
/** One polished group in this many links. Must divide both the chainring and the chain. */
export const glint = 10
const polished = 0.24
/** Marks around a cog and a jockey, and how many of them pass in one crank turn. The turns,
 * 7/3 and 17/4, match the pitch circles of 44 and 24.5 mm to 0.7 and 2.1 percent. */
export const cogMarks = { around: 3, perTurn: 7 }
export const jockeyMarks = { around: 4, perTurn: 17 }
export const still = 0,
  chain = 1,
  upperLink = 2,
  lowerLink = 3,
  cassette = 4,
  guidePulley = 5,
  jockeyPulley = 6

export const steel = 0xb4b6ba,
  gap = 0x53545a

/** A pattern that advances by half its spacing per frame seems to run backwards. Fade it
 * well before, as the eye would blur it. `step` is the crank angle of a 60 Hz frame,
 * 0 in a still picture. */
export function clarity(perTurn: number, step: number) {
  const cycles = ((Math.abs(step) / tau) * perTurn * SLOWEST_FRAME_S) / FRAME_S
  return 1 - smooth((cycles - 0.24) / 0.24)
}

/** Position along the chain in links, for each point of its path. It starts where the chain
 * leaves the ring, then passes the cog, both jockeys and the ring again. The run inside
 * the cage takes up the rounding to whole links. */
export function chainPositions(path: Vector3[], cogEnd: number, lowerRun: number, pitch: number) {
  const at = path.map(() => 0)
  at[1] = runLinks
  for (let i = 2; i <= cogEnd; i++) at[i] = at[i - 1] + path[i].distanceTo(path[i - 1]) / pitch
  const ringStart = chainLinks - ringLinks
  at[lowerRun] = ringStart - runLinks
  for (let i = lowerRun - 1; i > cogEnd; i--) at[i] = at[i + 1] - path[i].distanceTo(path[i + 1]) / pitch
  const last = path.length - 1
  for (let i = lowerRun + 1; i <= last; i++)
    at[i] = ringStart + (ringLinks * (i - lowerRun - 1)) / (last - lowerRun - 1)
  return at
}

/** Remembers what each vertex belongs to, in the order in which the surface is built. */
export class Drive {
  private readonly marks: number[] = []
  private readonly centres: number[] = []

  constructor(private readonly surface: Surface) {}

  private add(kind: number, at = 0, centre?: Vector3) {
    this.marks.push(kind, at)
    this.centres.push(centre?.x ?? 0, centre?.y ?? 0, centre?.z ?? 0)
  }

  /** All vertices since the previous call. */
  rest(kind: number) {
    while (this.marks.length / 2 < this.surface.count) this.add(kind)
  }

  /** A capped tube of `n` sides that was just built along these points. */
  tube(kind: number, points: Vector3[], at: number[], n: number) {
    const last = points.length - 1
    for (let i = 0; i <= last; i++) for (let k = 0; k < n; k++) this.add(kind, at[i], points[i])
    for (const i of [0, last]) for (let k = 0; k <= n; k++) this.add(kind, at[i], points[i])
  }

  /** `runs` holds the way of one link along the upper and the lower run. */
  attach(mesh: Mesh<Mesh['geometry'], MeshStandardMaterial>, runs: Vector3[], axles: Vector3[]) {
    const { geometry, material } = mesh
    geometry.setAttribute('driveMark', new Float32BufferAttribute(this.marks, 2))
    geometry.setAttribute('driveCentre', new Float32BufferAttribute(this.centres, 3))
    const uniforms = {
      driveTurn: { value: 0 },
      driveClear: { value: [1, 1, 1, 1] },
      driveRuns: { value: runs },
      driveAxles: { value: axles },
      driveSteel: { value: new Color(steel) },
      driveGap: { value: new Color(gap) },
    }
    paint(material, uniforms)
    return (phase: number, step: number) => {
      uniforms.driveTurn.value = (((phase / tau) % 1) + 1) % 1
      const clear = uniforms.driveClear.value
      clear[0] = clarity(chainring, step)
      clear[1] = clarity(chainring / glint, step)
      clear[2] = clarity(cogMarks.perTurn, step)
      clear[3] = clarity(jockeyMarks.perTurn, step)
    }
  }
}

const float = (value: number) => value.toFixed(4)

function paint(material: MeshStandardMaterial, uniforms: Record<string, { value: unknown }>) {
  material.customProgramCacheKey = () => 'rider-drive'
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader =
      /* glsl */ `
      attribute vec2 driveMark;
      attribute vec3 driveCentre;
      uniform float driveTurn;
      uniform vec4 driveClear;
      uniform vec3 driveRuns[2];
      varying vec2 vDrive;
      varying vec3 vDrivePoint;
      ` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        vDrive = driveMark;
        vDrivePoint = position;
        if (driveMark.x > 1.5 && driveMark.x < 3.5) {
          // Carry the raised links along for up to half a link either way. As they
          // blur, they sink into the chain.
          float ahead = fract(driveTurn * ${float(chainring)} + .5) - .5;
          transformed = mix(driveCentre, transformed, .7 + .3 * driveClear.x);
          transformed -= ahead * (driveMark.x < 2.5 ? driveRuns[0] : driveRuns[1]);
          vDrive.y -= ahead;
        }`,
      )
    shader.fragmentShader =
      /* glsl */ `
      uniform float driveTurn;
      uniform vec4 driveClear;
      uniform vec3 driveAxles[3];
      uniform vec3 driveSteel;
      uniform vec3 driveGap;
      varying vec2 vDrive;
      varying vec3 vDrivePoint;
      // Share of a pixel covered by stripes, exact at any distance.
      float driveStripes(float x, float share, float width, float clear) {
        vec2 ends = x + vec2(-.5, .5) * max(width, .001);
        vec2 sum = floor(ends) * share + min(fract(ends), share);
        return mix(share, (sum.y - sum.x) / max(width, .001), clear);
      }
      ` +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        {
          float width = fwidth(vDrive.y);
          vec2 spread = fwidth(vDrivePoint.yz);
          if (vDrive.x > .5 && vDrive.x < 3.5) {
            float link = vDrive.y + driveTurn * ${float(chainring)};
            float dark = driveStripes(link, ${float(plate)}, width, driveClear.x);
            float shine = driveStripes(link / ${float(glint)}, ${float(polished)}, width / ${float(glint)} + .12, driveClear.y);
            // The polished groups take over as the single links blur.
            float glow = mix(.28, .1, driveClear.x);
            diffuseColor.rgb = diffuse * mix(driveSteel, driveGap, dark) * (1. + glow * (shine / ${float(polished)} - 1.));
          } else if (vDrive.x > 3.5) {
            // Shift ramps on the cogs, each set turned against its neighbour, and bright
            // teeth on the jockeys. The upper jockey turns the other way.
            bool cog = vDrive.x < 4.5, upper = vDrive.x < 5.5;
            vec2 out2 = vDrivePoint.yz - (cog ? driveAxles[0] : upper ? driveAxles[1] : driveAxles[2]).yz;
            float around = cog ? ${float(cogMarks.around)} : ${float(jockeyMarks.around)};
            float passed = driveTurn * (cog ? ${float(cogMarks.perTurn)} : upper ? -${float(jockeyMarks.perTurn)} : ${float(jockeyMarks.perTurn)});
            float angle = around * atan(out2.y, out2.x) / ${float(tau)} + passed;
            float soft = around * length(spread) / (${float(tau)} * max(length(out2), .001));
            if (cog) diffuseColor.rgb *= 1.135 - .75 * driveStripes(angle + vDrivePoint.x * 52., .18, soft + .03, driveClear.z);
            else diffuseColor.rgb *= .6 + 1.6 * driveStripes(angle, .25, soft + .03, driveClear.w);
          }
        }`,
      )
  }
}
