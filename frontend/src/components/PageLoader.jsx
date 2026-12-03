import { Loader2 } from 'lucide-react'
import { useT } from '../lib/i18n.js'

/** Shown for the moment a page's code is being downloaded on first visit. */
export default function PageLoader() {
  const t = useT()
  return (
    <div role="status" className="flex min-h-screen items-center justify-center gap-2 bg-ink text-sm text-text-muted">
      <Loader2 className="size-4 animate-spin text-primary" />
      {t('common.loading')}
    </div>
  )
}
