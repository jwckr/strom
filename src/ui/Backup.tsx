import { scenes } from './routeMedia'
import { locale, t } from '../i18n'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { ArchivePreview, DamagedRides } from '../storage/archive'
import { damageLabel, damageText } from '../storage/archive/damage'
import { archiveSummary } from '../storage/archive/summary'
import type { Entry, Journal, Source } from '../storage/journal'
import { circuits } from '../world/course'
import { clockTime, dateOf, travelled } from './format'
import { downloadBlob } from './download'
import type { Panel } from './Hud'
import { CaretLeft } from './icons'
import { MenuBar } from './MenuBar'
import { LaneFact, floor, straight } from './LaneControls'
import { useLanePage, useLaneShape } from './lanePage'
import './data-page.css'
import './lane-page.css'

type RideInfo = ReturnType<typeof archiveSummary>
const countLabel = (n: number) =>
  n === 1 ? t('1 Fahrt', '1 ride') : n.toLocaleString(locale) + t(' Fahrten', ' rides')

/** What the lanes say about an archive, and how much of each lane is lit. */
function overview(rides: readonly RideInfo[], plan?: ArchivePreview) {
  const total = (source: Source) => {
    const own = rides.filter((r) => r.source === source)
    return { count: own.length, metres: own.reduce((sum, r) => sum + r.distanceM, 0) }
  }
  const training = total('trainer'),
    demo = total('demo')
  const dates = rides.map((r) => r.startedAt)
  const first = rides.length ? dateOf(Math.min(...dates)) : '–'
  const last = rides.length ? dateOf(Math.max(...dates)) : '–'
  const range = first === last ? last : first + ' – ' + last
  const of = (n: number, all: number) => (all ? n / all : 0)
  if (plan) {
    const all = plan.newCount + plan.existingCount
    return [
      [t('Neu', 'New'), countLabel(plan.newCount), of(plan.newCount, all)],
      [t('Vorhanden', 'Already here'), countLabel(plan.existingCount), of(plan.existingCount, all)],
      [t('Zeitraum', 'Period'), range, rides.length ? 1 : 0],
    ] as const
  }
  const fact = ({ count, metres }: typeof training) =>
    countLabel(count) + (count ? ' · ' + travelled(metres) : '')
  return [
    [t('Training', 'Training'), fact(training), of(training.count, rides.length)],
    [t('Probefahrt', 'Demo ride'), fact(demo), of(demo.count, rides.length)],
    [t('Zeitraum', 'Period'), range, rides.length ? 1 : 0],
  ] as const
}

interface Props {
  journal: Journal
  entries: Entry[]
  back: () => void
  home: () => void
  open?: (panel: Panel) => void
  imported: (source: Source) => void
}

type Pending = { name: string; plan: ArchivePreview }
type Action = string

