import { t } from '../../i18n'
import { check } from './format'

const maxFile = 128 * 1024 * 1024
const maxText = 512 * 1024 * 1024
/** Fits the metadata of one ride with every limit exhausted: pauses, bottle cues and workout. */
const maxLine = 1024 * 1024
const fileLimit = t(
  'Das komprimierte Archiv ist größer als 128 MiB.',
  'The compressed archive is larger than 128 MiB.',
)
const textLimit = t(
  'Das entpackte Archiv ist größer als 512 MiB.',
  'The unpacked archive is larger than 512 MiB.',
)
const lineLimit = t('Eine Zeile im Archiv ist zu lang.', 'A line in the archive is too long.')

type Bytes = Uint8Array<ArrayBuffer>

async function* transform(
  input: AsyncGenerator<Bytes>,
  codec: CompressionStream | DecompressionStream,
  signal?: AbortSignal,
) {
  const stream = new ReadableStream<Bytes>({
    async pull(controller) {
      const next = await input.next()
      if (next.done) controller.close()
      else controller.enqueue(next.value)
    },
    async cancel() {
      await input.return(undefined)
    },
  })
  const reader = stream.pipeThrough(codec, { signal }).getReader()
  try {
    while (true) {
      signal?.throwIfAborted()
      const { value, done } = await reader.read()
      if (done) return
      yield value
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

async function* encode(data: AsyncGenerator<unknown>) {
  const encoder = new TextEncoder()
  let size = 0
  for await (const record of data) {
    const line = encoder.encode(JSON.stringify(record) + '\n')
    size += line.length
    check(line.length <= maxLine, lineLimit)
    check(size <= maxText, textLimit)
    yield line
  }
}

export async function compress(data: AsyncGenerator<unknown>, signal?: AbortSignal) {
  check(
    typeof CompressionStream === 'function',
    t('Dieser Browser kann keine gzip-Archive erstellen.', 'This browser cannot create gzip archives.'),
  )
  const chunks: Bytes[] = []
  let size = 0
  for await (const chunk of transform(encode(data), new CompressionStream('gzip'), signal)) {
    size += chunk.length
    check(size <= maxFile, fileLimit)
    chunks.push(chunk)
  }
  return new Blob(chunks, { type: 'application/gzip' })
}

// Limit the input to each inflate call, even if a Blob stream would supply the
// entire compressed file at once. Check inflated bytes before decoding any text.
async function* slices(blob: Blob) {
  const step = 16 * 1024
  for (let i = 0; i < blob.size; i += step) {
    yield new Uint8Array(await blob.slice(i, i + step).arrayBuffer())
  }
}

export async function* records(blob: Blob, signal?: AbortSignal): AsyncGenerator<unknown> {
  check(
    typeof DecompressionStream === 'function',
    t('Dieser Browser kann keine gzip-Archive öffnen.', 'This browser cannot open gzip archives.'),
  )
  check(blob.size > 0, t('Die Archivdatei ist leer.', 'The archive file is empty.'))
  check(blob.size <= maxFile, fileLimit)
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  const line = new Uint8Array(maxLine)
  let length = 0
  let size = 0
  for await (const chunk of transform(slices(blob), new DecompressionStream('gzip'), signal)) {
    size += chunk.length
    check(size <= maxText, textLimit)
    let offset = 0
    while (offset < chunk.length) {
      const lf = chunk.indexOf(10, offset)
      const end = lf === -1 ? chunk.length : lf
      check(length + end - offset < maxLine, lineLimit)
      line.set(chunk.subarray(offset, end), length)
      length += end - offset
      if (lf !== -1) {
        yield JSON.parse(decoder.decode(line.subarray(0, length)))
        length = 0
      }
      offset = end + 1
    }
  }
  check(
    !length,
    t('Die letzte Zeile im Archiv ist unvollständig.', 'The last line in the archive is incomplete.'),
  )
}
