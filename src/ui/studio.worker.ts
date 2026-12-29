import type { RiderStyle } from '../rider'
import type { Kit } from './fitting'
import { openContext, studio, type Spot, type Studio } from './Studio'

type Methods = Omit<Studio, 'dispose' | 'next'>
/** One call of a method of the studio. The number counts visits and pauses. */
export type Call = {
  [K in keyof Methods]: [name: K, visit: number, ...args: Parameters<Methods[K]>]
}[keyof Methods]
export type Order = Call | ['open', RiderStyle] | ['shown']
export type Answer =
  | ['open']
  | ['unable']
  | ['built']
  | ['frame', visit: number, image: ImageBitmap]
  | ['photo', kit: Kit, id: string, image: ImageBitmap]
  | ['spot', question: number, spot?: Spot]
  | ['lost']

let stage: Studio | undefined
let visit = 0
/** One frame or step at a time. A busy page or display slows the studio down instead of the other way
 * round. */
let flying = false

const say = (answer: Answer, ...transfer: Transferable[]) => self.postMessage(answer, { transfer })

/** Without WebGL in workers the page draws the studio itself. */
function open(look: RiderStyle) {
  const canvas = new OffscreenCanvas(1, 1)
  if (typeof requestAnimationFrame !== 'function' || !openContext(canvas)) return say(['unable'])
  say(['open'])
  stage = studio(canvas, look, {
    free: () => !flying,
    built() {
      flying = true
      say(['built'])
    },
    frame() {
      const image = canvas.transferToImageBitmap()
      flying = true
      say(['frame', visit, image], image)
    },
    photo(kit, id, picture) {
      const image = (picture as OffscreenCanvas).transferToImageBitmap()
      say(['photo', kit, id, image], image)
    },
    spot: (question, spot) => say(['spot', question, spot]),
    lost: () => say(['lost']),
  })
}

self.onmessage = ({ data }: MessageEvent<Order>) => {
  if (data[0] === 'open') return open(data[1])
  if (data[0] === 'shown') {
    flying = false
    return stage?.next()
  }
  const [name, number, ...args] = data
  visit = number
  ;(stage![name] as (...args: unknown[]) => void)(...args)
}
