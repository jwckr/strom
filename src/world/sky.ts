import * as THREE from 'three'
import { baseOnly } from '../pack'
import { loadPanorama } from './skyPanorama'

export type LightMode = 'day' | 'sunset' | 'dusk'
export type Quality = 'auto' | 'eco' | 'high'

const vertexShader = /* glsl */ `
  varying vec3 vRay;
  void main() {
    vRay = position;
    vec4 origin = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
    gl_Position = origin.xyww;
  }
`
const fragmentShader = /* glsl */ `
  uniform sampler2D cloudAtlas;
  uniform vec3 sunlight;
  uniform bool hasAtlas;
  uniform bool evening;
  uniform bool dusk;
  uniform vec3 haze;
  varying vec3 vRay;
  void main() {
    vec3 ray = normalize(vRay);
    float h = clamp(ray.y, 0., 1.);
    float sun = max(0., dot(ray, sunlight));
    float glow = pow(sun, 11.);
    vec3 zenith = evening ? vec3(.085,.124,.255) : vec3(.043,.212,.455);
    vec3 sky = mix(haze,zenith, 1.-exp(-h * (evening ? 6.4 : 7.6)));
    // The below-horizon glow and the last grazing illumination on the
    // landscape have the same azimuth, but deliberately different elevations.
    float west = max(0.,dot(ray.xz,normalize(sunlight.xz)));
    float afterglow = pow(west, 3.);
    if(dusk) {
      sky = mix(vec3(.157,.193,.378),vec3(.018,.038,.123),1.-exp(-h*4.9));
      sky += vec3(.79,.295,.103)*exp(-abs(h-.044)*11.)*(.19+afterglow);
      sky += vec3(.195,.033,.059)*(.22+afterglow)*exp(-abs(h-.13)*5.);
    }
    if (hasAtlas) {
      // Both panoramas have their peak at u≈.5995. Suppress the photographic
      // sun before adding our own disc so its image matches cast shadows.
      float u = fract(.5995 + (atan(ray.z,ray.x) - atan(sunlight.z,sunlight.x)) / 6.2831853);
      float elevation = asin(h) / 3.14159265;
      float v = evening ? min(.997,.509 + .44*elevation + .62*elevation*smoothstep(.03,.16,elevation))
                        : min(.997, .50 + 1.65*elevation);
      vec3 hdr = min(texture2D(cloudAtlas, vec2(u,v)).rgb,vec3(3.8));
      if (dusk) {
        float cloud = smoothstep(.54,2.52,dot(hdr,vec3(.3,.56,.14)));
        vec3 cloudTop = vec3(.033,.061,.123)+hdr*vec3(.014,.019,.038);
        float rim = smoothstep(1.7,3.8,hdr.r) * (1.-smoothstep(.04,.51,h));
        cloudTop += vec3(.49,.158,.09)*(.19+afterglow)*rim;
        sky = mix(sky,cloudTop,.78*cloud);
      } else if (evening) {
        vec3 amber = vec3(1.,.51,.205);
        float cloud = smoothstep(.72,2.95,dot(hdr,vec3(.3,.56,.14)));
        vec3 light = mix(amber, vec3(.95,.74,.66),smoothstep(.10,.39,h));
        sky += (hdr*.13+cloud*light*.49) * (.8+.36*glow);
        sky += amber*exp(-abs(h-.058)*10.)*(.46+glow*.92);
      } else {
        float cloud = smoothstep(.35,1.52,dot(hdr,vec3(.3,.56,.14)));
        vec3 cotton = vec3(.57,.60,.63) + hdr * vec3(.68,.655,.623);
        sky = mix(sky + hdr * vec3(.035,.068,.12), cotton, cloud*.89);
      }
    }
    sky = mix(haze, sky, smoothstep(-.032,dusk?.053:.092,h));
    vec3 sunColor = evening ? vec3(1.,.466,.125) : vec3(1.,.905,.705);
    if(!dusk) sky += sunColor * ((evening?.85:.30)*glow + 3.7*pow(sun,470.) + 21.*smoothstep(.99991,.99996,sun));
    gl_FragColor = vec4(sky,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

const lightDirection = (mode: LightMode) =>
  (mode === 'day'
    ? new THREE.Vector3(-0.91, 0.607, 0.43)
    : mode === 'dusk'
      ? new THREE.Vector3(-0.74, 0.28, 0.7)
      : new THREE.Vector3(-0.692, 0.137, 0.79)
  ).normalize()

export function createSky(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  mode: LightMode,
  manager?: THREE.LoadingManager,
) {
  const sun = new THREE.DirectionalLight()
  const fill = new THREE.HemisphereLight()
  const direction = lightDirection(mode)
  const haze = new THREE.Color()
  const fog = new THREE.FogExp2(0xcedae0, 0.00061)
  scene.fog = fog
  const uniforms = {
    cloudAtlas: { value: null as THREE.DataTexture | null },
    sunlight: { value: direction },
    hasAtlas: { value: false },
    evening: { value: false },
    dusk: { value: false },
    haze: { value: haze },
  }
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(1, 32, 20),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader,
      fragmentShader,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    }),
  )
  sky.frustumCulled = false
  sky.renderOrder = 999
  sky.name = 'Himmel'
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  const cam = sun.shadow.camera
  const across = new THREE.Vector3()
  const up = new THREE.Vector3()
  cam.left = cam.bottom = -28
  cam.right = cam.top = 28
  cam.near = 8
  cam.far = 185
  cam.updateProjectionMatrix()
  sun.shadow.bias = -0.00015
  sun.shadow.normalBias = 0.021
  sun.shadow.radius = 2
  scene.add(sky, sun, sun.target, fill)
  let disposed = false
  let active: LightMode | undefined
  let loaded: 'sunset' | 'sky' | undefined
  let wanted: 'sunset' | 'sky'
  const pending = new Set<string>()

  function change(next: LightMode) {
    if (next === active) return
    active = next
    const evening = next !== 'day'
    const dusk = next === 'dusk'
    direction.copy(lightDirection(next))
    // Same basis as the directional shadow camera looking down the sun ray.
    across.crossVectors(cam.up, direction).normalize()
    up.crossVectors(direction, across)
    uniforms.evening.value = evening
    uniforms.dusk.value = dusk
    sun.color.set(dusk ? 0xa2beff : evening ? 0xffad6a : 0xffebcc)
    sun.intensity = dusk ? 0.53 : evening ? 4.75 : 4.15
    fill.color.set(dusk ? 0xbaceff : evening ? 0xc3ceff : 0xcce3ff)
    fill.groundColor.set(dusk ? 0x8e8495 : evening ? 0x9d8583 : 0xaba295)
    fill.intensity = dusk ? 0.64 : evening ? 1.1 : 1.26
    fog.color.set(dusk ? 0x50648a : evening ? 0xffc59c : 0xb1cce3)
    fog.density = dusk ? 0.00071 : evening ? 0.00048 : 0.00042
    haze.copy(fog.color).multiplyScalar(dusk ? 1.09 : evening ? 1.2 : 1.35)
    renderer.toneMappingExposure = dusk ? 1.14 : evening ? 1.07 : 1.022
    scene.environmentIntensity = dusk ? 0.044 : evening ? 0.135 : 0.208
    scene.environmentRotation.y = 0.625 - Math.atan2(direction.z, direction.x)
    const panorama = evening ? 'sunset' : 'sky'
    wanted = panorama
    if (loaded === panorama) {
      uniforms.hasAtlas.value = true
      return
    }
    uniforms.hasAtlas.value = false
    // Both evening modes use the same HDR. Reuse an in-flight decode even
    // if the rider has clicked through all three modes before it finishes.
    if (baseOnly || pending.has(panorama)) return
    pending.add(panorama)
    loadPanorama(
      '/materials/' + panorama + '.hdr',
      manager,
      (texture) => {
        pending.delete(panorama)
        if (disposed || wanted !== panorama) {
          texture.dispose()
          return
        }
        texture.wrapS = THREE.RepeatWrapping
        texture.mapping = THREE.EquirectangularReflectionMapping
        uniforms.cloudAtlas.value?.dispose()
        uniforms.cloudAtlas.value = texture
        uniforms.hasAtlas.value = true
        // Sampling the sky works without float attachments. Three r188 also
        // renders an RGBA16F cube map if we use it for environment lighting.
        if (
          renderer.extensions.has('EXT_color_buffer_float') ||
          renderer.extensions.has('EXT_color_buffer_half_float')
        ) {
          scene.environment = texture
        }
        loaded = panorama
      },
      () => {
        pending.delete(panorama)
        /* The procedural sky is available without the optional material cache. */
      },
    )
  }
  change(mode)
  return {
    direction,
    change,
    update(x: number, y: number, z: number) {
      // Quantise only in the shadow plane. Snapping world XYZ makes static
      // edges drift between shadow texels as the bike changes direction.
      const target = sun.target.position.set(x, y, z)
      const u = (cam.right - cam.left) / sun.shadow.mapSize.x
      const v = (cam.top - cam.bottom) / sun.shadow.mapSize.y
      const tx = target.dot(across),
        ty = target.dot(up)
      target.addScaledVector(across, Math.round(tx / u) * u - tx)
      target.addScaledVector(up, Math.round(ty / v) * v - ty)
      sun.position.copy(sun.target.position).addScaledVector(direction, 108)
    },
    dispose() {
      disposed = true
      scene.environment = null
      uniforms.cloudAtlas.value?.dispose()
      uniforms.cloudAtlas.value = null
      uniforms.hasAtlas.value = false
      sky.geometry.dispose()
      sky.material.dispose()
      sun.shadow.dispose()
      scene.remove(sky, sun, sun.target, fill)
    },
  }
}
