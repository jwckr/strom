import { filmEdition } from './scenes'
import routes from './routes.json'
import type { Language } from './language'

// The optional film pack only supplies its original four route previews.
const filmRoutes = new Set(['city', 'north', 'long', 'havel'])
const routePreviews = {
  city: 'city-day',
  north: 'north-sunset',
  long: 'long-dusk',
  havel: 'havel-day',
  haxterberg: 'haxterberg-day',
  grafenberg: 'grafenberg-day',
  seentour: 'seentour-sunset',
}
const missing = new Set<string>(import.meta.env.STROM_MISSING_SCENES ?? [])
function mediaPath(key: string, suffix: string) {
  if (filmEdition && (key === 'fahrt' || key.startsWith('strecke-'))) return '/panorama/' + key + suffix
  return missing.has(key + suffix) ? '' : '/scenes/' + key + suffix
}
const descriptions = {
  city: {
    de: 'Vom Burgplatz am Rheinturm vorbei und über die Brücken zurück in die Altstadt.',
    en: 'Pass the Rheinturm on your way from Burgplatz, then cross the bridges back to the old town.',
  },
  north: {
    de: 'Hinter der Theodor-Heuss-Brücke öffnet sich der Blick über die Löricker Wiesen.',
    en: 'Cross the Theodor Heuss Bridge for wide views over the riverside meadows in Lörick.',
  },
  long: {
    de: 'Am Stadion vorbei bis zur Uerdinger Brücke. Zurück am anderen Rheinufer.',
    en: 'Ride past the stadium to the Uerdingen Bridge and follow the opposite bank home.',
  },
  havel: {
    de: 'Durch den Grunewald, hinauf zum Turm und über die Havelchaussee ans Wasser.',
    en: 'Climb through Grunewald to the tower, then follow Havelchaussee down to the water.',
  },
  haxterberg: {
    de: 'Vom Paderborner Markt hinauf zum Flugplatz, vorbei an Schloß Hamborn und durchs Almetal zurück.',
    en: 'Climb from Paderborn’s market square to the airfield, pass Schloß Hamborn and return through the Alme valley.',
  },
  grafenberg: {
    de: 'Hinauf zur Galopprennbahn, über die Bergische Landstraße nach Knittkuhl und durch den Aaper Wald bergab.',
    en: 'Climb to the racecourse, follow Bergische Landstraße to Knittkuhl and descend through the Aaper Wald.',
  },
  seentour: {
    de: 'Vom Maspernplatz zum Lippesee und über Schloss Neuhaus am Padersee entlang zurück.',
    en: 'Ride from Maspernplatz to the Lippesee, then return past Schloss Neuhaus and along the Padersee.',
  },
}

const details = [
  {
    id: 'fahrt',
    de: [
      'Auf der Rolle',
      'Verbinde deinen Smarttrainer und einen Pulssensor. Watt und Puls siehst du direkt über der Strecke.',
      'Cockpit während einer Fahrt in Düsseldorf',
    ],
    en: [
      'On the trainer',
      'Connect your smart trainer and a heart rate sensor. See power and heart rate just above the road.',
      'The cockpit during a ride in Düsseldorf',
    ],
  },
  {
    id: 'trikot',
    de: [
      'In der Umkleide',
      'Wähle Fahrerin oder Fahrer. Gib deinem Trikot eigene Farben, einen Namen und eine Nummer.',
      'Limettengrünes Trikot in der Umkleide',
    ],
    en: [
      'In the kit room',
      'Choose a rider. Make the jersey yours with your own colours, name and number.',
      'A lime green jersey in the kit room',
    ],
  },
  {
    id: 'rueckblick',
    de: [
      'Nach der Fahrt',
      'Verfolge deine Fortschritte über Wochen. Öffne eine Fahrt für die 3D-Wiederholung.',
      'Fahrten, Distanzen und Leistung der letzten 28 Tage mit Beispieldaten',
    ],
    en: [
      'After the ride',
      'See your progress over time. Open a ride to watch it again in 3D.',
      'Example rides, distances and power over the last 28 days',
    ],
  },
]

function get<T extends HTMLElement = HTMLElement>(query: string) {
  return document.querySelector<T>(query)!
}

type Preview = {
  movie: HTMLVideoElement
  key: string
  toggle: HTMLButtonElement
  notice: HTMLElement
  ratio: number
  wantsPlay: boolean
  asked: boolean
  failed: boolean
  attempt: number
}

// Hold on to every picture seen so far, so that going back needs no request.
const kept = new Map<string, HTMLImageElement>()
// Never leave the previous photograph under a new title. The image keeps its box
// while it waits, otherwise lazy loading might not start.
function settle(image: HTMLImageElement) {
  // A newer request makes the image incomplete again, so a late event is ignored.
  if (!image.complete) return
  image.hidden = !image.naturalWidth
  image.classList.remove('pending')
  const src = image.getAttribute('src')!
  if (image.hidden || kept.has(src)) return
  const copy = new Image()
  copy.src = src
  kept.set(src, copy)
}
function show(image: HTMLImageElement, src: string) {
  image.hidden = false
  image.classList.add('pending')
  image.src = src
  // Already in memory, no need to wait for the event.
  if (image.naturalWidth) settle(image)
}

