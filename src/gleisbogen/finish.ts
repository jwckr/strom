import { hasCoverage } from '../world/coverage'
import {
  Color,
  CustomBlending,
  OneFactor,
  ZeroFactor,
  DataTexture,
  DoubleSide,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshLambertMaterial,
  RepeatWrapping,
} from 'three'
import { seeded } from '../world/path'

// Horizontal repeats with a margin between strips for mip filtering. UVs
// run along the alignment, so the sleepers keep their phase across cells.
export const band = {
  lens: [-1, -1],
  steel: [8, 8],
  stone: [20, 59],
  ties: [76, 244],
  planks: [268, 372],
  /** Free for the margins of its neighbours. Only `wire` uses this range. */
  mesh: [388, 508],
  scrub: [512, 768],
  grass: [768, 1024],
} as const
export type Band = (typeof band)[keyof typeof band]

// A ramp of one pixel centred on the outline keeps thin blades at their width.
// Three's own ramp starts at the outline and would trim them. The gaps in the
// atlas are black, so filtered texels carry their colour multiplied by alpha.
// Without the division every leaf gets a dark rim that flickers.
const outline = /* glsl */ `
  diffuseColor.rgb /= max(sampledDiffuseColor.a,.1);
  #ifdef SPRAY_MSAA
    diffuseColor.a = clamp((diffuseColor.a-alphaTest)/max(fwidth(diffuseColor.a),.0001)+.5,0.,1.);
    if (diffuseColor.a <= 0.) discard;
  #else
    if (diffuseColor.a < alphaTest) discard;
    diffuseColor.a = 1.;
  #endif
`

export function finish() {
  const rand = seeded(6025)
  const data = new Uint8ClampedArray(256 * 1024 * 4)
  function pixel(x: number, y: number, r: number, g: number, b: number, a = 255) {
    const i = 4 * (x + 256 * y)
    data[i] = r
    data[i + 1] = g
    data[i + 2] = b
    data[i + 3] = a
  }
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 256; x++) {
      if (y < 16) {
        pixel(x, y, 255, 255, 255)
      } else if (y < 64) {
        const grit = rand() * 64 + rand() * 39
        const joint = x < 2 || x === 129
        const v = joint ? 65 : 85 + y * 1.14 + grit - (rand() < 0.035 ? 68 : 0)
        pixel(x, y, v, v, v * 0.96)
      } else if (y < 256) {
        // Four 68 cm bays, stone chips, tie shadows, fasteners and rust.
        const u = x % 64,
          d = Math.abs(y - 160)
        const clip = Math.abs(d - 45)
        const tie = d < 79 && u >= 20 && u < 44
        const base = tie
          ? clip < 10 && u > 23 && u < 41
            ? 53
            : 204
          : u > 14 && u < 20 && d < 80
            ? 56
            : 60 + 96 * rand()
        const v = base + rand() * 26 - (clip < 6 ? 42 : 0)
        pixel(x, y, v, v * (tie ? 0.96 : 0.84), v * (tie ? 0.83 : 0.72))
      } else if (y < 384) {
        const seam = (y - 256) % 13
        const v = (seam === 1 ? 76 : seam === 2 ? 243 : 168) + rand() * 38
        pixel(x, y, v, v, v)
      } else if (y < 448) {
        // Continue the planks nine seams further as a margin for mip filtering.
        const v = data[4 * (x + 256 * (y - 117))]
        pixel(x, y, v, v, v)
      }
    }
  }

  // Draw branching sprays and individual seed heads into the same atlas.
  // Both are cutouts, never transparent sorted surfaces.
  function dab(x: number, y: number, w: number, h: number, light: number, grass: boolean) {
    for (let j = Math.floor(y - h); j <= y + h; j++)
      for (let i = Math.floor(x - w); i <= x + w; i++) {
        if (i < 3 || i >= 253 || j < 1 || j >= 253 || ((i - x) / w) ** 2 + ((j - y) / h) ** 2 > 1)
          continue
        pixel(i, (grass ? 768 : 512) + j, light * (grass ? 1 : 0.86), light, light * 0.71)
      }
  }
  for (let n = 0; n < 53; n++) {
    const a = rand() * Math.PI * 2,
      r = Math.sqrt(rand())
    const x = 128 + 93 * r * Math.cos(a),
      y = 126 + 97 * r * Math.sin(a)
    for (let j = 0; j < 110; j++) {
      const t = j / 110
      dab(128 + (x - 128) * t, y * t, 1.65 - t, 1.8, 63 + t * 29, false)
    }
    const hue = 28 + rand() * 62
    for (let j = 0; j < 82; j++) {
      const angle = rand() * Math.PI * 2,
        radius = rand() * 29
      dab(
        x + Math.cos(angle) * radius,
        y + Math.sin(angle) * radius,
        2 + rand() * 3,
        1.7 + rand() * 2.2,
        hue + y * 0.46 + rand() * 81,
        false,
      )
    }
  }
  // Several narrow roots with outward-arching blades. Keep the gaps
  // between clumps open even in the mip levels seen from the saddle.
  for (const [root, height] of [
    [48, 132],
    [102, 237],
    [142, 193],
    [196, 126],
  ]) {
    for (let n = 0; n < 33; n++) {
      const x = root + rand() * 31 - 15
      const lean = (rand() - 0.5) * 97 + (root - 128) * 0.18
      const stalk = n % 8 === 0
      const h = (stalk ? 1 : 0.34 + rand() * 0.55) * (height - Math.abs(lean) * 1.36)
      const light = 42 + rand() * 65
      for (let j = 0; j < h; j += 1.3) {
        const t = j / h,
          seed = stalk && t > 0.84
        dab(
          x + lean * t * t,
          j,
          seed ? 2.2 : 2.55 - 1.95 * t,
          2,
          seed ? 251 : light + 118 * t + rand() * 26,
          true,
        )
      }
    }
  }
  const map = new DataTexture(new Uint8Array(data.buffer), 256, 1024)
  map.wrapS = RepeatWrapping
  map.generateMipmaps = true
  map.magFilter = LinearFilter
  map.minFilter = LinearMipmapLinearFilter
  map.anisotropy = 4
  map.needsUpdate = true
  const material = new MeshLambertMaterial({
    vertexColors: true,
    map,
    side: DoubleSide,
    alphaTest: 0.39,
    // Blend the cut edges of leaves and blades over the samples of a pixel.
    // Solid parts keep an alpha of one and with it all their samples.
    alphaToCoverage: true,
  })
  // Coverage uses the source alpha. Preserve the canvas alpha when rendering directly in Eco.
  material.blending = CustomBlending
  material.blendSrc = OneFactor
  material.blendDst = ZeroFactor
  material.blendSrcAlpha = ZeroFactor
  material.blendDstAlpha = OneFactor
  // Negative V clamps to white and identifies the handful of live signal
  // lenses. They stay legible at dusk without another material or lights.
  material.onBeforeCompile = (shader, renderer) => {
    if (hasCoverage(renderer)) shader.defines = { ...shader.defines, SPRAY_MSAA: 1 }
    // Let crossed leaf sprays gather skylight on both sides, so their
    // lighting does not flip when viewed from the opposite direction.
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <alphatest_fragment>', outline)
      .replace(
        '#include <normal_fragment_begin>',
        '#include <normal_fragment_begin>\nif (vMapUv.y >= .5) normal = normalize(viewMatrix[1].xyz + .34 * normal);',
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\nif (vMapUv.y < 0.) totalEmissiveRadiance += 2.4 * diffuseColor.rgb;',
      )
  }
  material.userData.roadLight = true
  material.name = 'Gleisbogen · Schotter, Stahl und Saum'
  return material
}

