import { t } from '../i18n'
import type { PulseForecast } from '../training/pulseHistory'
import { dateOf } from './format'

/** Where the watts of a pulse goal come from. The rider should be able to judge them. */
export function forecastSource(forecast?: PulseForecast) {
  if (!forecast)
    return t(
      'Vorsichtiger Start. Für eine Prognose fehlen 10 ruhige Minuten nahe dieser Zone',
      'Cautious start. A forecast needs 10 steady minutes near this zone',
    )
  if (forecast.rough)
    return t(
      'Grobe Schätzung, dein Puls lag bisher unter der Zone',
      'Rough estimate, your heart rate stayed below the zone so far',
    )
  const { rides, latest } = forecast
  return (
    (rides === 1
      ? t('Aus einer Fahrt vom ', 'Based on one ride on ')
      : t('Aus ', 'Based on ') + rides + t(' Fahrten, zuletzt ', ' rides, latest on ')) + dateOf(latest)
  )
}