function media(english: () => boolean, onPreview: (active: boolean) => void) {
  const dialog = get<HTMLDialogElement>('.theatre')
  const film = get<HTMLVideoElement>('.theatre video')
  const watch = get<HTMLButtonElement>('.watch')
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  const preview = (selector: string, key: string, frame: string): Preview => ({
    movie: get<HTMLVideoElement>('.' + selector),
    toggle: get<HTMLButtonElement>('.' + selector + '-toggle'),
    notice: get(frame + ' .notice'),
    key,
    ratio: 0,
    wantsPlay: !reduce.matches,
    asked: false,
    failed: false,
    attempt: 0,
  })
  const feature = preview('feature', filmEdition ? 'fahrt' : 'auftakt', '.cinema')
  const poster = mediaPath(feature.key, '.webp')
  if (poster) feature.movie.poster = poster
  feature.failed = !mediaPath(feature.key, '.mp4')
  get('.cinema').hidden = !poster && feature.failed
  const route = preview('route-film', '', '.cover')
  const sources = [feature, route]

  function label(item: Preview) {
    const pause = !item.movie.paused
    const name =
      item === route ? (english() ? 'route video' : 'Streckenfilm') : english() ? 'preview' : 'Vorschau'
    item.toggle.ariaLabel = english()
      ? (pause ? 'Pause ' : 'Play ') + name
      : name + (pause ? ' anhalten' : ' abspielen')
    item.toggle
      .querySelector('path')!
      .setAttribute('d', pause ? 'M6 4h4v16H6zM14 4h4v16h-4z' : 'M7 4 20 12 7 20Z')
    // The button already stops a film that is still loading.
    item.toggle.ariaBusy = String(pause && item.movie.readyState < 3)
    item.toggle.hidden = item.failed
    if (item.notice.textContent) tell(item)
  }

  function tell(item: Preview) {
    const text = english() ? 'Film unavailable' : 'Film nicht verfügbar'
    if (item.notice.textContent !== text) item.notice.textContent = text
  }

  function pause(item: Preview) {
    item.attempt++
    item.movie.pause()
  }

  function clear(item: Preview) {
    pause(item)
    const v = item.movie
    v.onerror = null
    if (v.hasAttribute('src')) {
      v.removeAttribute('src')
      v.load()
    }
    v.classList.remove('decoded')
  }

  function play(item: Preview) {
    const v = item.movie
    if (!v.hasAttribute('src')) {
      v.onerror = () => {
        // An automatic preview falls back to its still. Only mention it to
        // someone who asked for the film or is about to lose the button.
        const focused = document.activeElement === item.toggle
        item.failed = true
        clear(item)
        if (item.asked || focused) tell(item)
        if (focused) item.notice.focus()
        update()
      }
      v.src = mediaPath(item.key, '.mp4')
    }
    if (!v.paused) return
    const attempt = ++item.attempt
    void v.play().catch(() => {
      if (attempt !== item.attempt || !v.paused) return
      item.wantsPlay = false
      update()
    })
  }
  // The spread and the next route can share a tall screen. Give a deliberate
  // play action priority, and stop the other decoder before starting this one.
  let chosen: Preview | undefined
  function update() {
    if (chosen && !chosen.ratio) chosen = undefined
    const foremost = chosen ?? (route.ratio > feature.ratio ? route : feature)
    const active =
      !document.hidden &&
      !dialog.open &&
      foremost.ratio &&
      foremost.wantsPlay &&
      !foremost.failed &&
      foremost.key
        ? foremost
        : undefined
    for (const item of sources) if (active !== item) pause(item)
    // Even when a large viewport includes the bottom of the ride, run
    // just the preview the visitor chose. The hero resumes on the way up.
    onPreview(!!active || dialog.open)
    if (active) play(active)
    sources.forEach(label)
  }

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const item = sources.find((s) => s.movie === entry.target)!
        item.ratio =
          entry.isIntersecting && entry.intersectionRatio >= 0.18 ? entry.intersectionRatio : 0
      }
      update()
    },
    { threshold: [0, 0.18, 0.35, 0.55, 0.8, 1] },
  )
  for (const item of sources) {
    item.movie.onplaying = () => {
      if (item.movie.readyState >= 2) item.movie.classList.add('decoded')
      label(item)
    }
    item.movie.onwaiting = () => label(item)
    item.toggle.onclick = () => {
      item.wantsPlay = item.asked = item.movie.paused
      chosen = item
      update()
    }
    observer.observe(item.movie)
  }
  watch.onclick = () => {
    dialog.showModal()
    update()
    film.src = '/panorama/strom.mp4'
    void film.play().catch(() => {
      /* Native controls remain usable if autoplay is blocked. */
    })
  }
  watch.hidden = !filmEdition
  const close = get<HTMLButtonElement>('.theatre .close')
  close.onclick = () => dialog.close()
  film.onerror = () => {
    dialog.close()
    tell(feature)
    ;(feature.failed ? feature.notice : feature.toggle).focus()
    watch.hidden = true
  }
  dialog.addEventListener('close', () => {
    film.pause()
    film.removeAttribute('src')
    film.load()
    update()
  })
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close()
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) film.pause()
    update()
  })
  window.addEventListener('pagehide', () => {
    sources.forEach(pause)
    film.pause()
  })
  window.addEventListener('pageshow', update)
  reduce.addEventListener('change', () => {
    for (const item of sources) {
      item.wantsPlay = !reduce.matches
      label(item)
    }
    update()
  })
  return {
    labels() {
      sources.forEach(label)
    },
    choose(key: string) {
      if (route.key === key) return
      clear(route)
      route.key = key
      route.asked = false
      route.failed = !mediaPath(key, '.mp4')
      route.notice.textContent = ''
      label(route)
      if (route.ratio) chosen = route
      update()
    },
  }
}

