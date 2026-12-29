import { t } from '../i18n'
import type { ReactNode } from 'react'
import type { Panel } from './Hud'
import { Logo } from './shared'
import { fetchStudio } from './stage'
import './menu-bar.css'

type Page = 'home' | 'routes' | 'history' | 'wardrobe'
const pages: [Page, string][] = [
  ['home', t('Fahren', 'Ride')],
  ['routes', t('Strecke', 'Route')],
  ['history', t('Dashboard', 'Dashboard')],
  ['wardrobe', t('Umkleide', 'Kit room')],
]

/** A failure shows up in the kit room itself. */
const ahead = () => void fetchStudio().catch(() => {})

/** The same header on every menu page. `home` closes the page and returns to the start.
 * During a ride there is no `open`, and so no navigation. */
export function MenuBar({
  page,
  open,
  home,
  logo = home,
  logoLabel = t('Strom, zurück zu Fahren', 'Strom, back to Ride'),
  children,
}: {
  page: Page
  open?: (panel: Panel) => void
  home?: () => void
  logo?: () => void
  logoLabel?: string
  children?: ReactNode
}) {
  return (
    <header className="menu-bar">
      <button type="button" className="to-welcome" aria-label={logoLabel} onClick={logo}>
        <Logo />
      </button>
      {open && (
        <nav aria-label={t('Hauptmenü', 'Main menu')}>
          {pages.map(([id, name]) =>
            id === page ? (
              <span key={id} aria-current="page">
                {name}
              </span>
            ) : (
              <button
                type="button"
                key={id}
                onPointerEnter={id === 'wardrobe' ? ahead : undefined}
                onClick={() => (id === 'home' ? home?.() : open(id))}
              >
                {name}
              </button>
            ),
          )}
        </nav>
      )}
      <div className="menu-tools">{children}</div>
    </header>
  )
}
