import { MeshLambertMaterial, type Texture, type Uniform } from 'three'
import { showcase } from './relief'

// Both curved corners are on the skyline from the steps, up to 335 m away.
export const reliefDistance = 400

// Keep the municipal atlas for the mottling, stains and mineral colours of the
// masonry. New joinery and reveals should never inherit a second blurry window.
const surfaces = /* glsl */ `
  uniform bool uDusk;

  float band(float distanceToLine, float halfWidth, float pixel) {
    return 1.0 - smoothstep(halfWidth - pixel, halfWidth + pixel, abs(distanceToLine));
  }

  vec3 masonry(vec3 tint, vec3 photo, vec2 st, vec2 pixel, float kind) {
    vec2 scale = kind == 1.0 ? vec2(3.9,12.0) :
                 kind == 2.0 ? vec2(.94,2.4) : vec2(4.,4.7);
    vec2 joint = st * scale;
    joint.x += .5 * mod(floor(joint.y),2.);
    float stone = fract(52.982 * fract(dot(floor(joint),vec2(.06711,.005837))));
    float gap = max(abs(fract(joint.x)-.5), abs(fract(joint.y)-.5));
    float seam = smoothstep(.405,.495,gap);
    float detail = 1. - smoothstep(.25,1.35,max(pixel.x*scale.x,pixel.y*scale.y));
    float bond = kind == 4. ? 0. : detail * (.14*(stone-.5) + seam * (kind==1.? .19 : -.42));
    // Broad variation survives minification. Limit glare and double exposure
    // where an oblique source image catches sky or the adjacent building.
    vec3 surface = clamp(.72 + photo * .98, .78, 1.19);
    if (kind == 1.) surface = mix(vec3(.94),surface,.72);
    if (kind == 4.) {
      // Retain mineral colour and patina, suppress old window outlines in
      // the pale render. Keep visual texture when viewed across the light.
      vec3 chroma = photo - vec3(dot(photo, vec3(.299,.587,.114)));
      surface = mix(vec3(.94),surface,.21)+clamp(chroma,-.15,.15)*.47;
    }
    return tint * (1. + bond) * surface;
  }

  vec3 windowPane(vec3 normal, vec2 st, vec2 pixel, float kind, float room, inout vec3 glow) {
    vec3 ray = transformDirectionByInverseViewMatrix(-vViewPosition, viewMatrix);
    vec3 n = transformDirectionByInverseViewMatrix(normal, viewMatrix);
    vec3 reflection = reflect(ray,n);
    float edge = 1.-max(0.,-dot(ray,n));
    float height = reflection.y + (room-.5)*.045;
    float horizon = .045+.024*sin(reflection.x*41.+reflection.z*54.);
    vec3 sky = mix(vec3(.53,.57,.60),vec3(.15,.31,.48),smoothstep(.0,.45,height));
    vec3 bank = mix(vec3(.033,.048,.045), sky,smoothstep(horizon-.025,horizon+.025,height));
    float shadow = .31+.69*smoothstep(.02,.225,min(1.-st.y,st.x));
    shadow *= .82+.18*smoothstep(.0,.1,1.-st.x);
    float ax = .48*pixel.x, ay = .48*pixel.y;
    bool shop = kind==5.;
    bool three = kind==7.;
    vec2 side = min(st,1.-st);
    float frame = max(band(side.x,.037,ax),band(side.y,.035,ay));
    float upright = three ? abs(side.x-.263) : st.x-.5;
    frame = max(frame,band(upright,three?.017:.022,ax));
    frame = max(frame,band(st.y-.725,.018,ay));
    if (three) frame = max(frame,.78*band(abs(st.y-.38)-.113,.006,ay));
    if (kind == 8.) frame = max(frame,.65*band(st.y-.43,.007,ay));
    frame = mix(frame,three?.28:.22,smoothstep(.11,.42,max(ax,ay)));
    vec3 interior = mix(vec3(.018,.021,.027),vec3(.097,.075,.058),room*room);
    float blind = step(.77,room)*smoothstep(.18,.24,st.y+room*2.35-2.37);
    interior = mix(interior,vec3(.22,.225,.21),blind*.67);
    // Offset the curtain behind the glazing along the oblique eye ray.
    float inside = st.x + dot(ray,vec3(n.z,0.,-n.x))*.16/max(.28,1.-edge);
    float drape = smoothstep(.33,.56,abs(inside-.5))*step(.35,room);
    interior += drape*vec3(.068,.056,.046)*(.8+.2*sin(inside*51.));
    float bottles = 0.;
    if (shop) {
      // Shelving, sunlit ceiling and objects set behind the outer glazing.
      vec2 roomUV = vec2(inside,st.y+ray.y*.27);
      float ledge = band(roomUV.y-.3,.017,ay) + band(roomUV.y-.5,.015,ay)*step(.3,room);
      float display = fract(sin(floor(roomUV.x*13.)*1.548 + floor(roomUV.y*5.) + room*5.)*453.25);
      if (uDusk && vMapUv.y < .15) {
        // Backlit bottles on the lower shelf, with the same parallax as
        // the shelf. Fade the silhouettes before their necks become specks.
        float s = fract(roomUV.x*13.)-.5;
        float h = roomUV.y-.314;
        float radius = mix(.23,.081,smoothstep(.03,.055,h));
        bottles = band(s,radius,13.*ax) * band(h-.04,.04,ay)
                * smoothstep(.28,.65,display) * (1.-smoothstep(.007,.028,ax));
      }
      vec3 wares = mix(vec3(.044,.075,.071),vec3(.143,.087,.045),room);
      interior = mix(vec3(.023,.026,.027),wares,display*.78);
      interior += vec3(.19,.132,.071)*ledge*(.45+.65*room);
      interior *= .56+.44*smoothstep(.22,.38,roomUV.y);
      glow += vec3(.33,.171,.052)*band(roomUV.y-.68,.025,ay)*(1.-frame)*(.36+.83*room);
    }
    if (uDusk) {
      // Coloured light behind the glass. The reveal, blind, curtains and
      // mullions all break up the luminous area before the distance blend.
      vec3 bulb = mix(vec3(1.,.424,.143),vec3(.86,.696,.49),vMapUv.y);
      float pool = max(0.,1. - abs(inside - .3 - .42*room));
      float wall = (.21 + .64*st.y + .22*pool) * (1.-.53*blind-.27*drape);
      float detail = 1. - smoothstep(.035,.18,max(ax,ay));
      if (shop) {
        vec2 q = vec2(inside - .27 - room*.43, st.y + ray.y*.27 - .53 - room*.1);
        float pendant = band(q.y,.024,ay+.006) * band(q.x,max(.012,.049-.49*q.y),ax+.005);
        float cord = band(q.x,.004,ax) * step(.02,q.y);
        float counter = smoothstep(.19,.31,st.y);
        wall = (.07+.47*pool*pool) * (.36+.64*counter) + interior.r * 1.18;
        if (vMapUv.y < .15) {
          wall += detail*(pendant*3.1 - .16*cord + .41*max(0.,1.-length(q*vec2(4.,5.))));
          wall *= (1.-.78*bottles) * (1.-.84*smoothstep(.71,.91,st.y));
        }
        glow *= .18 + .38 * vMapUv.x;
      } else {
        // The back wall ends at the ceiling, behind the plane of the blind.
        float ceiling = smoothstep(.78-ay,.81+ay,st.y + .36*ray.y + .13*room);
        float furniture = smoothstep(.13-ay,.18+ay,st.y+.08*room);
        wall *= 1. - detail * (.32*ceiling + .45*(1.-furniture));
      }
      float transmit = (1.-frame)*(.32+.68*shadow);
      float strength = vMapUv.x * transmit * (1.-.56*edge*edge);
      glow += bulb * strength * max(wall, .04);
      glow += bank * vec3(.32,.44,.67) * (.09+.36*edge*edge) * transmit;
    } else {
      float lamp = step(.915,room) * smoothstep(.55,.93,st.y) + (shop ? .18 : 0.);
      glow += (bank*(.112+.46*edge*edge) + vec3(.17,.082,.026)*lamp) * (1.-frame)*shadow;
    }
    return shadow * mix(interior,shop ? vec3(.082,.074,.065) : vec3(.64,.63,.604), frame);
  }
`

