/** PeerPhoneCard: replaces the in-app masked call.
 *
 *  Once a donor accepts, the family sees the donor's login number and the donor
 *  sees the family's login number. They call each other from their own phones,
 *  so no call API is involved. The numbers come with the tracker payload
 *  (`donor_phone` / `requester_phone` from GET /requests/{id}/trip), which the
 *  server only sends to the two people on this request, and only after a donor
 *  has accepted.
 */
import { useState } from 'react'
import { Phone, Copy, Check, Clock } from 'lucide-react'
import { Badge, Card } from './ui.jsx'

export default function PeerPhoneCard({ role = 'family', context }) {
  const [copied, setCopied] = useState(false)

  const isDonor = role === 'donor'
  const accepted = Boolean(context) && context.request_status !== 'OPEN'
  const phone = isDonor ? context?.requester_phone : context?.donor_phone
  const name = isDonor
    ? context?.requester_name || context?.patient_name
    : context?.donor_name
  const who = isDonor ? 'Patient / family' : 'Your donor'

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(phone)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // Clipboard can be blocked; the number is still on screen to read.
    }
  }

  return (
    <Card className="p-5">
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-[10px] uppercase tracking-wide text-text-faint">
          <Phone className="size-3.5" />
          Contact number
        </p>
        {accepted && phone && <Badge color={isDonor ? 'donor' : 'primary'}>Accepted</Badge>}
      </div>

      {!accepted ? (
        <p className="mt-4 flex items-center gap-2 text-[12px] text-text-muted">
          <Clock className="size-4 shrink-0" />
          {isDonor
            ? 'The family’s number appears here once you accept this request.'
            : 'Your donor’s number appears here as soon as a donor accepts.'}
        </p>
      ) : !phone ? (
        <p className="mt-4 text-[12px] text-text-muted">
          {who} has no phone number on their account.
        </p>
      ) : (
        <>
          <p className="mt-4 text-[11px] text-text-faint">{who}</p>
          {name && <p className="text-sm font-semibold text-white">{name}</p>}
          <p className="mt-1 font-mono text-2xl font-bold tracking-wide text-white">{phone}</p>

          <div className="mt-4 flex gap-2">
            <a
              href={`tel:${phone}`}
              className={`flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-[13px] font-semibold text-white transition-opacity hover:opacity-90 ${
                isDonor ? 'bg-donor' : 'bg-primary'
              }`}
            >
              <Phone className="size-4" />
              Call {phone}
            </a>
            <button
              type="button"
              onClick={copy}
              className="flex items-center gap-1.5 rounded-lg border border-line px-3 py-2.5 text-[12px] text-text-muted hover:text-white"
              aria-label="Copy number"
            >
              {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p className="mt-3 text-[10px] leading-relaxed text-text-faint">
            {isDonor
              ? 'This is the number the family signed in with.'
              : 'This is the number your donor signed in with.'}
          </p>
        </>
      )}
    </Card>
  )
}