export function Backup({ journal, entries, back, home, open, imported }: Props) {
  const { page, canvas, painter, size } = useLanePage()
  const { u, width, height, narrow } = size
  const ground = useMemo(() => floor(size), [size])
  const bands = useMemo(() => straight(ground.tops, ground.thick, width + 80), [ground, width])
  const dark = useMemo(() => ({ from: -9e4, to: -9e4, base: ground.base }), [ground])
  useLaneShape(painter, size, bands, dark)

  const local = useMemo(() => entries.filter((e) => e.status === 'saved').map(archiveSummary), [entries])
  const [preview, review] = useState<Pending>()
  const [damage, report] = useState<DamagedRides>()
  const [busy, working] = useState<Action>()
  const [message, notify] = useState('')
  const [problem, warn] = useState('')
  const [done, finish] = useState(false)
  const task = useRef<AbortController | null>(null)
  const choose = useRef<HTMLInputElement>(null)
  const view = useRef<HTMLHeadingElement>(null)
  const plan = preview?.plan
  useEffect(() => () => task.current?.abort(), [])
  useEffect(() => {
    if (preview || damage || done || problem) view.current?.focus()
  }, [preview, damage, done, problem])

  function clear() {
    review(undefined)
    report(undefined)
    notify('')
    warn('')
    finish(false)
  }
  function returnToDashboard() {
    if (task.current) {
      task.current.abort()
      return
    }
    back()
  }
  async function run(text: Action, work: (signal: AbortSignal) => Promise<void>) {
    if (task.current) return
    const controller = new AbortController()
    task.current = controller
    working(text)
    warn('')
    notify('')
    try {
      await work(controller.signal)
    } catch (error) {
      if (controller.signal.aborted) notify(t('Vorgang abgebrochen.', 'Cancelled.'))
      else
        warn(
          error instanceof Error
            ? error.message
            : t('Die Sicherung ist fehlgeschlagen.', 'The backup failed.'),
        )
    } finally {
      working(undefined)
      task.current = null
    }
  }
  const save = () =>
    run(t('Sicherung wird erstellt', 'Creating backup'), async (signal) => {
      const { DamagedRides, exportArchive } = await import('../storage/archive')
      try {
        const result = await exportArchive(journal, signal)
        signal.throwIfAborted()
        downloadBlob(result.blob, result.filename)
        notify(t('Download gestartet · ', 'Download started · ') + countLabel(result.count))
      } catch (error) {
        if (signal.aborted || !(error instanceof DamagedRides)) throw error
        report(error)
      }
    })
  const rescue = (found: DamagedRides) =>
    run(t('Sicherung wird erstellt', 'Creating backup'), async (signal) => {
      // The consent is valid for one attempt. Any failure leads back to the strict export.
      report(undefined)
      const result = await found.rescue(signal)
      signal.throwIfAborted()
      downloadBlob(result.blob, result.filename)
      notify(damageText(found).done(result.count))
    })
  const inspect = (file: File) =>
    run(t('Datei wird geprüft', 'Checking file'), async (signal) => {
      clear()
      const { previewArchive } = await import('../storage/archive')
      const plan = await previewArchive(journal, file, signal)
      signal.throwIfAborted()
      review({ name: file.name, plan })
    })
  const apply = () =>
    run(t('Fahrten werden übernommen', 'Importing rides'), async (signal) => {
      if (!plan) return
      const result = await plan.apply(signal)
      // Once committed, even a close in the same frame must refresh the dashboard.
      if (result.newCount)
        imported(plan.incoming.some((r) => r.source === 'trainer') ? 'trainer' : 'demo')
      notify(
        result.newCount
          ? countLabel(result.newCount) + t(' übernommen.', ' imported.')
          : t('Alle Fahrten sind bereits vorhanden.', 'All rides are already here.'),
      )
      finish(true)
      review(undefined)
    })
  const pick = () => choose.current?.click()
  const allowExport = local.length > 0
  const facts = useMemo(() => overview(plan?.incoming ?? local, plan), [plan, local])
  const damageCopy = useMemo(() => damage && damageText(damage), [damage])
  const title = plan
    ? t('Vorschau', 'Preview')
    : done
      ? t('Übernommen', 'Imported')
      : (damageCopy?.title ?? t('Sicherung', 'Backup'))
  const main = (text: string, act: () => unknown) => (
    <button type="button" className="lane-button" onClick={() => void act()}>
      {text}
    </button>
  )
  const quiet = (text: string, act: () => void) => (
    <button type="button" disabled={!!busy} onClick={act}>
      {text}
    </button>
  )
  return (
    <dialog
      ref={page}
      className="data-page lane-page backup"
      aria-label={t('Datensicherung', 'Backup')}
      data-narrow={narrow || undefined}
      style={{ '--u': u + 'px' } as CSSProperties}
      onCancel={(event) => {
        event.preventDefault()
        returnToDashboard()
      }}
    >
      <img className="data-ground" src={scenes.picture('north', 'dusk')} alt="" />
      <div className="lane-veil" aria-hidden="true" />
      <canvas ref={canvas} className="data-lanes" aria-hidden="true" />
      <MenuBar
        page="history"
        open={open}
        home={home}
        logoLabel={open ? undefined : t('Strom, zurück zur Fahrt', 'Strom, back to the ride')}
      />
      <button type="button" className="report-up lane-up" onClick={returnToDashboard}>
        <CaretLeft weight="bold" /> {t('Zurück', 'Back')}
      </button>
      <input
        type="file"
        hidden
        ref={choose}
        aria-label={t('Sicherungsdatei', 'Backup file')}
        accept=".gz,.strom.gz,application/gzip"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void inspect(file)
        }}
      />
      <div className="lane-copy" style={{ bottom: height - ground.top + 40 * u }}>
        <h1 ref={view} tabIndex={-1}>
          {title}
        </h1>
        <div className="lane-body backup-copy" aria-busy={!!busy}>
          {preview ? (
            <>
              <p className="lane-note">{preview.name}</p>
              <p>
                {preview.plan.newCount
                  ? t(
                      'Erst mit deiner Bestätigung werden die neuen Fahrten hinzugefügt. Vorhandene Fahrten bleiben unverändert.',
                      'New rides are only added once you confirm. Existing rides stay unchanged.',
                    )
                  : preview.plan.existingCount
                    ? t(
                        'Alle Fahrten aus der Datei sind bereits in diesem Browser gespeichert.',
                        'All rides in the file are already saved in this browser.',
                      )
                    : t(
                        'Die Datei enthält keine abgeschlossenen Fahrten.',
                        'The file contains no finished rides.',
                      )}
              </p>
            </>
          ) : damage && damageCopy ? (
            <>
              <p role="alert" className="lane-note">
                {damageCopy.problem}
              </p>
              <ul className="backup-damaged" aria-label={t('Beschädigte Fahrten', 'Damaged rides')}>
                {damage.damaged.map((ride, i) => (
                  <li key={i}>
                    <strong>{circuits[ride.route].title}</strong> {dateOf(ride.startedAt)},{' '}
                    {clockTime(ride.startedAt)} · {damageLabel[ride.damage]}
                  </li>
                ))}
              </ul>
              <p>{damageCopy.offer}</p>
            </>
          ) : done ? (
            <p className="lane-note">
              {t(
                'Dein Archiv ist aktuell. Trainings und Probefahrten findest du getrennt im Dashboard.',
                'Your archive is up to date. You will find training and demo rides separately in the dashboard.',
              )}
            </p>
          ) : (
            <>
              <p className="lane-note">
                {allowExport
                  ? t(
                      'Sichere alle abgeschlossenen Fahrten mit Messwerten in einer Datei, oder öffne eine frühere Sicherung. Du siehst vor dem Import, welche Fahrten neu sind.',
                      'Back up all finished rides with their readings in one file, or open an earlier backup. You will see which rides are new before importing.',
                    )
                  : t(
                      'Öffne eine Strom-Datei (.strom.gz). Du siehst vor dem Import, welche Fahrten neu sind.',
                      'Open a Strom file (.strom.gz). You will see which rides are new before importing.',
                    )}
              </p>
              <p>
                {allowExport
                  ? t(
                      'Die Datei ist unverschlüsselt und kann persönliche Daten wie Gewicht und Puls enthalten. Bewahre sie geschützt auf.',
                      'The file is not encrypted and may contain personal data such as weight and heart rate. Keep it somewhere safe.',
                    )
                  : t(
                      'Nach deiner ersten gespeicherten Fahrt kannst du hier alle Fahrten in einer Datei sichern.',
                      'After your first saved ride, you can back up all rides in one file here.',
                    )}
              </p>
            </>
          )}
        </div>
        {problem && (
          <p className="error" role="alert">
            {problem}
          </p>
        )}
        <p className="backup-status" role="status">
          {busy ? busy + ' …' : message}
        </p>
        <div className="lane-actions">
          {busy ? (
            main(t('Abbrechen', 'Cancel'), () => task.current?.abort())
          ) : done ? (
            main(t('Zum Dashboard', 'To the dashboard'), back)
          ) : plan ? (
            <>
              {plan.newCount
                ? main(
                    t(countLabel(plan.newCount) + ' übernehmen', 'Import ' + countLabel(plan.newCount)),
                    apply,
                  )
                : main(t('Zur Sicherung', 'To the backup'), clear)}
              {quiet(t('Andere Datei wählen', 'Choose another file'), pick)}
              {plan.newCount > 0 && quiet(t('Vorschau schließen', 'Close preview'), clear)}
            </>
          ) : damage && damageCopy ? (
            damage.readableCount ? (
              <>
                {main(damageCopy.consent, () => rescue(damage))}
                {quiet(t('Nicht sichern', 'Do not back up'), clear)}
              </>
            ) : (
              main(t('Zur Sicherung', 'To the backup'), clear)
            )
          ) : allowExport ? (
            <>
              {main(t('Alle Fahrten sichern', 'Back up all rides'), save)}
              {quiet(t('Sicherung öffnen', 'Open backup'), pick)}
            </>
          ) : (
            main(t('Sicherung öffnen', 'Open backup'), pick)
          )}
        </div>
      </div>
      <div className="lane-rows">
        {facts.map(([label, value, share], lane) => (
          <LaneFact key={lane} lane={lane} floor={ground} size={size} label={label} share={share}>
            {value}
          </LaneFact>
        ))}
      </div>
    </dialog>
  )
}
