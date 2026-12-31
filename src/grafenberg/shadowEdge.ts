import {
  Mesh,
  MeshLambertMaterial,
  MeshStandardMaterial,
  ShaderChunk,
  type Material,
  type Object3D,
} from 'three'

// The orthographic sun map follows the bike. Dense canopies can cover its
// entire width, exposing the abrupt return to full sunlight at the boundary.
// Keep the inner 12.32 m at full strength on the 56 m map, fade to the
// inscribed circle so even a diagonal crossing has no visible corner.
export const fullShadowRadius = 0.22
const lighting = ShaderChunk.lights_fragment_begin.replace(
  'directionalLightShadow.shadowIntensity',
  `$& * (1.0 - smoothstep(${fullShadowRadius}, 0.5, length(vDirectionalShadowCoord[ i ].xy - 0.5)))`,
)

/** Only the receiving materials owned by this Grafenberg stage. Leave the
 * shared shader chunks, tree depth pass and near shadows as they are. */
export function fadeShadowEdge<T extends { root: Object3D }>(stage: T): T {
  const seen = new Set<Material>()
  stage.root.traverse((node) => {
    if (!(node instanceof Mesh) || !node.receiveShadow) return
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      if (!(material instanceof MeshStandardMaterial || material instanceof MeshLambertMaterial))
        continue
      if (seen.has(material)) continue
      seen.add(material)
      const key = material.customProgramCacheKey()
      const previous = material.onBeforeCompile
      material.customProgramCacheKey = () => key + '-grafenberg-shadow-edge'
      material.onBeforeCompile = function (shader, renderer) {
        previous.call(this, shader, renderer)
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <lights_fragment_begin>',
          lighting,
        )
      }
    }
  })
  return stage
}
