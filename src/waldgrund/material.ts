import { hasCoverage } from '../world/coverage'
import {
  CustomBlending,
  DoubleSide,
  MeshLambertMaterial,
  OneFactor,
  ShaderMaterial,
  ZeroFactor,
  type Texture,
  type Vector3,
} from 'three'
import { contactRange } from './scatter'

const attributes = /* glsl */ `
  attribute vec4 origin, span, pigment;
  uniform vec3 observer;
`
const varying = /* glsl */ `
  centroid varying vec2 leafUv;
  varying float coverage;
  varying float rise;
  flat varying float isTwig;
`

const orient = /* glsl */ `
  #include <beginnormal_vertex>
  mat2 turn = mat2(span.x,span.y,-span.y,span.x);
  objectNormal.xz = turn*normal.xz*1.52 - span.zw*.66;
`
const plant = /* glsl */ `
  float d = distance(observer.xy, origin.xz);
  float fade = 1.-smoothstep(.59,1.,d/pigment.w);
  float kind = pigment.x;
  bool fallen = kind >= 12.;
  bool flower = kind >= 8. && kind < 10.;
  isTwig = float(detail.x<0.);
  if(isTwig>0. && kind<13.) fade=0.;
  float layer = 2.*floor(.5*kind)+mod(kind+detail.x,2.);
  if(flower && detail.x>0.) layer=mod(kind,2.);
  leafUv = (vec2(mod(layer,4.),floor(.25*layer))+uv)*.25;

  vec2 foot = turn*position.xz*smoothstep(0.,.64,fade);
  vec3 transformed = origin.xyz;
  transformed.y += dot(foot,span.zw);
  rise = .1;
  if(fallen) {
    transformed.y += position.y*origin.w*fade+.001-.023*(1.-fade);
  } else {
    // Match the travelling gust in Grunewald. A little faster local
    // motion in the tips, with zero displacement at every root.
    float field = dot(origin.xz,vec2(.24,.17));
    float t = observer.z;
    float wave = sin(1.47*t-field)+.42*sin(2.35*t-.74*field);
    float ripple = sin(3.43*t+3.1*field+6.*span.y+position.x*2.);
    float flex = (.026*wave+.009*ripple)*detail.y*fade*origin.w;
    foot += vec2(.87,.49)*flex;
    float height = position.y*origin.w;
    if(flower && detail.x>0.) height*=.62;
    rise=height*fade-.016-.109*(1.-fade);
    transformed.y += rise;
  }
  transformed.xz += foot;
  coverage = smoothstep(.015,.81,fade);
  vec3 tint = mix(vec3(.82,.83,.88),vec3(1.41,.84,.83),pigment.y);
  vColor.rgb *= tint*pigment.z;
`

export function foliage(observer: Vector3, map: Texture) {
  const mat = new MeshLambertMaterial({
    side: DoubleSide,
    map,
    vertexColors: true,
    alphaToCoverage: true,
    // Preserve the canvas alpha when the MSAA mask is written.
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: ZeroFactor,
    blendSrcAlpha: ZeroFactor,
    blendDstAlpha: OneFactor,
  })
  mat.name = 'Grunewald · Krautschicht'
  mat.onBeforeCompile = (shader, renderer) => {
    const msaa = hasCoverage(renderer)
    shader.uniforms.observer = { value: observer }
    shader.vertexShader =
      attributes +
      varying +
      'attribute vec2 detail;\n' +
      shader.vertexShader
        .replace('#include <beginnormal_vertex>', orient)
        .replace('#include <begin_vertex>', plant)
    shader.fragmentShader =
      varying +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          /* glsl */ `
        vec2 gx=clamp(dFdx(vMapUv)*.25,-.016,.016);
        vec2 gy=clamp(dFdy(vMapUv)*.25,-.016,.016);
        vec4 ink = isTwig>.5 ? vec4(.152,.091,.052,1.) : textureGrad(map,leafUv,gx,gy);
        float mask=ink.a*coverage*mix(.20,1.,smoothstep(-.012,.052,rise));
        if(mask < ${msaa ? '.06' : '.33'}) discard;
        diffuseColor.a = smoothstep(.06,.76,mask);
        diffuseColor.rgb *= ink.rgb/max(ink.a,.22);
      `,
        )
        .replace(
          '#include <normal_fragment_begin>',
          /* glsl */ `
        #include <normal_fragment_begin>
        normal *= faceDirection;
      `,
        )
  }
  return mat
}

/** One small near-only contact per plant. No second foliage pass into
 * the sun's shadow map. Depth tests still hide contacts under opaque land. */
export function shade(observer: Vector3) {
  return new ShaderMaterial({
    name: 'Grunewald · Wurzelschatten',
    transparent: true,
    depthWrite: false,
    uniforms: { observer: { value: observer } },
    vertexShader: /* glsl */ `
      ${attributes}
      varying vec2 disc;
      varying float strength;
      void main() {
        disc=position.xz;
        float d=distance(observer.xy,origin.xz);
        float fade=1.-smoothstep(6.,${contactRange.toFixed(1)},d);
        strength=fade*(.143+.36*origin.w);
        vec2 foot=disc*.83*length(span.xy)*smoothstep(0.,.52,fade);
        vec3 p=origin.xyz+vec3(foot.x,.009+dot(foot,span.zw),foot.y);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 disc;
      varying float strength;
      void main() {
        gl_FragColor=vec4(0.,0.,0.,strength*(1.-smoothstep(.01,1.,dot(disc,disc))));
      }
    `,
  })
}
