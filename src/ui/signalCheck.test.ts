import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { controlLog } from '../sensors'
import { ControlLog } from './SignalCheck'

afterEach(() => {
  controlLog.clear()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

type Button = ReactElement<{ children: string; onClick: (event: { detail: number }) => void }>
function buttons() {
  let tree!: ReactElement<{ children: ReactNode }>
  renderToStaticMarkup(createElement(() => (tree = ControlLog({ canStart: true })!)))
  const shown = [tree.props.children].flat().filter(Boolean) as Button[]
  return Object.fromEntries(
    shown.map(({ props }) => [props.children, () => props.onClick({ detail: 1 })]),
  )
}

it('keeps logging opt-in and does not offer a fresh log while disconnected', () => {
  const panel = () => renderToStaticMarkup(createElement(ControlLog, {}))
  expect(panel()).toBe('')
  controlLog.start()
  expect(panel()).toContain('Protokoll beenden')
  expect(panel()).not.toContain('Protokoll starten')
  controlLog.stop()
  expect(panel()).toBe('')
})

it('starts, saves and stops the log only by click, and saves a plain text file on this computer', async () => {
  vi.useFakeTimers()
  const link = { download: '', href: '', click: vi.fn() }
  vi.stubGlobal('document', { createElement: () => link })
  const blobs: Blob[] = []
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    blobs.push(blob as Blob)
    return 'blob:log'
  })
  expect(Object.keys(buttons())).toEqual(['Protokoll starten'])
  expect(controlLog.recording).toBe(false)
  buttons()['Protokoll starten']()
  expect(controlLog.recording).toBe(true)
  expect(Object.keys(buttons())).toEqual(['Protokoll speichern', 'Protokoll beenden'])
  buttons()['Protokoll speichern']()
  expect(controlLog.recording).toBe(true)
  expect(link).toMatchObject({ download: 'Strom-Rollenprotokoll.txt', href: 'blob:log' })
  expect(link.click).toHaveBeenCalledTimes(1)
  expect(blobs[0].type).toBe('text/plain;charset=utf-8')
  expect(await blobs[0].text()).toBe(controlLog.text())
  buttons()['Protokoll beenden']()
  expect(controlLog.recording).toBe(false)
  vi.runAllTimers()
})
