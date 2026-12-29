import { angle, colors, lean, clamp } from '../src/ui/lanes'
import { placement, formats } from './frame'
import { split } from './scroll'
import type { Light, mount } from './rider'
import { filmEdition, scenes } from './scenes'
import { readLights, readTracks } from './lights'
import { lightFrame, rideClock, roads } from './film'
import { languagePicker, type Language } from './language'
import { mountStory } from './story'

// Preserve the scene under the rider when the viewport changes. A missing
// plate removes a stop for this orientation only, including its scroll space.
const all = scenes.map((_, i) => i)
const panorama = !import.meta.env.STROM_NO_PANORAMA
let order = all
let position = 0
const get = (s: string) => document.querySelector<HTMLElement>(s)!
const stage = get('.stage')
const journey = get('.journey')
const ride = rideClock()
let previewActive = false
let end = 0
let locale: Language = 'de'
const films = roads(wake)
let footage: ReturnType<typeof readTracks> | undefined
let requested = false
let view: { left: number; right: number; light: number; current: number } | undefined
const cyclist = get('.cyclist')
const poster = document.querySelector<HTMLImageElement>('.cyclist img')!
poster.onload = () => cyclist.classList.add('still')
if (panorama) poster.src = '/panorama/rider.webp'
const canvas = document.querySelector('canvas')!
const motion = get('.motion')
const next = get('.next')
const wipe = get('.wipe')
const reduce = matchMedia('(prefers-reduced-motion: reduce)')
let width = 0,
  height = 0,
  step = 0
let layout: ReturnType<typeof placement>
let target: ReturnType<typeof placement>
// Selection survives changes to the list, even if several images fail before
// the next frame. Only the rendered label is cached by slot.
let selected = 0
let labelled = -1
let rider: ReturnType<typeof mount> | undefined
let lights: Light[]
let playing = !reduce.matches
let changed = true
let pending = 0
let warmFrames = 0
let lastFrame = 0
let elapsed = 0

function go(index: number) {
  if (index < 0 || index >= order.length) return
  // A second click or a resize can precede the scroll event. For an instant
  // jump the destination is already known, even if its image is still loading.
  if (reduce.matches) {
    selected = order[index]
    position = index
  }
  window.scrollTo({ top: step * index, behavior: reduce.matches ? 'instant' : 'smooth' })
}
const views = scenes.map((scene, i) => {
  const button = document.createElement('button')
  button.ariaLabel = scene.city + ', ' + scene.place
  button.onclick = () => go(order.indexOf(i))
  get('nav div').append(button)
  const plate = document.createElement('div')
  plate.className = 'plate'
  plate.hidden = i !== 0
  const img = new Image()
  img.alt = ''
  img.onload = refresh
  img.onerror = () => {
    resizeStops(order.filter((id) => id !== i))
    refresh()
  }
  img.fetchPriority = i === 0 ? 'high' : 'low'
  plate.append(img)
  get('.plates').append(plate)
  return { button, plate, img }
})

function selectedSlot() {
  // If the selected photo itself is missing, try the next stop, then the
  // last remaining stop. Keep the selection until a photo actually loads.
  const slot = order.findIndex((id) => id >= selected)
  return slot >= 0 ? slot : Math.max(0, order.length - 1)
}

function resizeStops(nextOrder: number[]) {
  // The article follows the pin. Its height must never influence the wipe.
  const after = scrollY - step * Math.max(0, order.length - 1)
  const wasArticle = step > 0 && after > 1
  const change = order !== nextOrder
  if (change) {
    order = nextOrder
    position = selectedSlot()
    labelled = -1
    views.forEach(({ button, plate }, i) => {
      button.hidden = !order.includes(i)
      if (button.hidden) plate.hidden = true
    })
    journey.style.setProperty('--changes', String(Math.max(0, order.length - 1)))
    next.hidden = get('nav').hidden = order.length < 2
    get('nav span').textContent = String(order.length).padStart(2, '0')
    if (!order.length) {
      stage.classList.add('empty')
      // Rotating can fail after resize() has already queued the next draw.
      cancelAnimationFrame(pending)
      pending = 0
      films.clear()
      view = undefined
    }
  }
  const old = step
  step = height
  end = Math.max(0, order.length - 1) * height + stage.clientHeight
  if (change || old !== step) {
    if (wasArticle)
      window.scrollTo({ top: step * Math.max(0, order.length - 1) + after, behavior: 'instant' })
    else if (old) window.scrollTo({ top: step * position, behavior: 'instant' })
  }
}
function label(index: number) {
  selected = order[index]
  if (labelled === index) return
  labelled = index
  stage.classList.remove('empty')
  const scene = scenes[selected]
  const english = locale === 'en'
  views.forEach(({ button }, i) => (button.ariaCurrent = i === selected ? 'step' : null))
  get('nav b').textContent = String(index + 1).padStart(2, '0')
  get('h2').textContent = scene.city
  get('.place span').textContent = scene.place
  get('.route span').textContent = scene.name
  get('.route span:nth-of-type(2)').textContent = english
    ? scene.distance.replace(',', '.')
    : scene.distance
  get('.route span:last-child').textContent = english
    ? scene.ascent.replace('Aufstieg', 'elevation gain')
    : scene.ascent
  const destination = scenes[order[index + 1]]
  get('.label').textContent = !destination
    ? english
      ? 'Explore Strom'
      : 'Strom entdecken'
    : destination.city === scene.city
      ? destination.place
      : (english ? 'Next stop, ' : 'Weiter nach ') + destination.city
}
next.onclick = () => {
  const dest = selectedSlot() + 1
  if (dest < order.length) return go(dest)
  get('#story-title').focus({ preventScroll: true })
  get('#strom').scrollIntoView({ behavior: reduce.matches ? 'instant' : 'smooth' })
}
document.addEventListener('keydown', (e) => {
  if (
    e.ctrlKey ||
    e.altKey ||
    e.metaKey ||
    e.shiftKey ||
    !inView() ||
    (e.target instanceof Element && e.target.closest('.story'))
  )
    return
  if (order.length > 1 && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
    e.preventDefault()
    go(selectedSlot() + (e.key === 'ArrowRight' ? 1 : -1))
  }
})

