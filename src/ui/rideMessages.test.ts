import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { defaults } from '../training/profile'
import { Workout, type Highlight } from '../training/session'
import { RideMessages } from './RideMessages'

afterEach(() => vi.restoreAllMocks())

function rig(source: 'demo' | null = 'demo') {
  let ms = 0
  const ride = new Workout(undefined, defaults, () => ms)
  if (source) ride.start(source)
  const highlight = vi.spyOn(ride, 'currentHighlight', 'get').mockReturnValue(null)
  const html = (message = '') =>
    renderToStaticMarkup(createElement(RideMessages, { ride, message, lookBack: () => {} }))
  const text = (message = '') =>
    html(message)
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  const say = (event: Partial<Highlight>) =>
    highlight.mockReturnValue({ id: 1, title: '', subtitle: '', ...event })
  return { ride, html, text, say, ride1s: () => ((ms += 1000), ride.tick()) }
}

it('says nothing while there is nothing to say, but keeps a place for the trainer’s alert', () => {
  const { html, text } = rig()
  expect(text()).toBe('')
  expect(html()).toContain('class="ride-alerts"')
})

it('keeps auto-pause visible alongside a lasting warning', () => {
  const { ride, text } = rig()
  ride.phase = 'waiting'
  vi.spyOn(ride, 'autoPaused', 'get').mockReturnValue(true)
  expect(text()).toBe('Automatische Pause · Zum Fortsetzen treten')
  ride.warning = 'Speicher voll.'
  expect(text()).toBe('Automatische Pause · Zum Fortsetzen treten Speicher voll.')
})

it('names a pause with its reason and offers the replay once there is something to see', () => {
  const { ride, text, ride1s } = rig()
  ride.pause()
  expect(text()).toBe('Pause')
  ride.resume()
  ride1s()
  ride.pause()
  expect(text()).toBe('Pause Rückblick')
  ride.pauseReason = 'Seit 4,5 Sekunden kommt kein Wattwert von der Rolle.'
  expect(text('Ton aus')).toBe('Pause Seit 4,5 Sekunden kommt kein Wattwert von der Rolle. Rückblick')
})

it('keeps both a lasting warning and the cause of a pause ahead of a short reply', () => {
  const { ride, text, html, say } = rig()
  say({ title: 'Runde 2 geschafft' })
  expect(text('Ton aus')).toBe('Ton aus')
  expect(html('Ton aus')).not.toContain('<svg')
  ride.warning = 'Zwischenspeichern fehlgeschlagen.'
  expect(text('Ton aus')).toBe('Zwischenspeichern fehlgeschlagen.')
  expect(html()).toContain('<svg')
  ride.pause()
  expect(text('Ton aus')).toBe('Pause Zwischenspeichern fehlgeschlagen.')
  // A lasting warning never hides that the trainer is gone.
  ride.pauseReason = 'Die Verbindung zur Rolle ist abgebrochen.'
  expect(text()).toBe(
    'Pause Die Verbindung zur Rolle ist abgebrochen. Zwischenspeichern fehlgeschlagen.',
  )
})

it('celebrates a lap in the big lettering and leaves goals to the controls', () => {
  const { html, text, say } = rig()
  say({ title: 'Runde 2 geschafft', subtitle: 'Rheinrunde' })
  expect(html()).toContain('class="ride-cheer" role="status"')
  expect(text()).toBe('Runde 2 geschafft Rheinrunde')
  say({ title: 'Distanzziel erreicht', goal: true })
  expect(text()).toBe('')
})

it.each([
  [5, undefined, '5 km gefahren Niederkassel Gut eingerollt'],
  [10, undefined, '10 km gefahren Niederkassel Zweistellig'],
  [35, undefined, '35 km gefahren Niederkassel Stark, weiter so'],
  // A goal is the news then. It is said once and in place of the cheer.
  [10, true, '10 km gefahren Niederkassel'],
])('cheers for %i km, goal %s', (km, goal, expected) => {
  const { text, say } = rig()
  say({ km, goal, title: km + ' km gefahren', subtitle: 'Niederkassel' })
  expect(text()).toBe(expected)
})
