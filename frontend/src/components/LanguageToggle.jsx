import { Languages } from 'lucide-react'
import { LANGUAGES, useLang } from '../lib/i18n.js'

/** One-tap switch between English and বাংলা. Shows the language you would
 *  switch *to*, written in that language, so it is readable to the person who
 *  needs it. */
export default function LanguageToggle({ className = '' }) {
  const { lang, setLang } = useLang()
  const next = LANGUAGES.find((l) => l.code !== lang) ?? LANGUAGES[0]
  return (
    <button
      type="button"
      onClick={() => setLang(next.code)}
      lang={next.code}
      aria-label={next.code === 'bn' ? 'বাংলায় দেখুন' : 'Switch to English'}
      className={`inline-flex h-9 items-center gap-1.5 rounded-lg border border-line px-2.5 text-xs font-semibold text-text-muted transition-colors hover:text-white ${className}`}
    >
      <Languages className="size-3.5" />
      {next.label}
    </button>
  )
}
