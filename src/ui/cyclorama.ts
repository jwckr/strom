import * as THREE from 'three'

/** One continuous curved backdrop. The primary light casts on the flat part of the sweep. */
export function cyclorama() {
  const root = new THREE.Group()
  const profile: [number, number][] = [
    [0, 9],
    [0, -1.6],
  ]
  for (let i = 1; i <= 24; i++) {
    const t = (i * Math.PI) / 48
    profile.push([1.2 * (1 - Math.cos(t)), -1.6 - 1.2 * Math.sin(t)])
  }
  profile.push([9, -2.8])
  const position: number[] = []
  const faces: number[] = []
  for (const [y, z] of profile) {
    const i = position.length / 3
    position.push(-12, y, z, 12, y, z)
    if (i > 0) faces.push(i - 2, i - 1, i, i, i - 1, i + 1)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geo.setIndex(faces)
  const angle = { value: 0 }
  const sheet = new THREE.ShaderMaterial({
    uniforms: { angle },
    vertexShader: `
      varying vec3 vStage;
      void main(){
        vStage=position;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }
    `,
    fragmentShader: `
      varying vec3 vStage;
      uniform float angle;
      float grain(vec2 p) {
        vec3 p3=fract(p.xyx*vec3(.1031,.1030,.0973));
        p3+=dot(p3,p3.yzx+33.33);
        return fract((p3.x+p3.y)*p3.z);
      }
      float spot(vec2 p) { return exp(-dot(p,p)); }
      float band(float r, float width) {
        float aa=fwidth(r)+.0001;
        return 1.-smoothstep(width-aa,width+aa,abs(r));
      }
      void main(){
        vec3 p=vStage;
        vec2 wall=vec2(p.x,p.y-.77);
        vec2 floorUV=p.xz;
        float radius=length(floorUV);
        float backdrop=spot((wall+vec2(.34,.0))/vec2(2.35,1.79));
        float spill=spot((wall+vec2(.94,.58))/vec2(1.48,1.36));
        vec3 col=vec3(.005,.007,.010)+vec3(.055,.078,.099)*backdrop;
        col+=vec3(.019,.020,.023)*spill;
        float pavement=smoothstep(-2.78,-1.04,p.z);
        vec3 base=vec3(.004,.005,.008);
        base+=vec3(.067,.080,.090)*spot((floorUV+vec2(.18,.68))/vec2(1.48,1.67));
        base+=vec3(.017,.020,.024)*spot((floorUV+vec2(1.34,.1))/vec2(.48,2.4));
        base*=1.-.068*smoothstep(1.035,1.04,radius);
        // The three lanes of the mark run round the rider.
        base=mix(base,vec3(.527,.965,.112),band(radius-1.050,.011));
        base=mix(base,vec3(.115,.631,.162),band(radius-1.088,.011));
        base=mix(base,vec3(.009,.235,.212),band(radius-1.126,.011));
        float c=cos(angle), s=sin(angle);
        vec2 local=mat2(c,s,-s,c)*floorUV;
        vec2 tires=vec2(local.x,abs(local.y)-.502);
        float shadow=spot(local/vec2(.29,.79))*.4+spot(local/vec2(.58,.93))*.19;
        shadow+=spot(tires/vec2(.075,.261))*.45+spot(tires/vec2(.026,.123))*.4;
        base*=1.-min(shadow,.975);
        col=mix(col,base,pavement);
        vec2 paper=p.xz*vec2(1150.,518.);
        col*=1.+pavement*(grain(floor(paper))-.5)*.045;
        gl_FragColor=vec4(col,1.);
        #include <colorspace_fragment>
        gl_FragColor.rgb+=(grain(gl_FragCoord.xy)-.5)*.013;
      }
    `,
  })
  const background = new THREE.Mesh(geo, sheet)
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(8, 4.4),
    new THREE.ShadowMaterial({ opacity: 0.37, depthWrite: false }),
  )
  shadow.rotateX(-Math.PI / 2)
  shadow.position.y = 0.0004
  shadow.receiveShadow = true
  root.add(background, shadow)
  return {
    root,
    angle,
    dispose() {
      root.removeFromParent()
      geo.dispose()
      sheet.dispose()
      shadow.geometry.dispose()
      shadow.material.dispose()
    },
  }
}
