import { expect, it } from 'vitest'
import { oldTown } from '../margareta/streets'
import { Masonry, shop, showcase, Wall } from '../twin/relief'
import { displays, glazedDoor } from './displays'

it('covers the entire shopping street and keeps one finish per corner', () => {
  const layouts = new Set<number>()
  const fronts = new Set<number>()
  let doors = 0,
    panes = 0
  for (const {
    edge: [x, z, a, b],
    decorate,
  } of oldTown.walls) {
    const width = Math.hypot(a - x, b - z)
    const batch = new Masonry(oldTown.reveal)
    decorate(new Wall(batch, x, z, (a - x) / width, (b - z) / width, width, () => [0, 0]))
    const kinds = new Set<number>()
    for (let i = 0; i < batch.surface.length; i += 12) {
      const kind = Math.floor(batch.surface[i + 2])
      expect(kind).not.toBe(shop)
      if (kind === glazedDoor) doors++
      if (kind < showcase || kind === glazedDoor) continue
      expect(kind).toBe(displays.get(x)?.kind)
      kinds.add(kind)
      layouts.add(kind)
      panes++
    }
    if (kinds.size) {
      expect(kinds.size).toBe(1)
      fronts.add(x)
    }
  }
  expect(fronts).toEqual(new Set(displays.keys()))
  expect(fronts.size).toBe(44)
  expect(doors).toBe(9)
  for (const [a, b] of [
    [5473.93, 5477.43],
    [5477.43, 5481.39],
    [6366.76, 6375.57],
    [6384.49, 6385.15],
    [6385.15, 6395.07],
  ])
    expect(displays.get(a)).toBe(displays.get(b))
  for (const [a, b] of [
    [5763.55, 5775.91],
    [5947.67, 5956.77],
    [5956.77, 5965.71],
    [6127.97, 6138.15],
    [6195.25, 6205.21],
    [6331.65, 6339.32],
    [6387.76, 6384.49],
  ])
    expect(displays.get(a)?.kind).not.toBe(displays.get(b)?.kind)
  expect(panes).toBe(91)
  expect(layouts.size).toBe(4)
})

it('preserves the reveal and distant light while encoding the pane aspect in the existing UVs', () => {
  function window(type: number) {
    const batch = new Masonry(oldTown.reveal)
    const wall = new Wall(batch, 5719.87, -892.67, 1, 0, 20, () => [0, 0])
    wall.window(5, 40.71, 9.71, 2.56, 0x3f5154, type)
    return { batch, openings: wall.openings }
  }
  const original = window(shop)
  const { batch, openings } = window(showcase)
  expect(openings).toHaveLength(1)
  expect(openings).toEqual(original.openings)
  expect(batch.positions).toEqual(original.batch.positions)
  expect(batch.indices).toEqual(original.batch.indices)
  for (let i = 0; i < 8; i += 2) {
    expect(batch.uv[i]).toBe(original.batch.uv[i])
    const ratio = batch.uv[i + 1] / 65535
    expect(ratio / (1 - ratio)).toBeCloseTo(9.71 / 2.56, 3)
  }
})
