import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  ArrowLeft, ArrowRight, CheckCircle2, KeyRound, Loader2, Lock, Phone,
  Radio, ShieldCheck, Siren, TriangleAlert, UserPlus,
} from 'lucide-react'
import Shell from '../../components/Shell.jsx'
import { Badge, Button, Card, Field, Input, OtpInput } from '../../components/ui.jsx'
import { SkeletonAuthCard } from '../../components/SkeletonCard.jsx'
import SmsDeliveryStatus from '../../components/SmsDeliveryStatus.jsx'
import { useSmsDelivery } from '../../lib/useSmsDelivery.js'
import { authApi, getUserToken, requestApi, setUserSession } from '../../lib/api.js'
import logo from '../../assets/icons/logo.svg'
import { useT } from '../../lib/i18n.js'

const RESEND_COOLDOWN_SECONDS = 30

/** `+880 1712···678` — enough for someone to recognise their own number and
 *  spot a typo, without printing it in full on a screen in a waiting room. */
function maskPhone(phone) {
  if (phone.length < 11) return `+880 ${phone}`
  return `+880 ${phone.slice(0, 5)}···${phone.slice(-3)}`
}

function mmss(seconds) {
  const m = Math.floor(seconds / 60)
  return `${m}:${String(seconds % 60).padStart(2, '0')}`
}

/**
 * Sign-in.
 *
 * Three phases, and the first is the reason this page has a loading screen at
 * all: a returning user usually still holds a valid token, so before drawing a
 * form nobody needs we ask the server whether that token is still good. That
 * round trip is short but not free, and a flash of an empty form would be worse
 * than a placeholder — hence SkeletonAuthCard, shaped like the card about to
 * replace it.
 *
 *   bootstrap - revalidating a stored session (skeleton)
 *   phone     - enter the number, request a code
 *   otp       - enter the code; the server, never the client, checks it
 *
 * The one path that bypasses all of this is an emergency: a family filing a
 * blood request goes to /register/patient, which asks for no code at all.
 */
