import { BufferAttribute, BufferGeometry, Color, SRGBColorSpace, Texture } from 'three'
import { releaseAfterUpload } from '../terrain/upload'
import { baseOnly } from '../pack'

export type Face = {
  geometry: BufferGeometry
  reference: Color
  map: Texture<ImageBitmap>
}

type Packed = Omit<Face, 'map'> & { image: Blob }
const stride = 22
const limit = 6 * 1024 * 1024

function assert(ok: boolean): asserts ok {
  if (!ok) throw new RangeError('Ungültige Porträtdaten.')
}

/** The local RHP1 payload is a GZip stream with eight independent WEBP pages.
 * No general-purpose character importer runs on the browser's main thread. */
export function unpack(bytes: Uint8Array): Packed[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  assert(
    view.byteLength <= limit &&
      view.byteLength >= 8 &&
      view.getUint32(0) === 0x52485031 &&
      view.getUint32(4, true) === 8,
  )
  const faces: Packed[] = []
  let cursor = 8
  for (let id = 0; id < 8; id++) {
    assert(cursor + 16 <= view.byteLength)
    const count = view.getUint32(cursor, true),
      length = view.getUint32(cursor + 4, true),
      size = view.getUint32(cursor + 8, true)
    assert(
      count >= 3 &&
        count < 30000 &&
        length >= 3 &&
        length <= count * 9 &&
        length % 3 === 0 &&
        size > 12 &&
        size < 800000,
    )
    const reference = new Color().setRGB(
      view.getUint8(cursor + 12) / 255,
      view.getUint8(cursor + 13) / 255,
      view.getUint8(cursor + 14) / 255,
      SRGBColorSpace,
    )
    assert(Math.min(reference.r, reference.g, reference.b) > 0.004)
    cursor += 16
    assert(cursor + stride * count + length * 2 + size <= view.byteLength)
    const points = new Float32Array(count * 3),
      normal = new Int8Array(count * 3)
    const uv = new Uint16Array(count * 2),
      surface = new Uint8Array(count * 2)
    const blink = new Int8Array(count * 3),
      smile = new Int8Array(count * 3)
    for (let i = 0; i < count; i++, cursor += stride) {
      for (let j = 0; j < 3; j++) {
        points[i * 3 + j] = view.getInt16(cursor + 2 * j, true) / 32767
        normal[i * 3 + j] = view.getInt8(cursor + 6 + j)
        blink[i * 3 + j] = view.getInt8(cursor + 14 + j)
        smile[i * 3 + j] = view.getInt8(cursor + 17 + j)
      }
      const kind = view.getUint8(cursor + 9)
      assert(kind <= 3)
      surface[2 * i] = kind
      surface[2 * i + 1] = view.getUint8(cursor + 20)
      uv[2 * i] = view.getUint16(cursor + 10, true)
      uv[2 * i + 1] = view.getUint16(cursor + 12, true)
    }
    const indices = new Uint16Array(length)
    for (let i = 0; i < length; i++, cursor += 2) {
      indices[i] = view.getUint16(cursor, true)
      assert(indices[i] < count)
    }
    assert(view.getUint32(cursor) === 0x52494646 && view.getUint32(cursor + 8) === 0x57454250)
    const image = new Blob([bytes.slice(cursor, cursor + size)], { type: 'image/webp' })
    cursor += size
    const geometry = new BufferGeometry()
    geometry.setIndex(new BufferAttribute(indices, 1))
    geometry.setAttribute('position', new BufferAttribute(points, 3))
    geometry.setAttribute('normal', new BufferAttribute(normal, 3, true))
    geometry.setAttribute('uv', new BufferAttribute(uv, 2, true))
    geometry.setAttribute('region', new BufferAttribute(surface, 2))
    geometry.setAttribute('closeEye', new BufferAttribute(blink, 3, true))
    geometry.setAttribute('smile', new BufferAttribute(smile, 3, true))
    faces.push({ geometry, image, reference })
  }
  assert(cursor === view.byteLength)
  return faces
}

async function inflate(body: ReadableStream<Uint8Array<ArrayBuffer>>) {
  const stream = body.pipeThrough(new DecompressionStream('gzip'))
  const reader = stream.getReader()
  const data = new Uint8Array(limit)
  let length = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return data.subarray(0, length)
      assert(length + value.length <= limit)
      data.set(value, length)
      length += value.length
    }
  } finally {
    void reader.cancel().catch(() => {})
  }
}

/** Fail atomically to the built-in head models if any optional page is missing. */
export async function loadPortraits(signal?: AbortSignal): Promise<Face[] | undefined> {
  if (baseOnly || typeof createImageBitmap === 'undefined' || typeof DecompressionStream === 'undefined')
    return
  const created: Face[] = []
  try {
    const timeout = AbortSignal.timeout(4200)
    const response = await fetch('/portraits/heads.bin', {
      signal: signal && AbortSignal.any ? AbortSignal.any([signal, timeout]) : timeout,
    })
    if (!response.ok || !response.body || response.headers.get('content-type')?.includes('html')) return
    const faces = unpack(await inflate(response.body))
    const pages = await Promise.allSettled(
      faces.map(async ({ geometry, image, reference }) => {
        const source = await createImageBitmap(image, {
          premultiplyAlpha: 'none',
          imageOrientation: 'none',
        })
        if (source.width !== 768 || source.height !== 768) {
          source.close()
          throw new RangeError('Ungültiges Porträtformat.')
        }
        const map = new Texture(source)
        map.name = 'Leinpfad · Porträt'
        map.flipY = false
        map.colorSpace = SRGBColorSpace
        map.anisotropy = 4
        map.needsUpdate = true
        releaseAfterUpload(map)
        const face = { geometry, map, reference }
        created.push(face)
        return face
      }),
    )
    signal?.throwIfAborted()
    return pages.map((page) => {
      if (page.status === 'rejected') throw page.reason
      return page.value
    })
  } catch {
    for (const { geometry, map } of created) {
      geometry.dispose()
      map.dispose()
    }
    return
  }
}
