import * as THREE from 'three'
import { baseOnly } from '../pack'
import { releaseAfterUpload } from '../terrain/upload'
import { cover } from './contours'
import { X, Z, columns, rows, size, base } from './field'
import { resolution } from './grain'

function overview() {
  const palette = [0x868564, 0x968f84, 0x848f51, 0x5b573c, 0x6d7744, 0xc4ab7e, 0x6c7446]
  const rgba = new Uint8Array(cover.length * cover[0].length * 4)
  let p = 0
  for (const row of cover) {
    for (const key of row) {
      const colour = palette[Number(key)]
      rgba[p++] = colour >> 16
      rgba[p++] = (colour >> 8) & 255
      rgba[p++] = colour & 255
      rgba[p++] = key === '3' ? 255 : 1
    }
  }
  return new THREE.DataTexture(rgba, cover[0].length, cover.length)
}

export async function photo(signal: AbortSignal) {
  if (baseOnly || typeof createImageBitmap === 'undefined') return
  try {
    const response = await fetch(base + 'sommer-v1.webp', { signal })
    if (!response.ok) return
    const map = await createImageBitmap(await response.blob(), {
      premultiplyAlpha: 'none',
      colorSpaceConversion: 'none',
    })
    if (signal.aborted || map.width !== 1920 || map.height !== 2240) {
      map.close()
      return
    }
    return map
  } catch {
    // Orthophotography is independent of the elevation model.
    return
  }
}

const varyings = /* glsl */ `
  varying vec3 havelPoint;
  varying float havelMargin;
`
const normalVertex = /* glsl */ `
  #include <beginnormal_vertex>
  // During a topology change the midpoint coincides with the coarser
  // edge. Six metres of slack match the maximum pending CPU update.
  float fade = 0.;
  if (havelMorph.y > 0.) {
    float end = havelMorph.y - 6.;
    fade = smoothstep(end-min(.24*havelMorph.y,55.),end,distance(position.xz,havelFocus));
    objectNormal = mix(objectNormal,havelParent,fade);
  }
`
const vertex = /* glsl */ `
  #include <begin_vertex>
  transformed.y = mix(position.y,havelMorph.x*.005,fade);
  havelPoint = transformed;
  havelMargin = havelEdge;
`

const colour = /* glsl */ `
  vec2 p = havelPoint.xz;
  float metres = length(vViewPosition);
  vec4 land = texture2D(havelLand,(p-havelBounds.xy)/havelBounds.zw);
  // Distort the two broad frequency bands with a much larger, rotated
  // octave. Straight rows of repeated patches are visible from Karlsberg.
  vec4 biome = texture2D(havelDetail,mat2(.00165,.0006,-.0006,.00165)*p)*2.-1.;
  vec4 broad = texture2D(havelDetail,mat2(-.008,.009,-.009,-.008)*p+.18*biome.aa)*2.-1.;
  vec4 mid = texture2D(havelDetail,mat2(.056,-.042,.042,.056)*p-.27*biome.aa)*2.-1.;
  vec4 fine = texture2D(havelDetail,p*.272)*2.-1.;
  float nearWeight = 1.-smoothstep(20.,155.,metres);
  float forest = smoothstep(.16,.88,land.a);
  float moisture = mid.a*.58 + broad.a*.46 + fine.a*.36 + biome.a*.26;
  float moss = smoothstep(-.19,.47,moisture+.16*mid.r);
  float shoulder = smoothstep(.52,.79,havelMargin+.046*mid.a+.078*fine.a+.02*fine.r);
  float seam = smoothstep(.705,.85,havelMargin+.023*fine.r);
  float sand = max(shoulder,1.-smoothstep(.06,.97,havelPoint.y+.2*moisture));
  float grass = smoothstep(.001,.036,land.g-land.r);
  vec3 clay = vec3(.24,.172,.095);
  vec3 soil = mix(vec3(.096,.062,.032),vec3(.079,.101,.043),moss);
  vec3 openLand = land.rgb * mix(1.,.79,smoothstep(.18,.31,land.r));
  vec3 canopy = land.rgb * vec3(.65,1.08,.82);
  vec3 wood = mix(canopy,soil*(.72+land.g*2.3),nearWeight*.83);
  vec3 base = mix(openLand,wood,forest);
  base = mix(base,mix(vec3(.34,.265,.162),clay,forest),sand*.76);
  base *= 1.-.33*seam;
  // A damp band at the water's edge and a patchy mix of dry litter,
  // moss, twigs and mineral soil along the shoulder.
  base *= mix(.43,1.,smoothstep(.025,.36,havelPoint.y+.075*mid.a));
  float litter = fine.g*.38 + mid.g*.16;
  float turf = fine.b*.45 + mid.b*.24;
  float micro = mix(mix(fine.r*.17,turf,grass),litter,forest);
  micro = mix(micro,.26*fine.r+.13*mid.r+.10*fine.g,sand);
  float variation = (.22*fine.a+.27*mid.a)*nearWeight+.19*broad.a+.15*biome.a;
  diffuseColor.rgb *= base*clamp(1.+micro+variation,.25,1.9);
`
const bump = /* glsl */ `
  float height = micro*.009 + fine.a*.007;
  vec3 gx = dFdx(-vViewPosition), gy = dFdy(-vViewPosition);
  vec3 tx = cross(gy,normal), ty = cross(normal,gx);
  float det = dot(gx,tx);
  vec3 gradient = dFdx(height)*tx + dFdy(height)*ty;
  normal = normalize(normal-(1.-smoothstep(8.,32.,metres))*sign(det)*gradient/max(abs(det),1e-6));
`

export function surface(grain: Uint8Array, bitmap?: ImageBitmap) {
  const land = bitmap ? new THREE.Texture(bitmap) : overview()
  land.colorSpace = THREE.SRGBColorSpace
  const detail = new THREE.DataTexture(grain, resolution, resolution)
  detail.wrapS = detail.wrapT = THREE.RepeatWrapping
  detail.anisotropy = 4
  for (const texture of [land, detail]) {
    texture.flipY = false
    texture.magFilter = THREE.LinearFilter
    texture.minFilter = THREE.LinearMipmapLinearFilter
    texture.generateMipmaps = true
    texture.needsUpdate = true
    releaseAfterUpload(texture)
  }
  const focus = new THREE.Vector2()
  const material = new THREE.MeshLambertMaterial()
  material.name = 'Havel · Kiefernstreu und märkischer Sand'
  material.userData.roadLight = true
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      havelLand: { value: land },
      havelDetail: { value: detail },
      havelFocus: { value: focus },
      havelBounds: { value: new THREE.Vector4(X, Z, columns * size, rows * size) },
    })
    shader.vertexShader =
      varyings +
      `
      attribute vec3 havelParent;
      attribute vec2 havelMorph;
      attribute float havelEdge;
      uniform vec2 havelFocus;
    ` +
      shader.vertexShader
        .replace('#include <beginnormal_vertex>', normalVertex)
        .replace('#include <begin_vertex>', vertex)
    shader.fragmentShader =
      varyings +
      `
      uniform sampler2D havelLand, havelDetail;
      uniform vec4 havelBounds;
    ` +
      shader.fragmentShader
        .replace('#include <map_fragment>', colour)
        .replace('#include <normal_fragment_maps>', bump)
  }
  return {
    material,
    focus,
    dispose() {
      material.dispose()
      detail.dispose()
      land.dispose()
    },
  }
}