export default function Login() {
  const [phase, setPhase] = useState(() => (getUserToken() ? 'bootstrap' : 'phone'))
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [devCode, setDevCode] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [unregistered, setUnregistered] = useState(false)
  const [expiresIn, setExpiresIn] = useState(0)
  const [cooldown, setCooldown] = useState(0)
  const [pulse, setPulse] = useState(null)
  const [deliveryRef, setDeliveryRef] = useState(null)
  // A failed send frees the resend at once: there is nothing to wait for.
  const sms = useSmsDelivery(deliveryRef, { onFailed: () => setCooldown(0) })
  const navigate = useNavigate()

  const clean = phone.replace(/\D/g, '')
  const valid = /^01\d{9}$/.test(clean)

  /* ── Phase 1: is the stored session still good? ─────────────────── */
  useEffect(() => {
    if (!getUserToken()) return
    let alive = true
    authApi
      .me()
      .then((res) => {
        if (alive) navigate(res.account.home, { replace: true })
      })
      .catch(() => {
        // A 401 has already cleared the session inside the API client. Anything
        // else (the backend being down) leaves the token alone — a network
        // hiccup is not a reason to sign someone out.
        if (alive) setPhase('phone')
      })
    return () => {
      alive = false
    }
  }, [navigate])

  /* ── Live dispatch pulse for the side panel ─────────────────────── */
  // Public, unauthenticated and entirely decorative: if the backend is not up
  // the panel renders without it, rather than reporting an error on a page
  // whose only job is to let someone sign in.
  useEffect(() => {
    let alive = true
    requestApi
      .list()
      .then((rows) => {
        if (!alive || !Array.isArray(rows)) return
        setPulse({
          open: rows.filter((r) => r.status === 'OPEN').length,
          matched: rows.filter((r) => r.secured_donor_id).length,
          hospitals: new Set(rows.map((r) => r.hospital).filter(Boolean)).size,
        })
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  /* ── Countdowns: code validity, and the resend gate ─────────────── */
  // One interval drives both. Keyed on `ticking` rather than on the values
  // themselves, or the timer would be torn down and rebuilt on every tick and
  // each second would start its own fresh 1000ms.
  const ticking = expiresIn > 0 || cooldown > 0
  useEffect(() => {
    if (!ticking) return
    const id = setInterval(() => {
      setExpiresIn((s) => Math.max(0, s - 1))
      setCooldown((s) => Math.max(0, s - 1))
    }, 1000)
    return () => clearInterval(id)
  }, [ticking])

  const sendOtp = useCallback(
    async (e) => {
      e?.preventDefault()
      if (!valid || busy || cooldown > 0) return
      setBusy(true)
      setError(null)
      setUnregistered(false)
      try {
        const res = await authApi.requestOtp(clean, 'LOGIN')
        // Only present without an SMS gateway; the API says so explicitly.
        setDevCode(res.dev_code ?? null)
        setDeliveryRef(res.delivery_ref ?? null)
        setExpiresIn(res.expires_in_seconds ?? 0)
        // The server owns the resend gate; the constant is only a fallback.
        setCooldown(res.resend_after_seconds ?? RESEND_COOLDOWN_SECONDS)
        setCode('')
        setPhase('otp')
      } catch (err) {
        setError(err.message)
        // Rate-limited: run the visible countdown off the server's wait so the
        // button does not invite a click that will just be refused again.
        const wait = err.status === 429 ? err.data?.detail?.retry_after_seconds : null
        if (wait) setCooldown(wait)
      } finally {
        setBusy(false)
      }
    },
    [busy, clean, cooldown, valid],
  )

  /** The entered code is checked by the server — never on the client. */
  async function verify(entered) {
    const value = entered ?? code
    if (value.length !== 6 || busy) return
    setBusy(true)
    setError(null)
    try {
      const res = await authApi.verifyOtp(clean, value)
      if (!res.registered) {
        setUnregistered(true)
        return
      }
      setUserSession(res.access_token, res.account)
      // Each role goes to its own dashboard; the server decides which.
      navigate(res.account.home)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Shell center max="max-w-[1080px]">
      <div className="grid w-full items-center gap-12 lg:grid-cols-[1fr_minmax(368px,400px)]">
        <BrandPanel pulse={pulse} />

        <div className="w-full">
          {phase === 'bootstrap' ? (
            <SkeletonAuthCard />
          ) : (
            <Card className="w-full animate-rise p-8">
              {phase === 'phone' ? (
                <PhoneStep
                  phone={phone}
                  setPhone={setPhone}
                  valid={valid}
                  busy={busy}
                  error={error}
                  onSubmit={sendOtp}
                />
              ) : (
                <OtpStep
                  phone={clean}
                  code={code}
                  setCode={setCode}
                  devCode={devCode}
                  busy={busy}
                  error={error}
                  unregistered={unregistered}
                  expiresIn={expiresIn}
                  cooldown={cooldown}
                  sms={sms}
                  onVerify={verify}
                  onResend={sendOtp}
                  onBack={() => {
                    setPhase('phone')
                    setError(null)
                    setUnregistered(false)
                    setCode('')
                    setDevCode(null)
                    setDeliveryRef(null)
                  }}
                />
              )}
            </Card>
          )}

          <EmergencyBypass />
        </div>
      </div>
    </Shell>
  )
}

/* ── Left: what signing in actually gets you ─────────────────────── */
const assurances = [
  { icon: Lock, key: 'login.a1' },
  { icon: ShieldCheck, key: 'login.a2' },
  { icon: Siren, key: 'login.a3' },
]

function BrandPanel({ pulse }) {
  const t = useT()
  return (
    <div className="hidden lg:block">
      <div className="flex items-center gap-3">
        <span className="grid size-11 place-items-center rounded-xl bg-primary shadow-[0_8px_30px_-8px] shadow-primary/60">
          <img src={logo} alt="" className="size-6" />
        </span>
        <div>
          <p className="text-2xl font-bold leading-none tracking-tight">Spondon</p>
          <p className="mt-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-text-faint">
            {t('login.tagline')}
          </p>
        </div>
      </div>

      <h2 className="mt-9 max-w-md text-[34px] font-bold leading-[1.12] tracking-tight">
        {t('login.heroA')}{' '}
        <span className="bg-gradient-to-r from-primary to-rose-400 bg-clip-text text-transparent">
          {t('login.heroB')}
        </span>
      </h2>
      <p className="mt-4 max-w-md text-sm leading-relaxed text-text-muted">
        {t('login.intro')}
      </p>

      <ul className="mt-9 space-y-5">
        {assurances.map(({ icon: Icon, key }) => (
          <li key={key} className="flex gap-3.5">
            <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg border border-line bg-white/[0.03]">
              <Icon className="size-4 text-primary" />
            </span>
            <div>
              <p className="text-[13px] font-semibold text-white">{t(`${key}.title`)}</p>
              <p className="mt-0.5 max-w-sm text-xs leading-relaxed text-text-faint">{t(`${key}.body`)}</p>
            </div>
          </li>
        ))}
      </ul>

      {pulse && (
        <div className="mt-9 flex items-center gap-6 rounded-xl border border-line bg-white/[0.02] px-5 py-4">
          <span className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-success">
            <Radio className="size-3.5" />
            {t('common.live')}
          </span>
          <Metric value={pulse.open} label={t('login.metric.open')} />
          <Metric value={pulse.matched} label={t('login.metric.matched')} />
          <Metric value={pulse.hospitals} label={t('login.metric.hospitals')} />
        </div>
      )}
    </div>
  )
}

function Metric({ value, label }) {
  return (
    <div>
      <p className="text-lg font-bold leading-none text-white">{value}</p>
      <p className="mt-1 text-[10px] uppercase tracking-wide text-text-faint">{label}</p>
    </div>
  )
}

/* ── Right, step 1: the number ───────────────────────────────────── */
function PhoneStep({ phone, setPhone, valid, busy, error, onSubmit }) {
  const t = useT()
  return (
    <>
      <div className="flex flex-col items-center text-center">
        <span className="grid size-14 place-items-center rounded-2xl bg-primary/10 ring-1 ring-primary/20">
          <Phone className="size-6 text-primary" />
        </span>
        <h1 className="mt-4 text-2xl font-bold tracking-tight">{t('login.welcome')}</h1>
        <p className="mt-1.5 text-sm text-text-faint">
          {t('login.subtitle')}
        </p>
      </div>

      <form className="mt-8 space-y-4" onSubmit={onSubmit}>
        <Field label={t('login.mobile')} hint={t('login.mobileHint')}>
          <div className="flex items-center gap-2">
            <span className="shrink-0 rounded-lg border border-line bg-[#0d111a] px-3 py-2.5 text-sm text-text-muted">
              +880
            </span>
            <Input
              value={phone}
              // Digits only, capped at 11: a pasted "+880 1712-345678" becomes
              // the 01712345678 the API expects instead of a 422.
              onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 11))}
              placeholder="01XXXXXXXXX"
              inputMode="numeric"
              autoComplete="tel-national"
              autoFocus
            />
          </div>
        </Field>

        {error && <ErrorNote>{error}</ErrorNote>}

        <Button type="submit" disabled={!valid || busy} className="w-full">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <KeyRound className="size-4" />}
          {t('login.send')}
        </Button>
      </form>

      <p className="mt-7 text-center text-xs text-text-faint">
        {t('login.newHere')}{' '}
        <Link to="/register" className="font-semibold text-primary hover:underline">
          {t('login.create')}
        </Link>
      </p>
    </>
  )
}

/* ── Right, step 2: the code ─────────────────────────────────────── */
function OtpStep({
  phone, code, setCode, devCode, busy, error, unregistered,
  expiresIn, cooldown, sms, onVerify, onResend, onBack,
}) {
  const expired = expiresIn === 0
  const t = useT()
  // Focus the first box the moment this step mounts, so the code can be typed
  // straight off the lock screen without reaching for the mouse.
  const boxRef = useRef(null)
  useEffect(() => {
    boxRef.current?.querySelector('input')?.focus()
  }, [])

  if (unregistered) {
    return (
      <div className="flex flex-col items-center text-center">
        <span className="grid size-14 place-items-center rounded-2xl bg-warning/10 ring-1 ring-warning/20">
          <UserPlus className="size-6 text-warning" />
        </span>
        <h1 className="mt-4 text-xl font-bold">{t('login.noAccount.title')}</h1>
        <p className="mt-2 max-w-xs text-sm text-text-faint">
          {t('login.noAccount.body', { phone: maskPhone(phone) })}
        </p>
        <div className="mt-6 w-full space-y-2.5">
          <Button as={Link} to="/register" className="w-full">
            {t('login.create')} <ArrowRight className="size-4" />
          </Button>
          <Button as={Link} to="/register/patient" variant="outline" className="w-full">
            <Siren className="size-4" /> {t('login.needBlood')}
          </Button>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="mt-5 text-xs text-text-muted hover:text-white"
        >
          {t('login.otherNumber')}
        </button>
      </div>
    )
  }

  return (
    <>
      <button
        type="button"
        onClick={onBack}
        className="mb-5 inline-flex items-center gap-1.5 text-xs text-text-muted transition-colors hover:text-white"
      >
        <ArrowLeft className="size-3.5" /> {t('login.changeNumber')}
      </button>

      <div className="flex flex-col items-center text-center">
        <span className="grid size-14 place-items-center rounded-2xl bg-success/10 ring-1 ring-success/20">
          <ShieldCheck className="size-6 text-success" />
        </span>
        <h1 className="mt-4 text-2xl font-bold tracking-tight">{t('login.enterCode')}</h1>
        <p className="mt-1.5 text-sm text-text-faint">
          {t('login.sentTo')}{' '}
          <span className="font-semibold text-text-muted">{maskPhone(phone)}</span>
        </p>
        <div className="mt-3">
          {expired ? (
            <Badge color="warning">{t('login.expired')}</Badge>
          ) : (
            <Badge color="success">{t('login.validFor', { time: mmss(expiresIn) })}</Badge>
          )}
        </div>
      </div>

      {devCode && (
        <p className="mt-6 flex items-center justify-between gap-3 rounded-lg border border-dashed border-warning/40 bg-warning/10 px-4 py-3 text-[11px] leading-snug text-warning">
          {t('login.devCode')}
          <span className="font-mono text-base font-bold tracking-[0.3em] text-warning">
            {devCode}
          </span>
        </p>
      )}

      <div className="mt-7" ref={boxRef}>
        <OtpInput onChange={setCode} onComplete={onVerify} />
      </div>

      <SmsDeliveryStatus {...sms} onResend={onResend} busy={busy} />

      {error && (
        <div className="mt-5">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      <Button
        className="mt-7 w-full"
        disabled={code.length !== 6 || busy || expired}
        onClick={() => onVerify()}
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
        {t('login.verify')}
      </Button>

      <p className="mt-4 text-center text-xs text-text-faint">
        {cooldown > 0 ? (
          <>{t('login.resendIn', { s: cooldown })}</>
        ) : (
          <>
            {t('login.noCode')}{' '}
            <button
              type="button"
              onClick={onResend}
              disabled={busy}
              className="font-semibold text-primary hover:underline disabled:opacity-50"
            >
              {t('login.sendAnother')}
            </button>
          </>
        )}
      </p>
    </>
  )
}

/* ── Shared bits ─────────────────────────────────────────────────── */
function ErrorNote({ children }) {
  return (
    <p
      role="alert"
      className="flex items-start gap-2 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2.5 text-[11px] leading-snug text-primary"
    >
      <TriangleAlert className="mt-px size-3.5 shrink-0" />
      {children}
    </p>
  )
}

/** The door out of the login flow entirely. Someone in an emergency should not
 *  have to read a sign-in page twice before finding it. */
function EmergencyBypass() {
  const t = useT()
  return (
    <Link
      to="/register/patient"
      className="group mt-4 flex items-center gap-3 rounded-xl border border-primary/30 bg-primary/[0.06] px-5 py-4 transition-colors hover:border-primary/50 hover:bg-primary/[0.1]"
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/15">
        <Siren className="size-4 text-primary" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-bold text-primary">
          {t('login.emergency.title')}
        </span>
        <span className="mt-0.5 block text-[11px] leading-snug text-text-faint">
          {t('login.emergency.body')}
        </span>
      </span>
      <ArrowRight className="size-4 shrink-0 text-primary transition-transform group-hover:translate-x-0.5" />
    </Link>
  )
}
