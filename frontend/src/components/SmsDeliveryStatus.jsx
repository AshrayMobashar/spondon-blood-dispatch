import { CheckCircle2, Loader2, RotateCw, TriangleAlert } from 'lucide-react'
import { useT } from '../lib/i18n.js'

/** One status line under the code boxes, fed by `useSmsDelivery`
 *  (lib/useSmsDelivery.js). Renders nothing when the SMS is untracked. */
export default function SmsDeliveryStatus({ state, timedOut, onResend, busy }) {
  const t = useT()
  if (!state) return null

  let tone = 'text-text-faint'
  let icon = <Loader2 className="size-3.5 shrink-0 animate-spin" />
  let text = t('sms.sending')

  if (state === 'sent') {
    tone = 'text-success'
    icon = <CheckCircle2 className="size-3.5 shrink-0" />
    text = t('sms.sent')
  } else if (state === 'delivered') {
    tone = 'text-success'
    icon = <CheckCircle2 className="size-3.5 shrink-0" />
    text = t('sms.delivered')
  } else if (state === 'failed') {
    tone = 'text-primary'
    icon = <TriangleAlert className="size-3.5 shrink-0" />
    text = t('sms.failed')
  } else if (timedOut) {
    tone = 'text-warning'
    icon = <TriangleAlert className="size-3.5 shrink-0" />
    text = t('sms.slow')
  }

  return (
    <p role="status" className={`mt-4 flex items-center justify-center gap-2 text-xs ${tone}`}>
      {icon}
      <span>{text}</span>
      {state === 'failed' && onResend && (
        <button
          type="button"
          onClick={() => onResend()}
          disabled={busy}
          className="inline-flex items-center gap-1 font-semibold text-primary hover:underline disabled:opacity-50"
        >
          <RotateCw className="size-3" /> {t('sms.sendAgain')}
        </button>
      )}
    </p>
  )
}