/** Chain link, in the texture coordinates of `band.mesh`. */
export const weave = {
  /** Meshes per unit of the texture coordinates. */
  meshes: [16, 64],
  /** Share of a mesh covered by each of the two crossing wires. */
  wire: 2 / 16,
  /** Metres to the eye over which the weave fades out. It ends before the
   * first cell of posts and rails is hidden, see `baseRange`. */
  fade: [190, 270],
} as const

// Exact share of a pixel covered by parallel wires, for any distance and
// angle. Close up the edge stays one pixel sharp. Once a mesh is smaller than
// the pixel the sum settles at the mean density, without dots or moiré.
const wireCover = /* glsl */ `
  vec2 wiresUpTo(vec2 p) {
    return floor(p)*WIRE + min(fract(p),vec2(WIRE));
  }
  float wireCover(vec2 p) {
    vec2 dx = dFdx(p), dy = dFdy(p);
    vec2 width = max(sqrt(dx*dx+dy*dy),vec2(.002));
    vec2 cover = (wiresUpTo(p+.5*width)-wiresUpTo(p-.5*width))/width;
    // Two pixels per mesh are the least that can show it. Beyond that the
    // rest of the pattern would beat against the pixel grid.
    cover = mix(cover,vec2(WIRE),smoothstep(.5,1.,width));
    return 1.-(1.-cover.x)*(1.-cover.y);
  }
`

/** Chain link as a blended surface. A cutout cannot show wires thinner than a
 * pixel: it either drops them or leaves single dots that jump while riding. */
export function wire() {
  const [across, up] = weave.meshes
  const material = new MeshLambertMaterial({
    vertexColors: true,
    color: new Color(212 / 255, 218 / 255, 206 / 255),
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
    forceSinglePass: true,
  })
  material.defines = { USE_UV: '', WIRE: weave.wire }
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + wireCover)
      .replace(
        '#include <map_fragment>',
        `
        vec2 mesh = vUv*vec2(${across}.,${up}.);
        diffuseColor.a *= wireCover(vec2(mesh.x+mesh.y,mesh.x-mesh.y));
        diffuseColor.a *= 1.-smoothstep(${weave.fade[0]}.,${weave.fade[1]}.,length(vViewPosition));
        if (diffuseColor.a < .004) discard;
      `,
      )
  }
  material.userData.roadLight = true
  material.name = 'Gleisbogen · Maschendraht'
  return material
}
