import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshLambertMaterial,
  SRGBColorSpace,
  Texture,
  Uniform,
} from 'three'
import { releaseAfterUpload } from '../terrain/upload'
import { elevations } from './elevations'
import { facades, reliefBytes, type Street } from './facades'
import { lightmap, lightPhotographs } from './lightmap'
import { reliefDistance } from './material'

export interface Twin {
  root: Group
  /** Pass the unmodified integer x,z anchor of each src/city row, not a camera position. */
  covers(x: number, z: number): boolean
  setDusk(enabled: boolean): void
  update(x: number, z: number): void
  dispose(): void
}

// RGBA8, 4096² through 1², plus float positions/normals and normalised ushort UVs.
const atlasBytes = (4 * (4 ** 13 - 1)) / 3
const key = (x: number, z: number) => x * 65536 + z

/** One local file keeps geometry, atlas and replacement list in sync. */
export async function loadTwin(base = '/twin/', signal?: AbortSignal, street?: Street): Promise<Twin> {
  const response = await fetch(base.replace(/\/?$/, '/ufer.bin'), { mode: 'same-origin', signal })
  if (!response.ok) throw new Error(`Missing Düsseldorf building cache (HTTP ${response.status})`)
  const { image, geometry, sizes, remaining, anchors } = unpack(await response.arrayBuffer())
  const bitmap = await createImageBitmap(image)
  try {
    signal?.throwIfAborted()
    if (bitmap.width !== 4096 || bitmap.height !== 4096) {
      throw new Error('Invalid TWN1 atlas or geometry budget')
    }
    return buildTwin(bitmap, geometry, sizes, remaining, anchors, street)
  } catch (error) {
    bitmap.close()
    throw error
  }
}

function unpack(data: ArrayBuffer) {
  if (data.byteLength < 16) throw new Error('Missing TWN1 header')
  const [magic, count, chunks, imageSize] = new Uint32Array(data, 0, 4)
  const offset = 16 + 4 * (chunks + count)
  if (magic !== 0x314e5754 || !chunks || chunks > 15 || !count || offset >= data.byteLength) {
    throw new Error('Invalid TWN1 header')
  }
  const sizes = new Uint32Array(data, 16, chunks)
  const vertices = sizes.reduce((n, k) => n + k, 0)
  const imageOffset = offset + 16 * vertices
  if (sizes.some((n) => !n || n % 3) || !imageSize || imageOffset + imageSize !== data.byteLength) {
    throw new Error('Invalid TWN1 section sizes')
  }
  const points = new Int16Array(data, 16 + 4 * chunks, count * 2)
  const anchors = new Set<number>()
  for (let i = 0; i < points.length; i += 2) anchors.add(key(points[i], points[i + 1]))

  const remaining = 100_000_000 - (vertices * 28 + atlasBytes)
  if (remaining < 0) throw new Error('Invalid TWN1 atlas or geometry budget')
  // Neither the size table nor the XYZ/UV views should pin the WebP tail.
  return {
    image: new Blob([new Uint8Array(data, imageOffset)], { type: 'image/webp' }),
    geometry: data.slice(offset, imageOffset),
    sizes: Array.from(sizes),
    remaining,
    anchors,
  }
}

function buildTwin(
  bitmap: ImageBitmap,
  data: ArrayBuffer,
  sizes: number[],
  remaining: number,
  anchors: Set<number>,
  street?: Street,
): Twin {
  const atlas = new Texture(bitmap)
  releaseAfterUpload(atlas)
  atlas.flipY = false
  atlas.colorSpace = SRGBColorSpace
  atlas.anisotropy = 4
  atlas.needsUpdate = true
  const material = new MeshLambertMaterial({ map: atlas, side: DoubleSide })
  const root = new Group()
  root.name = 'Düsseldorf · Uferfassaden'
  const meshes: Mesh<BufferGeometry, MeshLambertMaterial>[] = []
  let cursor = 0
  for (const n of sizes) {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(data, cursor, 3 * n), 3))
    geometry.setAttribute(
      'uv',
      new BufferAttribute(new Uint16Array(data, cursor + 12 * n, 2 * n), 2, true),
    )
    cursor += 16 * n
    geometry.computeVertexNormals()
    geometry.computeBoundingBox()
    const mesh = new Mesh(geometry, material)
    root.add(mesh)
    meshes.push(mesh)
  }

  const dusk = new Uniform(false)
  const fronts = street ? [] : elevations()
  const relief = facades(meshes, atlas, remaining, dusk, fronts, street)
  const windows = fronts.length ? lightmap(meshes, fronts, remaining - reliefBytes(relief)) : undefined
  if (windows) lightPhotographs(material, windows, dusk)
  street?.finish?.(meshes, material, dusk)
  for (const mesh of relief) root.add(mesh)
  const batches = [...meshes, ...relief]

  function update(x: number, z: number) {
    for (const mesh of batches) {
      const { min, max } = mesh.geometry.boundingBox!
      const dx = Math.max(0, min.x - x, x - max.x)
      const dz = Math.max(0, min.z - z, z - max.z)
      const d2 = dx * dx + dz * dz
      // Include the offset from the rider's position to the chase camera.
      mesh.visible = d2 <= (mesh.material === material ? 1500 : reliefDistance + 15) ** 2
      mesh.castShadow = mesh.receiveShadow = d2 < 125 ** 2
    }
  }

  function dispose() {
    if (!meshes.length) return
    root.removeFromParent()
    root.clear()
    for (const mesh of batches) mesh.geometry.dispose()
    relief[0]?.material.dispose()
    relief.length = batches.length = 0
    meshes.length = 0
    anchors.clear()
    material.dispose()
    windows?.dispose()
    atlas.dispose()
  }

  const covers = (x: number, z: number) =>
    Number.isInteger(x) && Number.isInteger(z) && Math.abs(z) <= 32767 && anchors.has(key(x, z))
  function setDusk(enabled: boolean) {
    dusk.value = enabled
  }
  return { root, covers, setDusk, update, dispose }
}
