export type Language = 'de' | 'en'
const key = 'strom-sprache'

function saved(): Language {
  try {
    if (localStorage.getItem(key) === 'en') return 'en'
  } catch {
    // The local demo also works when storage is disabled.
  }
  return 'de'
}

export function languagePicker(refresh: (language: Language) => void) {
  const button = document.querySelector<HTMLButtonElement>('.locale')!
  const text = [...document.querySelectorAll<HTMLElement>('[data-en]')].map((element) => ({
    element,
    de: element.textContent!,
    en: element.dataset.en!,
  }))
  const labels = [...document.querySelectorAll<HTMLElement>('[data-aria-en]')].map((element) => ({
    element,
    de: element.ariaLabel!,
    en: element.dataset.ariaEn!,
  }))
  const meta = document.querySelector<HTMLMetaElement>('meta[name=description]')!
  const title = document.title
  const description = meta.content
  function select(language: Language) {
    const english = language === 'en'
    document.documentElement.lang = language
    document.title = english ? 'Strom – Urban Indoor Cycling in Düsseldorf, Berlin and Paderborn' : title
    meta.content = english
      ? 'Ride seven routes in Düsseldorf, Berlin and Paderborn with Strom. Connect your smart trainer or try a demo ride.'
      : description
    for (const item of text) item.element.textContent = item[language]
    for (const item of labels) item.element.ariaLabel = item[language]
    button.lang = english ? 'de' : 'en'
    button.textContent = english ? 'DE' : 'EN'
    button.ariaLabel = english ? 'Auf Deutsch wechseln' : 'Switch to English'
    refresh(language)
  }
  select(saved())
  button.hidden = false
  button.onclick = () => {
    const language = button.lang === 'en' ? 'en' : 'de'
    select(language)
    try {
      localStorage.setItem(key, language)
    } catch {
      /* Per-page choice only. */
    }
  }
  window.addEventListener('storage', (event) => {
    if (event.key === key || event.key === null) select(saved())
  })
}
