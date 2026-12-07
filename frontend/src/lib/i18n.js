/** Tiny translation layer: English and Bangla, no dependency.
 *
 *   const t = useT()
 *   t('login.welcome')                  // "Welcome back" / "আবার স্বাগতম"
 *   t('login.resendIn', { s: 30 })      // numbers become Bangla digits in bn
 *
 * A key missing from the Bangla list falls back to English, then to the key
 * itself, so an untranslated phrase is visible but never blank. Strings stay in
 * src/locales/*.js; nothing here needs editing to add a phrase.
 *
 * Phone numbers and codes are passed as strings, so they keep ASCII digits:
 * people type those on an English keypad.
 */
import { createContext, useCallback, useContext } from 'react'
import en from '../locales/en.js'
import bn from '../locales/bn.js'

const DICTS = { en, bn }
const STORAGE_KEY = 'spondon_lang'

export const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'bn', label: 'বাংলা' },
]

export const LangContext = createContext({ lang: 'en', setLang: () => {} })

/** Saved choice, else the browser's language, else English. */
export function initialLang() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (DICTS[saved]) return saved
  } catch {
    /* storage blocked: fall through */
  }
  const nav = (typeof navigator !== 'undefined' && navigator.language) || ''
  return nav.toLowerCase().startsWith('bn') ? 'bn' : 'en'
}

export function saveLang(lang) {
  try {
    localStorage.setItem(STORAGE_KEY, lang)
  } catch {
    /* not fatal: the choice just won't survive a reload */
  }
}

const formatters = {}
function formatNumber(lang, n) {
  formatters[lang] ??= new Intl.NumberFormat(lang === 'bn' ? 'bn-BD' : 'en-US', {
    useGrouping: false,
  })
  return formatters[lang].format(n)
}

export function translate(lang, key, vars) {
  let s = DICTS[lang]?.[key] ?? en[key] ?? key
  if (vars) {
    s = s.replace(/\{(\w+)\}/g, (match, name) => {
      const v = vars[name]
      if (v === undefined || v === null) return match
      return typeof v === 'number' ? formatNumber(lang, v) : String(v)
    })
  }
  return s
}

export function useLang() {
  return useContext(LangContext)
}

export function useT() {
  const { lang } = useLang()
  return useCallback((key, vars) => translate(lang, key, vars), [lang])
}
