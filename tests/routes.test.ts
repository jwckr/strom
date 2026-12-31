import { describe, expect, it } from 'vitest'
import { circuits } from '../src/world/course'
import { atlasView, elevation, routeStops } from '../src/ui/routeModel'

describe.each(Object.values(circuits))('$title', (course) => {
  it('keeps stops in travel order and lands inside the matching segment after wrapping', () => {
    const stops = routeStops(course)
    expect(stops[0].at).toBe(0)
    for (const [i, stop] of stops.entries()) {
      if (i) expect(stop.at).toBeGreaterThan(stops[i - 1].at)
      expect(stop.at).toBeLessThan(course.length)
    }
    for (const split of course.splits) {
      const stop = stops.find((s) => Math.abs(s.at - split.at) < 0.001)!
      expect(course.progress(stop.at).segment).toBe(split.name)
    }
    if (course.id === 'long') {
      expect(stops.map((s) => s.name)).toEqual(
        expect.arrayContaining(['Rheinkilometer 759', 'Blick zur Arena']),
      )
    } else if (course.id === 'seentour') {
      expect(stops.map((s) => s.name)).toEqual(
        expect.arrayContaining([
          'Maspernplatz',
          'Fischteiche',
          'Lippesee',
          'Schloss Neuhaus',
          'Padersee',
        ]),
      )
    } else if (course.id === 'haxterberg') {
      expect(stops.map((s) => s.name)).toEqual(
        expect.arrayContaining(['Maspernplatz', 'Flugplatz Haxterberg', 'Borchen', 'Wewer']),
      )
    } else if (course.id === 'grafenberg') {
      expect(course.region).toBe('duesseldorf')
      expect(course.atlas).toBe('grafenberg')
      expect(stops.map((s) => s.name)).toEqual(
        expect.arrayContaining(['ARAG-Tower', 'Fahneburgstraße', 'Wolfsaap', 'Gerresheim', 'Zoopark']),
      )
    } else if (course.region === 'berlin') {
      expect(stops.map((s) => s.name)).toEqual(
        expect.arrayContaining([
          'S Grunewald',
          'Fähre Lindwerder',
          'Willi',
          'Blick zum Grunewaldturm',
          'Grunewaldturm',
          'Blick zum Funkturm',
          'Messe Süd',
        ]),
      )
      expect(stops.map((s) => s.name)).not.toContain('Büdchen am Rhein')
    } else {
      expect(stops.map((s) => s.name)).toEqual(
        expect.arrayContaining(['Jachthafen', 'Büdchen am Rhein']),
      )
    }
  })

  it('converts from the local height datum to NHN along the loop', () => {
    const water = (at: number) => elevation(course, at) - course.position(at).y
    expect(water(0)).toBeCloseTo(
      course.region === 'paderborn'
        ? 100
        : course.id === 'havel'
          ? 29.38
          : course.id === 'long'
            ? 27.68
            : 27.7,
      1,
    )
    if (course.id === 'long')
      expect(water(course.splits.find((s) => s.name === 'Mündelheimer Felder')!.at)).toBeCloseTo(23.4)
    expect(elevation(course, course.length)).toBeCloseTo(elevation(course, 0))
  })

  it.each([
    [936, 693],
    [832, 552],
    [616, 590],
    [390, 256],
  ])('fits every waypoint and inverts map clicks at %i × %i', (width, height) => {
    for (const north of [true, false]) {
      const view = atlasView(course, width, height, north)
      if (north) expect(view.angle).toBe(0)
      for (const { at } of routeStops(course)) {
        const point = course.position(at)
        const dot = view.screen(point)
        expect(dot.x).toBeGreaterThan(35)
        expect(dot.x).toBeLessThan(width - 35)
        expect(dot.y).toBeGreaterThan(52)
        expect(dot.y).toBeLessThan(height - 20)
        const ground = view.ground(dot)
        expect(ground.x).toBeCloseTo(point.x)
        expect(ground.z).toBeCloseTo(point.z)
      }
    }
  })
})