export function facadeMaterial(atlas: Texture, dusk: Uniform<boolean>, displayShader = '') {
  const mat = new MeshLambertMaterial({ map: atlas, vertexColors: true })
  if (displayShader) mat.defines = { STREET_DISPLAY: 1 }
  mat.alphaToCoverage = true
  mat.name = 'Rathausufer · Mauerwerk und Verglasung'
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uDusk = dusk
    const varying = 'varying vec3 vSurface;\n'
    shader.vertexShader =
      varying +
      'attribute vec3 surface;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvSurface = surface;',
      )
    shader.fragmentShader =
      varying +
      shader.fragmentShader
        .replace('#include <map_fragment>', '')
        .replace('void main() {', surfaces + displayShader + '\nvoid main() {')
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `
        #include <normal_fragment_maps>
        // The ride uses MSAA. Hand the surface back to the original photo
        // over sixty metres, without a translucent sorting pass.
        diffuseColor.a = 1. - smoothstep(${reliefDistance - 60}.,${reliefDistance}.,length(vViewPosition));
        float kind = floor(vSurface.z + .0001);
        vec2 pixel = max(fwidth(vSurface.xy),vec2(.0001));
        #ifdef STREET_DISPLAY
        if (kind >= ${showcase}.) {
          diffuseColor.rgb = displayPane(normal, vSurface.xy, pixel, kind, diffuseColor.rgb, totalEmissiveRadiance);
        } else
        #endif
        if (kind >= 5.) {
          diffuseColor.rgb = windowPane(normal,vSurface.xy,pixel,kind,fract(vSurface.z),totalEmissiveRadiance);
        } else if (kind == -2.) {
          // A dark mesh in front of the scaffolding. Fade the weave before
          // individual threads alias. Folds remain visible from a distance.
          vec2 cloth=vSurface.xy;
          float weave=1.-smoothstep(.007,.028,max(pixel.x,pixel.y));
          float fold=cloth.x+.048*sin(3.1*cloth.y+cloth.x);
          float billow=.10*sin(fold*5.2)+.052*sin(fold*21.+cloth.y*.7);
          vec2 thread=cos(cloth*153.);
          float shade=1.+billow+.074*weave*(thread.x+thread.y);
          diffuseColor.rgb*=shade;
        } else if (kind != 0.) {
          diffuseColor.rgb = masonry(diffuseColor.rgb,texture2D(map,vMapUv).rgb,vSurface.xy,pixel,kind);
        } else if (uDusk) {
          totalEmissiveRadiance += vec3(.135,.059,.019) * vMapUv.x;
        }
      `,
        )
  }
  return mat
}
