import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaults, normalize, readProfile, writeProfile, type Profile } from './profile'
import { bandAt, bandClash, personalBands, suggestBands, validPulseBands } from './pulseBands'

const pulseTarget = { min: 120, max: 139 }
const outer = {
  1: { min: 100, max: 115 },
  3: { min: 140, max: 154 },
  5: { min: 170, max: 185 },
}
afterEach(() => vi.unstubAllGlobals())
function storage(saved?: object) {
  const values = new Map(saved ? [['strom.settings.1', JSON.stringify(saved)]] : [])
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  })
  return () => JSON.parse(values.get('strom.settings.1')!)
}

describe('personal zones', () => {
  it('returns only what the rider entered and takes zone 2 from the pulse target alone', () => {
    expect(personalBands({})).toEqual({})
    expect(personalBands({ pulseTarget })).toEqual({ 2: pulseTarget })
    expect(personalBands({ pulseBands: { 4: { min: 160, max: 170 } } })).toEqual({
      4: { min: 160, max: 170 },
    })
    expect(personalBands({ pulseTarget, pulseBands: outer })).toEqual({ ...outer, 2: pulseTarget })
    const smuggled = { ...outer, 2: { min: 1, max: 2 } }
    expect(personalBands({ pulseBands: smuggled })).toEqual(outer)
    expect(normalize({ pulseBands: smuggled }).pulseBands).toEqual(outer)
  })

  it('includes both limits and names no zone in a gap or beyond the last one', () => {
    const bands = personalBands({ pulseTarget, pulseBands: outer })
    const at = [99, 100, 115, 116, 119, 120, 139, 140, 154, 155, 169, 170, 185, 186]
    expect(at.map((bpm) => bandAt(bands, bpm))).toEqual([
      undefined,
      1,
      1,
      undefined,
      undefined,
      2,
      2,
      3,
      3,
      undefined,
      undefined,
      5,
      5,
      undefined,
    ])
  })

  it('finds overlaps, a shared limit and a wrong order, also across a gap', () => {
    expect(bandClash({ ...outer, 2: pulseTarget })).toBeUndefined()
    expect(bandClash({ 2: pulseTarget, 3: { min: 139, max: 150 } })).toEqual([2, 3])
    expect(bandClash({ 1: { min: 150, max: 160 }, 5: { min: 100, max: 120 } })).toEqual([1, 5])
  })

  it('drops damaged zones, and both of two that contradict each other', () => {
    for (const damaged of [null, 7, 'x', [], {}, { 3: null }, { 3: { min: 150, max: 140 } }])
      expect(validPulseBands(damaged)).toBeUndefined()
    for (const range of [
      { min: 0, max: 100 },
      { min: 140, max: 256 },
      { min: 140.5, max: 150 },
      { min: '140', max: '150' },
      { min: 140, max: 140 },
      { min: 140 },
    ])
      expect(validPulseBands({ 1: outer[1], 3: range })).toEqual({ 1: outer[1] })
    expect(
      validPulseBands({ 1: outer[1], 3: { min: 140, max: 160 }, 4: { min: 160, max: 170 } }),
    ).toEqual({ 1: outer[1] })
  })

  it('never lets another zone shift or replace zone 2, and hides that zone instead', () => {
    const pulseBands = { 1: { min: 100, max: 120 }, 4: { min: 160, max: 170 } }
    expect(personalBands({ pulseTarget, pulseBands })).toEqual({ 2: pulseTarget, 4: pulseBands[4] })
    // It stays saved, since the zone 2 can come from another window.
    expect(normalize({ pulseTarget, pulseBands }).pulseBands).toEqual(pulseBands)
  })
})

describe('saving', () => {
  it('leaves an existing profile without further zones as it was', () => {
    const saved = storage({ pulseTarget, zoneGuide: false })
    const profile = readProfile()
    expect(profile).toMatchObject({ pulseTarget, zoneGuide: false })
    expect(profile.pulseBands).toBeUndefined()
    writeProfile({ ...profile, sound: false }, profile)
    expect(saved()).toMatchObject({ pulseTarget, zoneGuide: false, sound: false })
    expect(saved()).not.toHaveProperty('pulseBands')
  })

  it('survives a restart, checks damaged storage and can be removed again', () => {
    const saved = storage()
    writeProfile(normalize({ ...defaults, pulseTarget, pulseBands: outer }), defaults)
    expect(readProfile()).toMatchObject({ pulseTarget, pulseBands: outer })
    const before = readProfile()
    writeProfile(normalize({ ...before, pulseBands: undefined }), before)
    expect(saved()).not.toHaveProperty('pulseBands')
    storage({ pulseTarget, pulseBands: { 3: { min: 200, max: 100 }, 9: pulseTarget } })
    expect(readProfile().pulseBands).toBeUndefined()
    expect(readProfile().pulseTarget).toEqual(pulseTarget)
  })

  it('keeps the zones and the zone 2 that two windows save after each other', () => {
    storage({ pulseTarget })
    const [first, second]: Profile[] = [readProfile(), readProfile()]
    writeProfile(normalize({ ...first, pulseBands: outer }), first)
    writeProfile(normalize({ ...second, pulseTarget: { min: 125, max: 145 } }), second)
    const both = readProfile()
    expect(both).toMatchObject({ pulseTarget: { min: 125, max: 145 }, pulseBands: outer })
    expect(personalBands(both)).toEqual({ 1: outer[1], 2: { min: 125, max: 145 }, 5: outer[5] })
  })
})

describe('suggestion', () => {
  it('needs the own zone 2 and only repeats its width', () => {
    expect(suggestBands({})).toEqual({})
    expect(suggestBands(outer)).toEqual({})
    expect(suggestBands({ 2: pulseTarget })).toEqual({
      1: { min: 100, max: 119 },
      3: { min: 140, max: 159 },
      4: { min: 160, max: 179 },
      5: { min: 180, max: 199 },
    })
  })

  it('fills only empty zones, fits between the entered ones and is always valid', () => {
    const own = { 2: pulseTarget, 4: { min: 150, max: 165 } }
    expect(suggestBands(own)).toEqual({
      1: { min: 100, max: 119 },
      3: { min: 140, max: 149 },
      5: { min: 166, max: 185 },
    })
    expect(suggestBands({ 2: pulseTarget, 5: { min: 141, max: 160 } })).toEqual({
      1: { min: 100, max: 119 },
    })
    for (const zone2 of [
      { min: 1, max: 2 },
      { min: 10, max: 60 },
      { min: 100, max: 180 },
      { min: 250, max: 255 },
    ]) {
      const bands = { ...suggestBands({ 2: zone2 }), 2: zone2 }
      expect(bandClash(bands)).toBeUndefined()
      expect(personalBands({ pulseTarget: zone2, pulseBands: bands })).toEqual(bands)
    }
  })
})
