// Wird vom Builder direkt in die Seite eingesetzt.
const ruhig = matchMedia('(prefers-reduced-motion: reduce)')
const spieler = new Map()
let verlassen = false

function quelle(video) {
  const { kleinSrc, grossSrc, src } = video.dataset
  if (video.clientWidth <= 760 || matchMedia('(pointer: coarse) and (max-width: 1100px)').matches)
    return kleinSrc
  if (video.clientWidth > 1920 && video.canPlayType('video/mp4; codecs="hvc1"')) return grossSrc
  return src
}

function film(video) {
  const taste = video.nextElementSibling
  let aktiv = false
  let versuch = 0
  let frist
  let position

  function stoppen() {
    versuch++
    clearTimeout(frist)
    if (!video.hasAttribute('src')) return
    video.pause()
    video.removeAttribute('src')
    video.load()
  }

  function anbieten() {
    stoppen()
    taste.hidden = !aktiv
  }

  // Bei einem Ladefehler oder anhaltendem Puffern einmal auf die kleine H.264-Datei wechseln.
  function ausweichen() {
    if (!aktiv || !video.hasAttribute('src')) return
    if (video.getAttribute('src') === video.dataset.kleinSrc) anbieten()
    else starten(video.dataset.kleinSrc)
  }

  // WebKit meldet „playing“ teils lange vor dem ersten Bild. Nur Fortschritt
  // verlängert die Frist. Die kleine Datei darf auch länger puffern.
  function fortschritt() {
    const src = video.getAttribute('src')
    if (!src || src === video.dataset.kleinSrc || video.currentTime === position) return
    position = video.currentTime
    clearTimeout(frist)
    frist = setTimeout(ausweichen, 7000)
  }

  function starten(src) {
    const id = ++versuch
    clearTimeout(frist)
    position = null
    taste.hidden = true
    video.muted = true
    video.src = src
    fortschritt()
    video.play().catch((fehler) => {
      // Nach einem Szenenwechsel kann noch der alte Startversuch fehlschlagen.
      if (id !== versuch) return
      if (fehler.name === 'NotAllowedError') anbieten()
      else ausweichen()
    })
  }

  taste.onclick = () => {
    if (aktiv) starten(video.dataset.kleinSrc)
  }
  video.addEventListener('timeupdate', fortschritt)
  video.addEventListener('error', () => {
    if (video.error) ausweichen()
  })
  video.addEventListener('pause', () => {
    if (aktiv && video.paused && video.hasAttribute('src')) anbieten()
  })

  return (sichtbar) => {
    const an = sichtbar && !verlassen && !document.hidden
    if (an === aktiv) return
    aktiv = an
    if (an && !ruhig.matches) starten(quelle(video))
    else anbieten()
  }
}

for (const video of document.querySelectorAll('video')) spieler.set(video, film(video))

const fahrt = document.getElementById('fahrt')
const buehne = fahrt.querySelector('.stage')
const szenen = [...fahrt.querySelectorAll('.scene')]
// Außerhalb der beschnittenen Szenen bleibt die Taste auch mitten im Übergang ganz.
const tasten = szenen.map((s) => s.querySelector('.play'))
buehne.append(...tasten)
const kanten = [...fahrt.querySelectorAll('.edge path')]
const weitere = [...document.querySelectorAll('.route video,.wide')]
let geplant = false

// Auf hohen Bildschirmen können drei Reihen zugleich zu sehen sein.
// Nur die Reihe nahe der Mitte läuft, die übrigen zeigen ihr Standbild.
function strecken() {
  let abstand = Infinity
  let oben
  let reihe = []
  for (const v of weitere) {
    const { top, bottom, height } = v.getBoundingClientRect()
    if (!v.poster && top < innerHeight + 800 && bottom > -800) v.poster = v.dataset.poster
    const sichtbar = Math.min(innerHeight, bottom) - Math.max(0, top)
    if (sichtbar < Math.min(height, innerHeight) * 0.4) continue
    const d = Math.abs((top + bottom - innerHeight) / 2)
    if (d < abstand) {
      abstand = d
      oben = top
      reihe = [v]
    } else if (top === oben) reihe.push(v)
  }
  return reihe
}

// Nur die beiden Seiten der offenen Diagonale brauchen gleichzeitig einen Decoder.
function schieben() {
  geplant = false
  const rect = fahrt.getBoundingClientRect()
  const h = buehne.clientHeight
  const reihe = rect.bottom < innerHeight + 800 ? strecken() : []
  const imBild = !reihe.length && rect.bottom > h - szenen[0].firstElementChild.clientHeight
  const neigung = (h * 25) / buehne.clientWidth
  const anteil = Math.min(1, Math.max(0, -rect.top / (fahrt.offsetHeight - h)))
  const lage = anteil * (szenen.length - 1 + 0.35)
  const vorn = Math.min(szenen.length - 1, Math.floor(lage + 0.35))
  let offen = null
  szenen.forEach((s, i) => {
    const t = Math.min(1, Math.max(0, (lage - i + 0.7) / 0.7))
    const sichtbar = t > 0 && lage < i + 1
    const wechsel = t > 0 && t < 1
    const x = (108 + neigung) * (1 - t * t * (3 - 2 * t)) - neigung - 8
    if (wechsel) offen = x
    tasten[i].style.visibility = i === vorn ? 'visible' : 'hidden'
    s.style.visibility = sichtbar ? 'visible' : 'hidden'
    s.style.clipPath = wechsel ? `polygon(${x + neigung}% 0,110% 0,110% 100%,${x}% 100%)` : 'none'
    spieler.get(s.firstElementChild)(sichtbar && imBild)
  })
  for (const v of weitere) spieler.get(v)(reihe.includes(v))
  kanten.forEach((k, i) => {
    const l = offen + i * 2
    const d = offen === null ? '' : `M${l + neigung} 0h1.4L${l + 1.4} 100h-1.4Z`
    if (k.getAttribute('d') !== d) k.setAttribute('d', d)
  })
}

function plane() {
  if (geplant) return
  geplant = true
  requestAnimationFrame(schieben)
}
addEventListener('scroll', plane, { passive: true })
addEventListener('resize', plane)
new ResizeObserver(plane).observe(document.body)

function bewegung() {
  for (const zeige of spieler.values()) zeige(false)
  if (verlassen || document.hidden) return
  schieben()
}

ruhig.addEventListener('change', bewegung)
document.addEventListener('visibilitychange', bewegung)
addEventListener('pagehide', () => {
  verlassen = true
  bewegung()
})
addEventListener('pageshow', (e) => {
  if (e.persisted || verlassen) {
    verlassen = false
    bewegung()
  }
})
bewegung()