function rect(el: HTMLElement, box: ReturnType<typeof placement>['scene']) {
  for (const [name, value] of Object.entries(box)) el.style.setProperty(name, value + 'px')
}
function fit(next: ReturnType<typeof placement>) {
  layout = next
  for (const { img } of views) rect(img, layout.scene)
  rect(cyclist, layout.rider)
  rider?.resize(layout.rider.width, layout.rider.height, devicePixelRatio)
}
function resize() {
  // A scroll can precede both its event and our next animation frame. Read
  // its distance in the old scale while that scroll range still exists.
  if (step && order.length) {
    const y = scrollY
    if (Math.abs(y - position * step) > 0.5) {
      position = clamp(y / step, 0, order.length - 1)
      selected = order[Math.round(position)]
    }
  }
  width = stage.clientWidth
  height = get('.world').clientHeight
  journey.style.setProperty('--step', height + 'px')
  const old = target?.format
  target = placement(width, height)
  resizeStops(old !== target.format ? (panorama ? all : []) : order)
  if (panorama && old !== target.format) {
    films.clear()
    views.forEach(({ img }, i) => {
      img.src = '/panorama/' + scenes[i].id + '-' + target.format + '.webp'
    })
  }
  // An img keeps its previous image until the new one arrives. Reframe the
  // rider with that same lens and keep drawing until both layers can turn.
  fit(view && layout.format !== target.format ? placement(width, height, layout.format) : target)
  const u = Math.min(height, width * 0.63) / 900
  const y = height - 150 * u
  // Leave the entire pause target outside the bend on short, wide displays.
  const button = clamp(width * 0.0335, 44, 62)
  const turn = width - Math.max(285 * u, 128 * u + width * 0.05 + button + 12)
  get('.lanes').innerHTML = colors
    .map((color, i) => {
      const r = (82 + i * 23) * u
      const x = turn + r * Math.cos(angle)
      const end = y + r * Math.sin(angle)
      const d = `M-5 ${y + r} H${turn} A${r} ${r} 0 0 0 ${x} ${end} L${x + (end + 5) * lean} -5`
      return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${15 * u}"/>`
    })
    .join('')
  refresh()
}

function ready(id: number) {
  const { img } = views[id]
  return img.complete && img.naturalWidth > 0
}

