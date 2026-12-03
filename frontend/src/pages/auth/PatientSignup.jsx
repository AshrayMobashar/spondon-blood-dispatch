import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  ArrowRight, CheckCircle2, Droplet, FileText, Loader2, LogIn, MapPin,
  ShieldAlert, Siren, TriangleAlert,
} from 'lucide-react'
import Shell from '../../components/Shell.jsx'
import { Badge, Button, Card, Field, Input, Select } from '../../components/ui.jsx'
import { SkeletonDispatchCard } from '../../components/SkeletonCard.jsx'
import { authApi, setUserSession } from '../../lib/api.js'
import { useT } from '../../lib/i18n.js'

const bloodTypes = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']
// Labels come from the locale files: t(`blood.${value}`).
const components = ['WHOLE_BLOOD', 'PLATELETS', 'PLASMA']

/** What the server is working through while the skeleton is on screen. Narrated
 *  rather than spun, because a family staring at this needs to know the request
 *  landed — not merely that something is happening. */
const dispatchStages = ['emg.stage.1', 'emg.stage.2', 'emg.stage.3']

/**
 * Emergency blood request — no verification code.
 *
 * This used to be three steps: details, OTP, dispatch. Waiting on an SMS in an
 * A&E corridor is the wrong thing to be doing, and the OTP was never what stood
 * between a request and the donor network — the doctor's slip is. So the code
 * is gone. A requester gives the patient's details, the hospital, and their own
 * number, and the request is filed on the spot.
 *
 * What that costs, stated plainly on screen rather than hidden: nothing is
 * broadcast until the slip is confirmed, and a number that already has a
 * Spondon account is not signed in here (typing someone's number must never be
 * a way to log in as them) — their request is still filed, and only the session
 * waits for a code.
 */
