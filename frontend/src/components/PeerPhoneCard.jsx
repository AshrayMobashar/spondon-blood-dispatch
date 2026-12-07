/** PeerPhoneCard: replaces the in-app masked call.
 *
 *  Once a donor accepts, the family sees the donor's login number and the donor
 *  sees the family's login number. The number is shown only, with no call
 *  button, and no call API is involved. The numbers come with the tracker payload
 *  (`donor_phone` / `requester_phone` from GET /requests/{id}/trip), which the
 *  server only sends to the two people on this request, and only after a donor
 *  has accepted.
 */
import { Phone, Clock } from 'lucide-react'
import { Badge, Card } from './ui.jsx'

export default function PeerPhoneCard({ role = 'family', context }) {
  const isDonor = role === 'donor'
  const accepted = Boolean(context) && context.request_status !== 'OPEN'
  const phone = isDonor ? context?.requester_phone : context?.donor_phone
  const name = isDonor
    ? context?.requester_name || context?.patient_name
    : context?.donor_name
  const who = isDonor ? 'Patient / family' : 'Your donor'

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
            ? 'The family\u2019s number appears here once you accept this request.'
            : 'Your donor\u2019s number appears here as soon as a donor accepts.'}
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
