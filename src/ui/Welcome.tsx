import { scenes } from './routeMedia'
import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react'
import type { Size } from './lanes'
import { cities, filmAt, outline } from './welcomeFilm'

/** Runs a film only while the page wants it, the window is active and motion is allowed. The file isn't
 * requested before all three hold. If playing fails, the still picture stays until the next change of
 * them tries again. With `fade`, a film that leaves for the route page runs on for so many ms. */
function useFilm(src: string, wanted: boolean, fade = 0) {
  const film = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const video = film.current!
    // The page has already changed here. Behind a dialog it is still the old one, and nothing fades.
    const fading = !wanted && fade > 0 && !video.paused && video.closest('[data-page="start"]')
    if (!wanted && !fading) return video.pause()
    const media = matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => {
      if (media.matches || document.hidden || !document.hasFocus()) return video.pause()
      if (!wanted) return
      if (!video.hasAttribute('src')) video.src = src
      // Refused, or interrupted by a pause.
      void video.play().catch(() => {})
    }
    const listening = new AbortController()
    const { signal } = listening
    document.addEventListener('visibilitychange', update, { signal })
    window.addEventListener('blur', update, { signal })
    window.addEventListener('focus', update, { signal })
    media.addEventListener('change', update, { signal })
    update()
    const rest = fading
      ? setTimeout(() => {
          video.pause()
          listening.abort()
        }, fade)
      : undefined
    return () => {
      clearTimeout(rest)
      listening.abort()
    }
  }, [src, wanted, fade])
  // Give the decoder back at once and not with the next garbage collection.
  useEffect(() => {
    const video = film.current!
    return () => {
      video.pause()
      if (!video.hasAttribute('src')) return
      video.removeAttribute('src')
      video.load()
    }
  }, [])
  return film
}

/** Only the chosen route plays, with a second decoder briefly during the swipe.
 * The matching first frame stays in the same crop if playback isn't possible. */
export function RouteFilm({ src, paused }: { src: string; paused: boolean }) {
  return (
    <video
      className="route-film"
      muted
      loop
      playsInline
      disablePictureInPicture
      tabIndex={-1}
      ref={useFilm(src, !paused)}
      onPlaying={(e) => e.currentTarget.setAttribute('data-playing', '')}
      onError={(e) => e.currentTarget.removeAttribute('data-playing')}
    />
  )
}

/** The film of the welcome page. Its last picture fades out before it stops. */
type FilmProps = {
  playing: boolean
  fade: boolean
  tell: (seconds: number) => void
  missing: () => void
}
export function WelcomeFilm({ playing, fade, tell, missing }: FilmProps) {
  // A native video poster has no load/error event. Keep the route underneath
  // visible until either the separate image or the film has a real frame.
  return (
    <div className="welcome-media" aria-hidden="true">
      {scenes.introPoster && (
        <img
          className="welcome-poster"
          alt=""
          src={scenes.introPoster}
          onLoad={(e) => e.currentTarget.setAttribute('data-ready', '')}
        />
      )}
      <video
        ref={useFilm('/scenes/auftakt.mp4', playing, fade ? 900 : 0)}
        className="welcome-film"
        muted
        loop
        playsInline
        disablePictureInPicture
        tabIndex={-1}
        onPlaying={(e) => e.currentTarget.setAttribute('data-ready', '')}
        onError={missing}
        onTimeUpdate={(e) => tell(e.currentTarget.currentTime)}
      />
    </div>
  )
}

/** Map of the city in the film. The real routes draw themselves, dot and name show the place. */
export function WelcomeMap({ seconds, size, resume }: { seconds: number; size: Size; resume: boolean }) {
  const { city, shot } = filmAt(seconds)
  const { u, narrow } = size
  // Protect the mark and the actions, even when a short window has a
  // second way in (continue the unfinished ride). Only shrink the outline.
  const short = size.height <= 445
  const bottom = !narrow
    ? 236 * u
    : short
      ? 258 * u + (resume ? 44 : 0)
      : 298 * u + (resume ? 42 * u + 36 : 0)
  const markBottom = (short ? 122 : narrow ? 158 : 212) * u
  const space = size.height - markBottom - bottom - 12
  const preferred = narrow ? 300 * u : Math.max(300 * u, Math.min(430 * u, size.height - 490 * u))
  const height = Math.min(preferred, Math.max(1, space))
  const labelOnly = height < 85
  // Keep the marker and name at the same percentage throughout the shot.
  // Change only the clipping limits when the map collapses to a caption.
  const top = labelOnly ? Math.max(26, height / 2) : 24 * u + Math.max(14, 24 * u)
  const limit = labelOnly ? top : Math.max(top, height - 32 * u)
  const maps = useMemo(() => cities.map((c) => outline(c, height)), [height])
  const [seen, see] = useState(city)
  useEffect(() => see(city), [city])
  return (
    <div className="welcome-map" style={{ bottom }} aria-hidden="true">
      {cities.map((c, i) => {
        const { width, lines, points } = maps[i]
        const left = labelOnly ? 0 : width + 36 * u
        const at = points[i === city ? shot : i === seen ? c.shots.length - 1 : 0]
        const y = ((100 * at.y) / height).toFixed(6) + '%'
        return (
          <div key={c.name} className="city" data-on={i === city || undefined}>
            <svg
              width={width}
              height={height}
              style={labelOnly ? { visibility: 'hidden', width: 0 } : undefined}
            >
              {lines.map((d) => (
                <path key={d} d={d} pathLength={1} />
              ))}
              <g style={{ transform: `translate(${((100 * at.x) / width).toFixed(6)}%,${y})` }}>
                <circle r={16 * u} />
                <circle r={8 * u} />
              </g>
            </svg>
            <div
              className="place"
              style={
                {
                  left,
                  height,
                  '--place-y': y,
                  transform: `translateY(clamp(${top}px, var(--place-y), ${limit}px))`,
                } as CSSProperties
              }
            >
              <span>{c.name}</span>
              {c.shots.map(({ place }, k) => (
                <b
                  key={place}
                  data-on={(i === city && k === shot) || undefined}
                  style={{ maxWidth: size.width - left - 50 * u }}
                >
                  {place}
                </b>
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}
