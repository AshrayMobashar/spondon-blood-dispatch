import { Card, CardContent, CardHeader, Skeleton } from './ui.jsx'

/**
 * Loading placeholders.
 *
 * These exist because the two screens they serve both wait on a round trip that
 * is not instant: the login page asks the server whether a stored token is
 * still good, and the emergency page waits on the ripple engine to finish
 * dispatching. A spinner in either place reads as "frozen". A skeleton the
 * shape of the card that is coming reads as "nearly there", and because it
 * reserves the same box, nothing jumps when the real card lands.
 *
 * Every skeleton is `aria-hidden`; the status for a screen reader lives in the
 * `role="status"` line, in words.
 */

/* ── The generic card ────────────────────────────────────────────── */
/** Two header lines over one media block — the shape most cards in the app
 *  share. `lines` and `media` are there so a caller can match a card that is
 *  taller or has no media without writing a second component. */
export function SkeletonCard({ className = '', lines = 2, media = true, label = 'Loading' }) {
  return (
    <Card className={`w-full ${className}`}>
      <CardHeader>
        <Skeleton className="h-4 w-2/3" />
        {Array.from({ length: Math.max(0, lines - 1) }, (_, i) => (
          <Skeleton key={i} className="h-4 w-1/2" />
        ))}
      </CardHeader>
      <CardContent>
        {media && <Skeleton className="aspect-video w-full" />}
      </CardContent>
      <span role="status" aria-live="polite" className="sr-only">
        {label}
      </span>
    </Card>
  )
}

/* ── Login bootstrap ─────────────────────────────────────────────── */
/** Mirrors the sign-in card: crest, heading, one field, one button. Shown only
 *  while a stored session is being revalidated, which is the one moment the
 *  login page is not ready to be typed into. */
export function SkeletonAuthCard({ label = 'Restoring your session' }) {
  return (
    <Card className="w-full p-8">
      {/* crest + headings, centred like the real thing */}
      <div className="flex flex-col items-center gap-3">
        <Skeleton className="size-14 rounded-2xl" />
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-3.5 w-56" />
      </div>

      {/* the mobile-number field */}
      <div className="mt-8 space-y-2">
        <Skeleton className="h-3 w-28" />
        <div className="flex gap-2">
          <Skeleton className="h-11 w-16 rounded-lg" />
          <Skeleton className="h-11 flex-1 rounded-lg" />
        </div>
        <Skeleton className="h-3 w-48" />
      </div>

      <Skeleton className="mt-6 h-11 w-full rounded-full" />

      <div className="mt-8 flex justify-center">
        <Skeleton className="h-3 w-44" />
      </div>

      <span role="status" aria-live="polite" className="sr-only">
        {label}
      </span>
    </Card>
  )
}

/* ── Emergency dispatch ──────────────────────────────────────────── */
/** The wait between "file the request" and the dispatch result.
 *
 *  Unlike the other two this one is narrated: `steps` are the stages the server
 *  is actually working through, and the caller advances `activeStep` as it
 *  goes. A family watching this needs to know the request landed, so silence
 *  for three seconds is not an option.
 */
export function SkeletonDispatchCard({ steps = [], activeStep = 0 }) {
  return (
    <div className="animate-rise">
      {/* A beating ring rather than a spinner: it reads as a pulse, which is
          the right register for a page that is paging blood donors. */}
      <div className="flex flex-col items-center text-center">
        <span className="relative grid size-14 place-items-center rounded-2xl bg-primary/10">
          <span className="absolute inset-0 animate-pulse-ring rounded-2xl border border-primary/50" />
          <span className="size-3 rounded-full bg-primary" />
        </span>
        <h1 className="mt-4 text-xl font-bold">Filing your emergency request</h1>
        <p className="mt-1.5 max-w-sm text-sm text-text-faint">
          No verification code needed — we are opening the request and measuring
          which donors are in range.
        </p>
      </div>

      {steps.length > 0 && (
        <ol className="mt-7 space-y-2.5">
          {steps.map((step, i) => {
            const done = i < activeStep
            const current = i === activeStep
            return (
              <li
                key={step}
                className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-xs transition-colors duration-300 ${
                  current
                    ? 'border-primary/40 bg-primary/[0.07] text-white'
                    : done
                      ? 'border-success/30 bg-success/[0.06] text-success'
                      : 'border-line bg-white/[0.02] text-text-faint'
                }`}
              >
                <span
                  className={`size-1.5 shrink-0 rounded-full ${
                    current ? 'animate-pulse bg-primary' : done ? 'bg-success' : 'bg-text-faint'
                  }`}
                />
                <span className="font-semibold">{step}</span>
                {current && <Skeleton className="ml-auto h-2 w-16" />}
              </li>
            )
          })}
        </ol>
      )}

      {/* The placeholder for the dispatch summary that is about to replace it. */}
      <div className="mt-6 space-y-2.5 rounded-lg border border-line bg-[#0d111a] p-4">
        <SkeletonRow />
        <SkeletonRow />
        <SkeletonRow />
      </div>

      <span role="status" aria-live="polite" className="sr-only">
        {steps[activeStep] ?? 'Filing your emergency request'}
      </span>
    </div>
  )
}

function SkeletonRow() {
  return (
    <div className="flex items-center justify-between gap-4">
      <Skeleton className="h-3 w-24" />
      <Skeleton className="h-3 w-16" />
    </div>
  )
}

export default SkeletonCard