export function mountStory(onPreview: (active: boolean) => void) {
  let language: Language = 'de'
  const movies = media(() => language === 'en', onPreview)
  const cover = get<HTMLImageElement>('.cover img')
  const trace = document.querySelector<SVGPathElement>('.trace path')!
  const start = document.querySelector<SVGCircleElement>('.trace circle')!
  const shot = get<HTMLImageElement>('.proof img')
  for (const image of [shot, cover]) {
    image.onerror = image.onload = () => settle(image)
  }
  const courses = get('.courses')
  get('.training').hidden = !filmEdition
  const options = get('.training-options')
  let selected = 0,
    detail = 0
  const format = (km: string) => (language === 'de' ? km.replace('.', ',') : km)
  const rows = routes.map((route, i) => {
    const row = document.createElement('button')
    row.type = 'button'
    row.innerHTML =
      '<span><small></small><strong></strong></span><i></i><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#arrow-up"/></svg>'
    row.querySelector('small')!.textContent = route.city
    row.querySelector('strong')!.textContent = route.name
    row.onclick = () => choose(i)
    courses.append(row)
    return row
  })
  function choose(i: number) {
    selected = i
    rows.forEach((row, index) => {
      row.ariaPressed = String(i === index)
      row.querySelector('i')!.textContent = format(routes[index].km) + ' km'
    })
    const route = routes[i]
    const info = descriptions[route.id as keyof typeof descriptions]
    get('.selected h3').textContent = route.name
    get('.selected p').textContent = info[language]
    get('.selected .km').textContent = format(route.km)
    get('.selected .up').textContent = String(route.rise)
    const separate = filmEdition && filmRoutes.has(route.id)
    const key = separate ? 'strecke-' + route.id : routePreviews[route.id as keyof typeof routePreviews]
    const src = mediaPath(key, separate ? '.webp' : '.jpg')
    const frame = cover.parentElement!
    if (frame.dataset.motif === key) return
    frame.dataset.route = route.id
    frame.dataset.motif = key
    frame.classList.toggle('map-only', !src && !mediaPath(key, '.mp4'))
    if (src) show(cover, src)
    else {
      cover.hidden = true
      cover.removeAttribute('src')
    }
    movies.choose(key)
    trace.setAttribute('d', route.d)
    start.setAttribute('cx', String(route.x))
    start.setAttribute('cy', String(route.y))
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      trace.getAnimations().forEach((a) => a.cancel())
      trace.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], {
        duration: 720,
        easing: 'ease-out',
      })
    }
  }

  const controls = details.map((item, index) => {
    const panel = document.createElement('div')
    const button = document.createElement('button')
    button.type = 'button'
    const body = document.createElement('p')
    body.id = 'text-' + item.id
    button.setAttribute('aria-controls', body.id)
    button.onclick = () => explain(index)
    panel.append(button, body)
    options.append(panel)
    return { button, body }
  })
  function explain(i: number) {
    detail = i
    controls.forEach(({ button, body }, index) => {
      const [heading, text] = details[index][language]
      button.textContent = heading
      button.ariaExpanded = String(i === index)
      body.hidden = index !== i
      body.textContent = text
    })
    const item = details[i]
    const src = '/panorama/studio-' + item.id + (language === 'en' ? '-en' : '') + '.webp'
    shot.alt = item[language][2]
    if (shot.getAttribute('src') !== src) show(shot, src)
  }

  function arrows(container: HTMLElement, row: HTMLButtonElement[]) {
    container.addEventListener('keydown', (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      const at = row.indexOf(event.target as HTMLButtonElement)
      if (at < 0) return
      const jump = ['ArrowDown', 'ArrowRight'].includes(event.key)
        ? 1
        : ['ArrowLeft', 'ArrowUp'].includes(event.key)
          ? -1
          : 0
      if (!jump) return
      event.preventDefault()
      const button = row[(at + jump + row.length) % row.length]
      button.focus()
      button.click()
    })
  }
  arrows(courses, rows)
  arrows(
    options,
    controls.map((c) => c.button),
  )
  return (next: Language) => {
    language = next
    choose(selected)
    if (filmEdition) explain(detail)
    movies.labels()
  }
}