function update() {
  if (!order.length) return
  const last = order.length - 1
  position = clamp(scrollY / (step || 1), 0, last)
  const {
    index: slot,
    t,
    top,
    bottom,
    stripe,
    light,
    current: active,
  } = split(position, width, height, formats[target.format].x, reduce.matches)
  const index = order[slot]
  const right = order[Math.min(slot + 1, last)]
  // Until the target is decoded, leave the last complete photograph on screen.
  if (!ready(index) || (t > 0 && !ready(right))) return
  if (layout.format !== target.format) fit(target)
  views.forEach(({ plate }, i) => {
    plate.hidden = !(
      (i === index && t < 1) ||
      (i === right && t > 0) ||
      (i === index && index === right)
    )
    plate.style.clipPath =
      i === right && index !== right ? `polygon(${top}px 0,100% 0,100% 100%,${bottom}px 100%)` : 'none'
  })
  wipe.hidden = t === 0 || t === 1
  wipe.style.setProperty('--stripe', stripe + 'px')
  wipe.style.transform = `translateX(${top - 1.85 * stripe}px) skewX(-${angle}rad)`
  get('.lanes').style.opacity = String(0.88 * Math.max(0, 1 - 1.5 * Math.sin(t * Math.PI)))
  label(active)
  const ids = t === 0 || index === right ? [index] : t === 1 ? [right] : [index, right]
  view = { left: index, right, light, current: order[active] }
  const moving = filmEdition && !!rider && playing && warmFrames >= 3 && inView() && !previewActive
  films.select(ids, layout.format, views, moving)
  if (moving && !requested) {
    requested = true
    void fetch('/panorama/motion-lights.json')
      .then((r) => (r.ok ? r.json() : undefined))
      .then((data) => {
        footage = readTracks(data)
        wake()
      })
      .catch(() => {
        /* Keep the original static lights. */
      })
  }
  if (!rider)
    poster.style.filter = `brightness(${1 - 0.32 * clamp(index + (right - index) * light - 1, 0, 1)})`
}
function inView() {
  return !document.hidden && scrollY < end - 1
}
function illumination(index: number) {
  const clock = films.time(index)
  return (clock !== undefined && footage?.[index]?.[lightFrame(clock)]) || lights[index]
}
function wake() {
  if (order.length && !pending && !document.hidden) pending = requestAnimationFrame(tick)
}
function refresh() {
  changed = true
  wake()
}
function tick(time: number) {
  pending = 0
  if (changed) update()
  changed = false
  if (!inView() || previewActive) {
    lastFrame = 0
    films.pause()
    return
  }
  if (!rider || !view || !order.length) return
  // The road is the clock. A stalled or blocked video also stops the pedals.
  const { left, right, light, current } = view
  const frame = films.ready(current) ?? films.ready(current === left ? right : left)
  if (playing && frame) elapsed = ride(frame, frame.time)
  if (!filmEdition && playing) {
    // The local edition has one still per angle. It does not open a video
    // decoder until the visitor reaches one of the bundled previews.
    if (lastFrame) elapsed += Math.min(0.08, (time - lastFrame) / 1000)
    lastFrame = time
    wake()
  }
  showMotion(playing && !films.failed(current, layout.format))
  rider.light(illumination(left), illumination(right), light)
  rider.draw(elapsed)
  // Compile the rider materials over the matching poster, before the clock
  // starts. Creating the WebGL programs can otherwise skip the first pedal stroke.
  if (playing && warmFrames < 3) {
    warmFrames++
    refresh()
  }
  if (!cyclist.classList.contains('live')) cyclist.classList.add('live')
}
function fallback() {
  films.clear()
  cyclist.classList.remove('live')
  motion.hidden = true
  rider?.dispose()
  rider = undefined
  // Both formats have the rider's shadow baked into the road. If even the
  // still is missing, rotating cannot restore a complete scene.
  function noRider() {
    window.removeEventListener('resize', resize)
    resizeStops([])
  }
  poster.onerror = noRider
  if (poster.complete && !poster.naturalWidth) noRider()
  refresh()
}
canvas.addEventListener('webglcontextlost', fallback)
async function start() {
  try {
    if (!canvas.getContext('webgl2', { alpha: true, antialias: true })) return fallback()
    const [module, lighting] = await Promise.all([
      import('./rider'),
      fetch('/panorama/lights.json').then((r) => r.json()),
    ])
    const validated = readLights(lighting)
    if (!validated) return fallback()
    lights = validated
    rider = module.mount(canvas)
    motion.hidden = false
    rider.light(lights[0], lights[0], 0)
    resize()
  } catch {
    fallback()
  }
}

function playback(play: boolean) {
  lastFrame = 0
  playing = play
  if (!playing) films.pause()
  showMotion(playing && !previewActive)
  refresh()
}
function showMotion(playing: boolean) {
  const title =
    locale === 'de'
      ? playing
        ? 'Animation anhalten'
        : 'Animation abspielen'
      : playing
        ? 'Pause animation'
        : 'Play animation'
  if (motion.ariaLabel === title) return
  motion.ariaLabel = title
  get('.motion path').setAttribute('d', playing ? 'M6 4h4v16H6zM14 4h4v16h-4z' : 'M6 3l14 9-14 9z')
}
motion.onclick = () => {
  const retry = !!view && films.failed(view.current, layout.format)
  if (!playing || retry) films.retry()
  // Tall windows can show the last scene and the article preview together.
  // The play button gives the visible rider the decoder back.
  playback(previewActive || retry || !playing)
  if (previewActive) go(selectedSlot())
}
reduce.addEventListener('change', () => playback(!reduce.matches))
window.addEventListener('scroll', refresh, { passive: true })
window.addEventListener('resize', resize)
function suspend() {
  lastFrame = 0
  cancelAnimationFrame(pending)
  pending = 0
  films.pause()
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) suspend()
  else refresh()
})
window.addEventListener('pagehide', suspend)
window.addEventListener('pageshow', refresh)
const story = mountStory((active) => {
  if (previewActive === active) return
  previewActive = active
  if (active) {
    films.pause()
    showMotion(false)
  }
  refresh()
})
languagePicker((language) => {
  locale = language
  labelled = -1
  playback(playing)
  story(language)
})
resize()
if (panorama) void start()
