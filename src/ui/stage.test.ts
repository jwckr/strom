import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { standardBike } from '../training/profile'
import { pictureId } from './fitting'
import { Stage, type Photo } from './stage'

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  vi.stubGlobal('document', { createElement: drawing, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('cancelAnimationFrame', () => {})
})
afterEach(() => vi.unstubAllGlobals())

function drawing() {
  const pen = { drawImage: vi.fn(), clearRect: vi.fn() }
  return {
    height: 280,
    width: 336,
    dataset: {},
    setAttribute() {},
    remove() {},
    getContext: () => pen,
  } as unknown as HTMLCanvasElement
}
function visit() {
  const link = { direct: false, send: vi.fn(), dispose: vi.fn() }
  const stage = new Stage(drawing(), standardBike, link)
  stage.enter({ append() {} } as unknown as HTMLElement)
  const shirt = (jersey: string): Photo => ({
    kit: 'solid',
    style: { ...standardBike, jersey },
    canvas: drawing(),
  })
  return { stage, link, shirt }
}

it('leaves the right picture on its hanger when a late colour arrives after undo', () => {
  const { stage, shirt } = visit()
  const original = shirt('#123456')
  const changed = shirt('#112233')
  stage.photos([original])
  stage.photo('solid', pictureId(original), drawing())
  expect(stage.pictures([changed])).toEqual([changed])
  stage.photos([changed])
  const undo = shirt('#123456')
  expect(stage.pictures([undo])).toEqual([])
  stage.photo('solid', pictureId(changed), drawing())
  expect(changed.canvas.dataset.ready).toBeUndefined()
  // Returning to the kit must not require another render and print.
  const back = shirt('#123456')
  expect(stage.pictures([back])).toEqual([])
  expect(back.canvas.dataset.ready).toBe('true')
  stage.dispose()
})
it('does not send a new outfit for the same choices, even after reordering or detaching', () => {
  const { stage, link } = visit()
  stage.style({
    ...Object.fromEntries(Object.entries(standardBike).reverse()),
    kit: standardBike.kit,
  } as typeof standardBike)
  expect(link.send).not.toHaveBeenCalled()
  stage.park(standardBike)
  link.send.mockClear()
  stage.style({ ...standardBike, jersey: '#ffbb66' })
  expect(link.send).not.toHaveBeenCalled()
  stage.dispose()
})

it('hides the old picture when the outfit changes behind the route preview', () => {
  const canvas = drawing()
  const link = { direct: false, send: vi.fn(), dispose: vi.fn() }
  const stage = new Stage(canvas, standardBike, link)
  vi.stubGlobal('requestAnimationFrame', () => 1)
  stage.enter({ append() {} } as unknown as HTMLElement)
  stage.look({ visible: true })
  stage.drawn()
  // In the studio the rider changes on stage, without a gap.
  stage.style({ ...standardBike, kit: 'rhein' })
  expect(canvas.dataset.ready).toBe('true')
  stage.look({ visible: false })
  stage.style({ ...standardBike, kit: 'leader' })
  expect(canvas.dataset.ready).toBeUndefined()
  stage.drawn() // A late frame from the last visit must not reveal the old kit.
  expect(canvas.dataset.ready).toBeUndefined()
  stage.look({ visible: true })
  stage.drawn()
  expect(canvas.dataset.ready).toBe('true')
  stage.dispose()
})
