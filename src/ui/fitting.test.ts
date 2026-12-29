import { describe, expect, it } from 'vitest'
import { normalize, standardBike } from '../training/profile'
import { clubDesign, createFittingTour, jerseys, sameOutfit } from './fitting'

describe('Umkleide', () => {
  it('compares the worn kit by the choices themselves, including optional details', () => {
    const saved = { ...standardBike, kit: 'club' as const, raceNumber: '07', callsign: 'STROM' }
    const reset = { ...Object.fromEntries(Object.entries(saved).reverse()) } as typeof saved
    expect(sameOutfit(saved, reset)).toBe(true)
    expect(sameOutfit({ ...saved, clubColor: undefined }, reset)).toBe(true)
    expect(sameOutfit({ ...saved, raceNumber: '7' }, reset)).toBe(false)
    expect(sameOutfit(reset, { ...saved, clubColor: '#fffaaa' })).toBe(false)
    expect(sameOutfit({ ...saved, clubColor: '#fffaaa' }, reset)).toBe(false)
  })

  it('retains the custom garment, bike and all jersey variants after restoring a profile', () => {
    for (const [kit] of jerseys) {
      const look = {
        ...standardBike,
        kit,
        bib: '#2b1624',
        socks: '#f8ffd2',
        gloves: '#a31f4b',
        shoes: '#ffafbc',
        tape: '#194633',
        bottle: '#f3f5fa',
      }
      const restored = normalize(JSON.parse(JSON.stringify({ rider: look })))
      expect(restored.rider).toEqual(look)
    }
  })
  it('stores the club print separately from the solid jersey, including blank labels and leading zeroes', () => {
    const design = { ...standardBike, ...clubDesign(standardBike), kit: 'club' as const }
    expect(design.raceNumber).toBe('759')
    const saved = normalize({
      rider: { ...design, callsign: '   für  die   11!', raceNumber: '00-72!' },
    }).rider
    expect(saved).toEqual({ ...design, callsign: 'FÜR DIE 11', raceNumber: '0072' })
    const switched = normalize({
      rider: { ...saved, kit: 'solid', jersey: '#00ff88', callsign: '', raceNumber: '' },
    }).rider
    expect(clubDesign(switched)).toEqual({ ...clubDesign(design), callsign: '', raceNumber: '' })
    expect(switched.jersey).toBe('#00ff88')
    expect(switched.clubColor).toBe(design.clubColor)
  })
  it('rejects invalid colours, numbers and markup in a restored print', () => {
    const saved = normalize({
      rider: JSON.parse(
        '{"kit":"club","trimColor":"#fff","clubColor":"navy","callsign":{},"raceNumber":-2}',
      ),
    }).rider
    expect(saved).toEqual({ ...standardBike, kit: 'club' })
    expect(normalize({ rider: { ...saved, callsign: '<b>95</b>' } }).rider.callsign).toBe('B95B')
  })
  it('restores legacy looks and rejects unusable colours and unknown cuts', () => {
    expect(
      normalize({ rider: JSON.parse('{"kit":"leader","bike":"#262638","bib":"#12","gloves":true}') })
        .rider,
    ).toEqual({ ...standardBike, kit: 'leader', bike: '#262638' })
    expect(normalize({ rider: JSON.parse('{"kit":"invalid","wheels":"disc"}') }).rider).toEqual(
      standardBike,
    )
  })
  it('runs a preview at the selected point with no time jumps on pause and resume', () => {
    const tour = createFittingTour(742)
    expect(tour.step(1000).distanceM).toEqual(742)
    expect(tour.step(1050).distanceM).toBeCloseTo(742.33)
    tour.playing = false
    expect(tour.step(6000)).toMatchObject({ moving: false, distanceM: 742.33 })
    tour.playing = true
    expect(tour.step(7000).distanceM).toBeCloseTo(742.99)
    expect(createFittingTour(0).step(11000).distanceM).toBe(0)
  })
})
