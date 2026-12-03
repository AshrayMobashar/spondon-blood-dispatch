import { useEffect, useMemo, useState } from 'react'
import { LangContext, initialLang, saveLang } from '../lib/i18n.js'

/** Holds the current language for the whole app. Also sets <html lang>, so
 *  screen readers pronounce Bangla as Bangla and the browser picks Bangla
 *  font fallbacks. */
export default function LanguageProvider({ children }) {
  const [lang, setLang] = useState(initialLang)

  useEffect(() => {
    document.documentElement.lang = lang
    saveLang(lang)
  }, [lang])

  const value = useMemo(() => ({ lang, setLang }), [lang])
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>
}
