import { afterEach, expect, it, vi } from 'vitest'
import { Mesh, MeshStandardMaterial, NoColorSpace, SRGBColorSpace } from 'three'
import { circuits } from '../world/course'
import { initialMaps } from '../world/initialMaps'
import { createValleyRoad } from './road'

afterEach(() => vi.unstubAllGlobals())

it('loads each pair of maps once, including the first farm track after town', async () => {
  const { manager, ready } = initialMaps()
  const request = vi.fn(async (_url: string) => new Response(new Uint8Array([0])))
  const close = vi.fn()
  vi.stubGlobal('fetch', request)
  vi.stubGlobal('createImageBitmap', async () => ({ width: 2048, height: 2048, close }))
  const stage = createValleyRoad(circuits.haxterberg, manager)
  try {
    await ready()
    const surface = (name: string): MeshStandardMaterial => {
      const mesh = stage.root.getObjectByName(name)
      if (!(mesh instanceof Mesh && mesh.material instanceof MeshStandardMaterial)) throw Error(name)
      return mesh.material
    }
    const asphalt = surface('Asphalt')
    expect(stage.asphalt).toBe(asphalt)
    const track = surface('Wirtschaftsweg')
    const setts = surface('Pflaster')
    const slabs = surface('Gehweg')
    expect(request.mock.calls.map(([url]) => url).sort()).toEqual([
      '/quay/asphalt-normal.webp',
      '/quay/asphalt.webp',
      '/quay/setts-normal.webp',
      '/quay/setts.webp',
    ])
    for (const [main, other] of [
      [asphalt, track],
      [setts, slabs],
    ]) {
      expect(other).not.toBe(main)
      expect(other.color.equals(main.color)).toBe(false)
      expect(other.map).toBe(main.map)
      expect(other.normalMap).toBe(main.normalMap)
      expect(main.map?.colorSpace).toBe(SRGBColorSpace)
      expect(main.normalMap?.colorSpace).toBe(NoColorSpace)
    }
    expect(setts.map).not.toBe(asphalt.map)
    expect([asphalt, track, setts, slabs].map((m) => m.normalScale.x)).toEqual([0.3, 0.42, 0.3, 0.16])
    expect(close).not.toHaveBeenCalled()
  } finally {
    stage.dispose()
  }
  expect(close).toHaveBeenCalledTimes(4)
})
