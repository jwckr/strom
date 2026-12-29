import { baseOnly } from '../pack'

/** Start and length in seconds. Each seam is pre-crossfaded with guard samples
 * on both sides. All sources can share just one decoded mono AudioBuffer. */
export const takes = {
  table: [0.25, 17],
  bank: [17.75, 14],
  chain: [32.25, 10],
  hub: [42.75, 8],
  cafe: [51.25, 10],
  birds: [61.75, 12],
  wetland: [74.25, 16],
} as const

let bank: Promise<AudioBuffer | undefined> | undefined

async function decode() {
  if (baseOnly) return
  const request = await fetch('/atmo/riverside.mp3', { signal: AbortSignal.timeout(1800) })
  if (!request.ok || request.headers.get('content-type')?.includes('html')) return
  const data = await request.arrayBuffer()
  if (data.byteLength > 1_000_000) return
  const decoder = new OfflineAudioContext(1, 1, 24000)
  const audio = await decoder.decodeAudioData(data)
  if (audio.numberOfChannels !== 1 || Math.abs(audio.duration - 90.5) > 0.015) return
  return audio
}

/** Fetch at the first audible ride. Missing optional data leaves the live synthesizer intact. */
export function localSoundscape() {
  return (bank ??= decode().catch(() => undefined))
}
