import { useState, useEffect, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { Activity, Clock, CheckCircle2, XCircle, AlertCircle, Loader2 } from 'lucide-react'
import Shell from '../../components/Shell.jsx'
import { getUserToken, requestApi } from '../../lib/api.js'
import { useLiveRefresh } from '../../lib/realtime.js'
import { useLang, useT } from '../../lib/i18n.js'
import { useSession } from '../../lib/session.js'

export default function IncomingRequests() {
  // useSession owns the signed-out redirect and the role check for this page.
  const { account, loading: sessionLoading, refresh } = useSession({ role: 'donor' })
  const [requests, setRequests] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const t = useT()
  const { lang } = useLang()

  const loadRequests = useCallback(async () => {
    // No setLoading(true) here: this also runs on every live signal, and
    // swapping the list for a spinner each time would make it flicker.
    try {
      const data = await requestApi.incoming()
      setRequests(data)
      setError('')
    } catch (err) {
      // A dead token is the session's problem — refresh() clears it and the
      // hook bounces us to /login.
      if (err.status === 401) refresh()
      else setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [refresh])

  useEffect(() => {
    if (account) loadRequests()
  }, [account, loadRequests])

  // Live: the server signals this donor's inbox the moment they are pinged or
  // a request they were pinged for is taken, replacing the old 10 s poll.
  const token = account ? getUserToken() : null
  const live = useLiveRefresh({
    // The token goes in the first frame, not the URL (URLs are logged).
    path: token ? '/ws/donor' : null,
    hello: token ? { type: 'auth', token } : undefined,
    events: ['inbox_changed'],
    onRefresh: loadRequests,
    enabled: !!account,
  })

  const handleAccept = async (reqId) => {
    setBusy(reqId)
    try {
      await requestApi.accept(reqId, account.id)
      alert(t('req.secured'))
      setRequests(prev => prev.filter(r => r.id !== reqId))
    } catch (err) {
      if (err.status === 409) {
        alert(t('req.taken'))
        setRequests(prev => prev.filter(r => r.id !== reqId))
      } else {
        alert(t('req.error', { msg: err.message }))
      }
    } finally {
      setBusy('')
    }
  }

  const handleDecline = async (reqId) => {
    setBusy(reqId)
    try {
      await requestApi.decline(reqId, account.id)
      setRequests(prev => prev.filter(r => r.id !== reqId))
    } catch (err) {
      alert(t('req.error', { msg: err.message }))
    } finally {
      setBusy('')
    }
  }

  if (sessionLoading && !account) {
    return (
      <Shell panel="DONOR" panelColor="donor">
        <div className="flex items-center gap-2 py-20 text-sm text-text-muted">
          <Loader2 className="size-4 animate-spin" /> {t('common.loading')}
        </div>
      </Shell>
    )
  }

  return (
    <Shell panel={t('req.panel')} panelColor="donor" right={
      <div className="flex items-center gap-4">
        <Link to="/donor/profile" className="text-xs font-semibold text-text-muted hover:text-white transition">{t('req.myProfile')}</Link>
        <div className="flex items-center gap-2" role="status">
          <div className={`size-2 rounded-full ${live ? 'bg-success animate-pulse' : 'bg-warning'}`} />
          <span className={`text-xs font-bold uppercase tracking-wide ${live ? 'text-success' : 'text-warning'}`}>
            {live ? t('common.live') : t('common.reconnecting')}
          </span>
        </div>
      </div>
    }>
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-8">
        <div className="flex items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/20 text-primary">
            <Activity className="size-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-white tracking-tight">{t('req.title')}</h1>
            <p className="text-xs text-text-faint">{t('req.subtitle')}</p>
          </div>
        </div>
      </div>

      <div className="space-y-4">
        {loading && requests.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-text-muted">
            <div className="size-6 border-2 border-donor border-t-transparent rounded-full animate-spin mb-4" />
            <p className="text-sm">{t('req.scanning')}</p>
          </div>
        ) : error ? (
          <div className="rounded-xl border border-primary/30 bg-primary/10 p-6 text-center text-primary">
            <AlertCircle className="mx-auto size-6 mb-2" />
            <p className="text-sm font-bold">{t('req.loadFailed')}</p>
            <p className="text-xs mt-1">{error}</p>
          </div>
        ) : requests.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <div className="rounded-full bg-ink p-4 mb-4">
              <CheckCircle2 className="size-8 text-success opacity-80" />
            </div>
            <h3 className="text-sm font-bold text-white">{t('req.none')}</h3>
            <p className="text-xs text-text-faint mt-1 max-w-sm">
              {t('req.noneBody', { blood: account?.blood_type ?? '' })}
            </p>
          </div>
        ) : (
          requests.map(req => (
            <div key={req.id} className="rounded-xl border border-primary/30 bg-gradient-to-br from-primary/10 to-card p-6 relative overflow-hidden">
              <div className="absolute top-0 right-0 p-4">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/20 px-2.5 py-1 text-[10px] font-bold tracking-wide text-primary uppercase">
                  <span className="size-1.5 rounded-full bg-primary animate-pulse" />
                  {t(`severity.${req.severity}`)}
                </span>
              </div>
              
              <div className="mb-6 max-w-xl">
                <p className="text-sm font-bold text-primary mb-1">{t('req.needed', { blood: req.blood_type })}</p>
                <h3 className="text-xl font-bold text-white mb-2">{req.hospital}</h3>
                
                <div className="flex flex-wrap gap-x-6 gap-y-2 mt-4 text-sm text-text-muted">
                  <p><span className="text-text-faint mr-1">{t('req.patient')}</span> {req.patient_name}</p>
                  <p><span className="text-text-faint mr-1">{t('req.required')}</span> {t('req.units', { n: req.units })}</p>
                  <p className="flex items-center gap-1"><Clock className="size-3.5" /> {t('req.dispatched', { time: new Date(req.created_at).toLocaleTimeString(lang === 'bn' ? 'bn-BD' : undefined) })}</p>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-3">
                <button
                  disabled={busy === req.id}
                  onClick={() => handleDecline(req.id)}
                  className="flex-1 sm:flex-none flex items-center justify-center gap-2 rounded-lg border border-line bg-ink px-6 py-2.5 text-sm font-bold text-text-muted hover:text-white transition disabled:opacity-50"
                >
                  <XCircle className="size-4" /> {t('req.decline')}
                </button>
                <button
                  disabled={busy === req.id}
                  onClick={() => handleAccept(req.id)}
                  className="flex-1 sm:flex-none flex items-center justify-center gap-2 rounded-lg bg-primary px-8 py-2.5 text-sm font-bold text-white shadow-[0_0_15px_rgba(220,38,38,0.4)] hover:brightness-110 transition disabled:opacity-50"
                >
                  {busy === req.id ? t('req.securing') : t('req.accept')}
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </Shell>
  )
}
