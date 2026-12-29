import { t } from '../i18n'
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import type { Activity } from '../storage/journal'
import type { Workout } from '../training/session'
import { DownloadSimple } from './icons'
import { download } from './download'
import { elapsed, num, pulseTime, travelled } from './format'
import { LaneFact, floor, straight } from './LaneControls'
import { useLanePage, useLaneShape } from './lanePage'
import { targetReader } from './liveTargets'
import { RideBar } from './RideBar'
import './data-page.css'
import './lane-page.css'

/** The ride so far on the three lanes, and the question what happens to it. */
function FinishPage({
  ride,
  title,
  close,
  facts,
  children,
  actions,
}: {
  ride: Workout
  title: string
  close: () => void
  facts: (readonly [string, string])[]
  children: ReactNode
  actions: ReactNode
}) {
  const { page, canvas, painter, size } = useLanePage()
  const { u, width, height, narrow } = size
  const ground = useMemo(() => floor(size), [size])
  const bands = useMemo(() => straight(ground.tops, ground.thick, width + 80), [ground, width])
  const dark = useMemo(() => ({ from: -9e4, to: -9e4, base: ground.base }), [ground])
  useLaneShape(painter, size, bands, dark)
  return (
    <dialog
      ref={page}
      className="data-page lane-page finish"
      aria-label={title}
      data-narrow={narrow || undefined}
      style={{ '--u': u + 'px' } as CSSProperties}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
    >
      <div className="lane-veil" aria-hidden="true" />
      <canvas ref={canvas} className="data-lanes" aria-hidden="true" />
      <RideBar
        ride={ride}
        close={close}
        title={ride.source === 'demo' ? t('Probefahrt', 'Demo ride') : ride.course.title}
      />
      <div className="lane-copy" style={{ bottom: height - ground.top + 40 * u }}>
        <h1>{title}</h1>
        <div className="finish-alerts" />
        {children}
        <div className="lane-actions">{actions}</div>
      </div>
      <div className="lane-rows">
        {facts.map(([label, value], lane) => (
          <LaneFact key={label} lane={lane} floor={ground} size={size} label={label}>
            {value}
          </LaneFact>
        ))}
      </div>
    </dialog>
  )
}

