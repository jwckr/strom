import { Matrix4, ShaderMaterial, WebGLRenderTarget } from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

// Read a small depth grid from the actual HDR pass. Flag solid geometry
// between camera and bicycle in the entire foreground crop (also gaps
// between spokes). Leave the road and the contact patches out of the test.
export function depthCheck(box) {
  const width = 96,
    height = 144
  const pixels = new Uint8Array(width * height * 4)
  const target = new WebGLRenderTarget(width, height, { depthBuffer: false })
  const clipToBike = new Matrix4()
  const depth = { value: null }
  const quad = new FullScreenQuad(
    new ShaderMaterial({
      uniforms: {
        depth,
        clipToBike: { value: clipToBike },
        rect: {
          value: [
            box.left / innerWidth,
            1 - (box.top + box.height) / innerHeight,
            box.width / innerWidth,
            box.height / innerHeight,
          ],
        },
      },
      vertexShader: `
      varying vec2 coord;
      uniform vec4 rect;
      void main(){
        coord=rect.xy+uv*rect.zw;
        gl_Position=vec4(position.xy,0.,1.);
      }`,
      fragmentShader: `
      varying vec2 coord;
      uniform highp sampler2D depth;
      uniform mat4 clipToBike;
      void main(){
        vec3 p=vec3(coord,texture2D(depth,coord).r);
        vec4 b=clipToBike*vec4(p*2.-1.,1.);
        gl_FragColor=vec4(b.y>.08*b.w && b.x<-.05*b.w ? 1.:0., 0., 0., 1.);
      }`,
    }),
  )
  return (renderer, texture, camera, bike) => {
    depth.value = texture
    clipToBike
      .copy(bike.matrixWorld)
      .invert()
      .multiply(camera.matrixWorld)
      .multiply(camera.projectionMatrixInverse)
    const previous = renderer.getRenderTarget()
    renderer.setRenderTarget(target)
    quad.render(renderer)
    renderer.setRenderTarget(previous)
    renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels)
    let blocked = 0
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i]) blocked++
    return blocked
  }
}
