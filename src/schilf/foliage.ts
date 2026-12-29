import { hasCoverage } from '../world/coverage'
import {
  CustomBlending,
  DoubleSide,
  Float32BufferAttribute,
  InstancedBufferGeometry,
  MeshLambertMaterial,
  OneFactor,
  ZeroFactor,
  type Texture,
  type Vector4,
} from 'three'

// Two offset fans. The lower halves remain upright while the tips sweep
// apart. The second fan shows the other member of the same botanical pair.
export function fans() {
  const positions: number[] = [],
    normals: number[] = [],
    uv: number[] = [],
    indices: number[] = []
  for (let j = 0; j < 2; j++) {
    const a = j * 1.79,
      c = Math.cos(a),
      s = Math.sin(a)
    for (const t of [0, 0.48, 1])
      for (const side of [-1, 1]) {
        const across = side * (0.48 + 0.38 * t)
        const out = 0.048 + 0.33 * t * t
        const x = c * across - s * out,
          z = s * across + c * out
        positions.push(x, t, z)
        normals.push(x, 0.88, z)
        uv.push(0.5 + 0.5 * side, t)
      }
    for (let i = j * 6; i < j * 6 + 4; i += 2) indices.push(i, i + 1, i + 2, i + 1, i + 3, i + 2)
  }
  const geo = new InstancedBufferGeometry()
  geo.setIndex(indices)
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geo.setAttribute('normal', new Float32BufferAttribute(normals, 3))
  geo.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  return geo
}

const varyings = /* glsl */ `
  centroid varying vec2 plantUv;
  varying float growth;
`
const vertex = /* glsl */ `
  float t=position.y;
  float layer=pigment.x;
  float second=step(6.,float(gl_VertexID));
  layer=2.*floor(layer*.5)+mod(layer+second,2.);
  vec2 scale=vec2(1.,layer<4.?2.:1.);
  plantUv=(vec2(mod(layer,4.),floor(.25*layer))+uv*scale)*.25;
  float d=distance(air.xy,origin.xz)/pigment.w;
  growth=1.-smoothstep(.72,1.,d);
  vec2 foot=turn*position.xz;
  float crown=origin.w*(1.-.11*second);
  float field=dot(origin.xz,vec2(.24,.17));
  float gust=sin(1.47*air.z-field)+.42*sin(2.35*air.z-.74*field);
  float swish=.008*sin(3.43*air.z+3.1*field+second+uv.x);
  float wind=(.026*gust+swish)*t*t*crown;
  float rise=t*(crown*growth+max(-origin.y,0.))-.205*(1.-t);
  rise+=dot(foot,span.zw)*(1.-t);
  vec3 transformed=origin.xyz;
  transformed.y+=rise;
  transformed.xz+=foot+vec2(.87,.49)*wind;
  float occlusion=.19+.81*smoothstep(.04,.77,t);
  vec3 tint=mix(vec3(.82,.98,1.),vec3(1.15,.88,.72),pigment.y);
  vColor.rgb=tint*pigment.z*occlusion*mix(vec3(1.),vec3(.88,.96,1.09),air.w);
`

export function foliage(air: Vector4, map: Texture) {
  const mat = new MeshLambertMaterial({
    map,
    side: DoubleSide,
    vertexColors: true,
    alphaToCoverage: true,
    // Preserve destination alpha, only the sample mask changes.
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: ZeroFactor,
    blendSrcAlpha: ZeroFactor,
    blendDstAlpha: OneFactor,
  })
  mat.name = 'Havel · Röhricht, Ried und Weiden'
  mat.onBeforeCompile = (shader, renderer) => {
    shader.uniforms.air = { value: air }
    const msaa = hasCoverage(renderer)
    shader.vertexShader =
      varyings +
      `
      attribute vec4 origin, span, pigment;
      uniform vec4 air;
    ` +
      shader.vertexShader
        .replace(
          '#include <beginnormal_vertex>',
          `
        #include <beginnormal_vertex>
        mat2 turn=mat2(span.x,span.y,-span.y,span.x);
        objectNormal.xz=turn*normal.xz-span.zw*.53;
      `,
        )
        .replace('#include <begin_vertex>', vertex)
    shader.fragmentShader =
      varyings +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
        // Cap the mip footprint before it can include a neighbouring plant.
        vec2 gx=clamp(dFdx(plantUv),-.022,.022);
        vec2 gy=clamp(dFdy(plantUv),-.022,.022);
        vec4 ink=textureGrad(map,plantUv,gx,gy);
        vec2 edge=min(vMapUv,1.-vMapUv);
        float mask=ink.a*growth*smoothstep(0.,.049,min(edge.x,edge.y));
        if(mask < ${msaa ? '.055' : '.34'}) discard;
        diffuseColor.a=smoothstep(.04,.77,mask);
        diffuseColor.rgb*=ink.rgb/max(.18,ink.a);
      `,
        )
        .replace(
          '#include <normal_fragment_begin>',
          `
        #include <normal_fragment_begin>
        normal*=faceDirection;
      `,
        )
  }
  return mat
}

// A notched, cupped pad at the flat water surface. The two sides of the
// notch turn up to catch different amounts of light.
export function pads(air: Vector4) {
  const geo = new InstancedBufferGeometry()
  const positions = [0, 0, 0],
    indices: number[] = []
  for (let i = 0; i <= 11; i++) {
    const angle = 0.13 + (i * (Math.PI * 2 - 0.26)) / 11
    positions.push(Math.cos(angle) * 0.9, i % 3 === 0 ? 0.037 : 0.006, Math.sin(angle))
    if (i) indices.push(0, i + 1, i)
  }
  geo.setIndex(indices)
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geo.computeVertexNormals()
  const material = new MeshLambertMaterial({ color: 0x658032 })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.air = { value: air }
    shader.vertexShader =
      `
      attribute vec4 origin, span, pigment;
      uniform vec4 air;
    ` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
      float d=distance(air.xy,origin.xz)/pigment.w;
      float fade=1.-smoothstep(.68,1.,d);
      mat2 turn=mat2(span.x,span.y,-span.y,span.x);
      vec3 transformed=vec3(origin.x,.012+position.y*length(span.xy),origin.z);
      transformed.xz+=turn*position.xz*fade;
    `,
      )
  }
  return { geo, material }
}