export function Finish({
  ride,
  close,
  saved,
}: {
  ride: Workout
  close: () => void
  saved: (a: Activity) => void
}) {
  const [confirm, ask] = useState(false)
  const [leaving, confirmLeave] = useState(false)
  const [error, warn] = useState('')
  const [saving, setSaving] = useState(false)
  const [readTargets] = useState(targetReader)
  const discard = async () => {
    setSaving(true)
    try {
      await ride.discard()
      close()
    } catch {
      warn(t('Die offene Fahrt konnte nicht gelöscht werden.', 'The open ride could not be deleted.'))
    } finally {
      setSaving(false)
    }
  }
  const finish = async () => {
    setSaving(true)
    try {
      const data = await ride.finish()
      if (data) saved(data)
      else if (ride.session) warn(ride.warning || t('Speichern fehlgeschlagen.', 'Saving failed.'))
      else close()
    } finally {
      setSaving(false)
    }
  }
  const f = ride.frame
  const active = ride.session
  const planned = active?.session.workout !== undefined
  const zone = !planned && ride.pulseTarget ? active?.session.pulseZone : undefined
  // What was reached with a workout stays, also in a section without a target or after the strap is off.
  const targets = active && planned && ride.profile.zoneGuide ? readTargets(active) : undefined
  const reached = targets?.kind === 'sections' ? targets.time : undefined
  const facts = [
    [t('Fahrzeit', 'Ride time'), elapsed(f.seconds)],
    [t('Distanz', 'Distance'), travelled(f.distanceM)],
    [t('Ø Leistung', 'Ø power'), num(f.avgPowerW) + ' W'],
  ] as const
  if (ride.session?.conflict && ride.phase === 'paused') {
    return (
      <FinishPage
        ride={ride}
        title={
          leaving
            ? t('Lokale Kopie schließen?', 'Close local copy?')
            : t('Zwei Versionen', 'Two versions')
        }
        close={close}
        facts={[...facts]}
        actions={
          <>
            {leaving ? (
              <button
                type="button"
                className="lane-button danger"
                onClick={() => {
                  ride.leaveConflict()
                  close()
                }}
              >
                {t('Lokale Kopie verwerfen', 'Discard local copy')}
              </button>
            ) : (
              <button
                type="button"
                className="lane-button"
                onClick={() => download(ride.currentActivity()!, 'csv')}
              >
                {t('CSV laden', 'Download CSV')}
              </button>
            )}
            {leaving || (
              <button type="button" onClick={() => download(ride.currentActivity()!, 'tcx')}>
                {t('TCX laden', 'Download TCX')}
              </button>
            )}
            <button type="button" onClick={leaving ? () => confirmLeave(false) : close}>
              {t('Zurück', 'Back')}
            </button>
            {leaving || (
              <button type="button" className="negative" onClick={() => confirmLeave(true)}>
                {t('Nur diese Kopie schließen', 'Close only this copy')}
              </button>
            )}
          </>
        }
      >
        <p role="alert" className="lane-note">
          {t(
            'Die Fahrt wurde in einem anderen Fenster geändert. Diese Kopie liegt nur hier und geht beim Schließen verloren. Die gespeicherten Fahrten bleiben unverändert.',
            'The ride was changed in another window. This copy exists only here and is lost when you close it. The saved rides stay unchanged.',
          )}
        </p>
      </FinishPage>
    )
  }
  return (
    <FinishPage
      ride={ride}
      title={confirm ? t('Fahrt verwerfen?', 'Discard ride?') : t('Fahrt beenden?', 'Finish ride?')}
      close={() => {
        if (!saving) close()
      }}
      facts={[...facts]}
      actions={
        confirm ? (
          <>
            <button
              type="button"
              className="lane-button danger"
              disabled={saving}
              onClick={() => void discard()}
            >
              {t('Endgültig verwerfen', 'Discard for good')}
            </button>
            <button type="button" disabled={saving} onClick={() => ask(false)}>
              {t('Zurück', 'Back')}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="lane-button"
              disabled={saving}
              onClick={() => void finish()}
            >
              {saving ? t('Speichern…', 'Saving…') : t('Fahrt speichern', 'Save ride')}
            </button>
            <button type="button" disabled={saving} onClick={close}>
              {t('Abbrechen', 'Cancel')}
            </button>
            <button type="button" className="negative" disabled={saving} onClick={() => ask(true)}>
              {t('Verwerfen', 'Discard')}
            </button>
          </>
        )
      }
    >
      <p className="lane-note" data-storage={(!confirm && ride.source !== 'demo') || undefined}>
        {confirm
          ? t(
              'Damit löschst du auch die lokale Zwischenaufzeichnung.',
              'This also deletes the local recording so far.',
            )
          : ride.source === 'demo'
            ? t(
                'Diese Probefahrt wird separat gespeichert. Sie zählt nicht zum Trainingsverlauf.',
                'This demo ride is saved separately. It does not count towards your training history.',
              )
            : t(
                'Die Fahrt wird lokal in diesem Browser gespeichert.',
                'The ride is saved locally in this browser.',
              )}
      </p>
      {!confirm && (
        <p>
          {reached
            ? t('Im Pulsziel ', 'In heart rate goal ') + pulseTime(reached.insideSeconds)
            : zone && zone.measuredSeconds > 0
              ? t('Puls · Zone 2 ', 'Heart rate · zone 2 ') + pulseTime(zone.inZoneSeconds)
              : num(f.ascentM) + t(' Höhenmeter', ' m climbed')}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {error && ride.session && (
        <button
          type="button"
          className="lane-link"
          onClick={() => download(ride.currentActivity()!, 'csv')}
        >
          <DownloadSimple /> {t('CSV als Sicherung laden', 'Download CSV as backup')}
        </button>
      )}
    </FinishPage>
  )
}
