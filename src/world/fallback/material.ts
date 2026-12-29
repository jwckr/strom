import * as THREE from 'three'
import { baseOnly } from '../../pack'
import { seeded } from '../path'

/** One continuous surface. Blend by signed distance to the revetment so
 * the meadows never inherit a sawtooth edge from the adaptive triangles. */
export function floodplain() {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.91 })
  const random = seeded(441)
  const loader = new THREE.TextureLoader()
  let disposed = false

  function layer(name: string, color: number) {
    // The local texture pack is optional even when the height cache is missing.
    // A small tile supplies grain in the meantime, or for the whole offline ride.
    const pixels = new Uint8Array(128 * 128 * 4)
    for (let i = 0; i < pixels.length; i += 4) {
      const t = 0.8 + 0.38 * random()
      pixels[i] = (color >> 16) * t
      pixels[i + 1] = ((color >> 8) & 255) * t
      pixels[i + 2] = (color & 255) * t
      pixels[i + 3] = 255
    }
    const tile = new THREE.DataTexture(pixels, 128, 128)
    tile.magFilter = THREE.LinearFilter
    tile.minFilter = THREE.LinearMipmapLinearFilter
    tile.generateMipmaps = true
    function prepare(map: THREE.Texture) {
      map.colorSpace = THREE.SRGBColorSpace
      map.wrapS = map.wrapT = THREE.RepeatWrapping
      map.anisotropy = 4
      map.needsUpdate = true
      return map
    }
    const map = { value: prepare(tile) }
    if (!baseOnly) {
      loader.load('/materials/' + name + '.jpg', (texture) => {
        if (disposed) return texture.dispose()
        map.value = prepare(texture)
        tile.dispose()
      })
    }
    material.addEventListener('dispose', () => {
      disposed = true
      map.value.dispose()
    })
    return map
  }
  const maps = {
    meadow: layer('grass', 0x8e9a5d),
    paving: layer('paving', 0xc2b7a4),
    rock: layer('stone', 0x8b8579),
  }
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, maps)
    const varying = 'varying vec3 site; varying vec2 bank;\n'
    shader.vertexShader =
      varying +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      site = position;
      bank = uv;
    `,
      )
    shader.fragmentShader =
      varying +
      'uniform sampler2D meadow, paving, rock;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
      vec3 grass = texture2D(meadow,site.xz/12.).rgb * vec3(.43,.69,.38);
      float patches = texture2D(meadow,site.xz/485.).g - .32;
      float blades = texture2D(meadow,site.xz / 2.8).g - .32;
      grass *= 1. + patches * .85 + blades * 1.8;
      vec3 court = texture2D(paving,site.xz/3.2).rgb * vec3(.85,.86,1.);
      vec3 stone = texture2D(rock,(site.xz + site.y * vec2(.73,.45))/5.).rgb * vec3(.56,.62,.77);
      vec3 land = mix(grass,court,smoothstep(.15,.85,bank.y));
      float shore = smoothstep(-1.,1.,bank.x + patches);
      diffuseColor.rgb *= mix(stone,land,shore);
    `,
      )
  }
  return material
}