export default function PatientSignup() {
  const [step, setStep] = useState(1) // 1 request · 2 filing · 3 dispatch
  const [form, setForm] = useState({
    patient: '', hospital: '', blood: 'O+', component: 'WHOLE_BLOOD',
    units: '2', phone: '', name: '',
  })
  // GPS coordinates of the hospital, captured via the browser's own
  // location API — free, no Maps key needed. Ripple dispatch cannot
  // compute a distance without these, so they ride along with the request.
  const [coords, setCoords] = useState(null) // { lat, lng }
  const [locating, setLocating] = useState(false)
  const [locateError, setLocateError] = useState(null)
  const [stage, setStage] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [result, setResult] = useState(null)
  const navigate = useNavigate()
  const t = useT()
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })

  const phone = form.phone.replace(/\D/g, '')
  const phoneValid = /^01\d{9}$/.test(phone)
  const detailsValid = form.patient.trim() && form.hospital.trim()
  const canSubmit = detailsValid && phoneValid

  /* Walk the narration forward while the request is in flight. It stops one
     short of the end so the last line only clears when the server answers. */
  useEffect(() => {
    if (step !== 2) return
    const id = setInterval(
      () => setStage((s) => Math.min(dispatchStages.length - 1, s + 1)),
      700,
    )
    return () => clearInterval(id)
  }, [step])

  /** Ask the browser for the device's current GPS position. Called while
   *  the requester is physically at (or near) the hospital, so this stands
   *  in as the hospital's coordinates without needing a paid geocoding API. */
  function shareLocation() {
    if (!navigator.geolocation) {
      setLocateError(t('emg.noGeo'))
      return
    }
    setLocating(true)
    setLocateError(null)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude })
        setLocating(false)
      },
      (err) => {
        setLocateError(err.message || t('emg.geoFailed'))
        setLocating(false)
      },
      { enableHighAccuracy: true, timeout: 10000 },
    )
  }

  const emergencyPayload = () => ({
    patient_name: form.patient.trim(),
    hospital: form.hospital.trim(),
    blood_type: form.blood,
    component: form.component,
    units: Math.max(1, parseInt(form.units, 10) || 1),
    severity: 'CRITICAL',
    ...(coords ? { hospital_lat: coords.lat, hospital_lng: coords.lng } : {}),
  })

  async function fileRequest(e) {
    e?.preventDefault()
    if (!canSubmit || busy) return
    setBusy(true)
    setError(null)
    setStage(0)
    setStep(2)
    try {
      const res = await authApi.emergency(phone, form.name.trim(), emergencyPayload())
      // A number new to Spondon gets a session back and can go straight on to
      // the slip upload. An existing one deliberately does not — see the
      // endpoint's docstring.
      if (res.access_token) setUserSession(res.access_token, res.account)
      setResult(res)
      setStep(3)
    } catch (err) {
      setError(err.message)
      setStep(1)
    } finally {
      setBusy(false)
    }
  }

  const fired = result?.auto_request
  const created = fired?.request
  const dispatch = fired?.dispatch
  const signedIn = Boolean(result?.access_token)

  return (
    <Shell center max="max-w-xl" panel={t('emg.panel')}>
      <Card className="w-full p-8">
        {/* progress */}
        <div className="mb-8 flex items-center gap-2 text-[11px] font-semibold">
          {[t('emg.step.request'), t('emg.step.filing'), t('emg.step.dispatch')].map((s, i) => (
            <div key={s} className="flex flex-1 items-center gap-2">
              <span
                className={`grid size-6 place-items-center rounded-full ${
                  step >= i + 1 ? 'bg-primary text-white' : 'bg-line text-text-faint'
                }`}
              >
                {i + 1}
              </span>
              <span className={step >= i + 1 ? 'text-white' : 'text-text-faint'}>{s}</span>
              {i < 2 && <span className="h-px flex-1 bg-line" />}
            </div>
          ))}
        </div>

        {step === 1 && (
          <>
            <div className="flex items-center gap-3">
              <span className="grid size-10 place-items-center rounded-xl bg-primary/10">
                <Droplet className="size-5 text-primary" />
              </span>
              <div>
                <h1 className="text-lg font-bold">{t('emg.title')}</h1>
                <p className="text-xs text-text-faint">
                  {t('emg.subtitle')}
                </p>
              </div>
            </div>

            <p className="mt-5 flex items-start gap-2.5 rounded-lg border border-success/30 bg-success/[0.07] px-4 py-3 text-[11px] leading-relaxed text-success">
              <Siren className="mt-px size-3.5 shrink-0" />
              <span>
                <span className="font-bold">{t('emg.noOtp.bold')}</span>{' '}
                {t('emg.noOtp.body')}
              </span>
            </p>

            <form className="mt-5 space-y-4" onSubmit={fileRequest}>
              <Field label={t('emg.patient')}>
                <Input
                  value={form.patient}
                  onChange={set('patient')}
                  placeholder={t('emg.patientPh')}
                />
              </Field>
              <Field label={t('emg.hospital')}>
                <Input
                  value={form.hospital}
                  onChange={set('hospital')}
                  placeholder={t('emg.hospitalPh')}
                />
              </Field>
              <div>
                <button
                  type="button"
                  onClick={shareLocation}
                  disabled={locating}
                  className={`flex w-full items-center justify-center gap-2 rounded-lg border px-3 py-2.5 text-xs font-semibold transition ${
                    coords
                      ? 'border-success/40 bg-success/10 text-success'
                      : 'border-line bg-[#0d111a] text-text-muted hover:text-white'
                  }`}
                >
                  {locating ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <MapPin className="size-3.5" />
                  )}
                  {coords
                    ? t('emg.locationShared', { lat: coords.lat.toFixed(4), lng: coords.lng.toFixed(4) })
                    : t('emg.shareLocation')}
                </button>
                <p className="mt-1.5 text-[11px] text-text-faint">
                  {coords
                    ? t('emg.locationSharedHint')
                    : t('emg.locationHint')}
                </p>
                {locateError && (
                  <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-primary">
                    <TriangleAlert className="size-3 shrink-0" /> {locateError}
                  </p>
                )}
              </div>
              <div className="grid grid-cols-2 gap-4">
                <Field label={t('emg.bloodType')}>
                  <Select value={form.blood} onChange={set('blood')}>
                    {bloodTypes.map((b) => (
                      <option key={b} value={b}>{b}</option>
                    ))}
                  </Select>
                </Field>
                <Field label={t('emg.units')}>
                  <Input value={form.units} onChange={set('units')} inputMode="numeric" />
                </Field>
              </div>
              <Field label={t('emg.component')}>
                <Select value={form.component} onChange={set('component')}>
                  {components.map((c) => (
                    <option key={c} value={c}>{t(`blood.${c}`)}</option>
                  ))}
                </Select>
              </Field>

              <div className="h-px bg-line" />

              <Field
                label={t('emg.yourPhone')}
                hint={t('emg.yourPhoneHint')}
              >
                <div className="flex items-center gap-2">
                  <span className="shrink-0 rounded-lg border border-line bg-[#0d111a] px-3 py-2.5 text-sm text-text-muted">
                    +880
                  </span>
                  <Input
                    value={form.phone}
                    onChange={(e) =>
                      setForm({ ...form, phone: e.target.value.replace(/\D/g, '').slice(0, 11) })
                    }
                    placeholder="01XXXXXXXXX"
                    inputMode="numeric"
                    autoComplete="tel-national"
                  />
                </div>
              </Field>
              <Field label={t('emg.yourName')} hint={t('emg.yourNameHint')}>
                <Input value={form.name} onChange={set('name')} placeholder={t('emg.yourNamePh')} />
              </Field>

              <p className="flex items-start gap-2.5 rounded-lg border border-line bg-[#0d111a] px-3 py-2.5 text-[11px] leading-relaxed text-text-faint">
                <FileText className="mt-px size-3.5 shrink-0" />
                <span>
                  {t('emg.slipNote')}
                </span>
              </p>

              {error && (
                <p
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2.5 text-[11px] leading-snug text-primary"
                >
                  <TriangleAlert className="mt-px size-3.5 shrink-0" />
                  {error}
                </p>
              )}

              <Button type="submit" disabled={!canSubmit || busy} className="w-full">
                {busy ? <Loader2 className="size-4 animate-spin" /> : <Siren className="size-4" />}
                {t('emg.submit')}
              </Button>
              {!phoneValid && form.phone.length > 0 && (
                <p className="text-center text-[11px] text-text-faint">
                  {t('common.phoneHint')}
                </p>
              )}
            </form>
          </>
        )}

        {step === 2 && (
          <SkeletonDispatchCard steps={dispatchStages.map((k) => t(k))} activeStep={stage} />
        )}

        {step === 3 && (
          <div className="animate-rise">
            <div className="flex flex-col items-center text-center">
              <span className="grid size-14 place-items-center rounded-2xl bg-success/10 ring-1 ring-success/20">
                <CheckCircle2 className="size-7 text-success" />
              </span>
              <h1 className="mt-4 text-xl font-bold">
                {dispatch?.pinged > 0 ? t('emg.fired') : t('emg.filed')}
              </h1>
              <p className="mt-2 max-w-sm text-sm text-text-faint">
                {fired?.note ?? result?.note ?? t('emg.open')}
              </p>

              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <Badge color="primary">
                  <Siren className="size-3" /> {t('emg.unitsBadge', { n: Number(form.units) || 1 })} ·{' '}
                  {t(`blood.${form.component}`)}
                </Badge>
                {created && (
                  <Badge color="success" dot={false}>
                    {t('emg.requestBadge', { id: created.id.slice(-6), status: created.status.toLowerCase() })}
                  </Badge>
                )}
                <Badge color="warning" dot={false}>
                  {t('emg.noOtpUsed')}
                </Badge>
              </div>
            </div>

            {dispatch && (
              <dl className="mt-5 w-full space-y-1.5 rounded-lg border border-line bg-[#0d111a] p-4 text-left text-[11px]">
                <Row
                  label={t('emg.mode')}
                  value={
                    dispatch.dispatch_mode === 'CITYWIDE_RARE'
                      ? t('emg.mode.rare')
                      : t('emg.mode.ripple', { km: dispatch.radius_km })
                  }
                />
                <Row label={t('emg.pinged')} value={t('{n}', { n: dispatch.pinged })} />
                {dispatch.blocked_reason && (
                  <Row label={t('emg.waiting')} value={dispatch.blocked_reason} />
                )}
              </dl>
            )}

            {signedIn ? (
              <>
                <Button className="mt-6 w-full" onClick={() => navigate('/patient/ocr')}>
                  <FileText className="size-4" /> {t('emg.uploadSlip')}
                </Button>
                <p className="mt-3 text-center text-[11px] text-text-faint">
                  {t('emg.untilSlip')}
                </p>
              </>
            ) : (
              /* The one place a code still appears — and only to take over an
                 account that already existed, never to file the request. */
              <div className="mt-6">
                <p className="flex items-start gap-2.5 rounded-lg border border-admin/30 bg-admin/[0.07] px-4 py-3 text-[11px] leading-relaxed text-admin">
                  <ShieldAlert className="mt-px size-3.5 shrink-0" />
                  <span>
                    {t('emg.existing')}
                  </span>
                </p>
                <Button as={Link} to="/login" className="mt-3 w-full">
                  <LogIn className="size-4" /> {t('emg.signInToUpload')}
                  <ArrowRight className="size-4" />
                </Button>
              </div>
            )}
          </div>
        )}
      </Card>
    </Shell>
  )
}

function Row({ label, value }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-text-faint">{label}</dt>
      <dd className="text-right text-text-muted">{value}</dd>
    </div>
  )
}
