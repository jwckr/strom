import type { RiderStyle } from '../rider'
import { jerseyPrint } from '../rider/artwork'

export type PrintJob = { id: number; style: RiderStyle }
export type Printed = { id: number; print: Uint8Array<ArrayBuffer> }

self.onmessage = ({ data }: MessageEvent<PrintJob>) => {
  const print = jerseyPrint(data.style).image.data as Uint8Array<ArrayBuffer>
  self.postMessage({ id: data.id, print } satisfies Printed, { transfer: [print.buffer] })
}
