import { useEffect, useRef, useState } from 'react'
import { authApi } from './api.js'

const POLL_MS = 3000
// Long enough for a phone gateway to wake and send; short enough that a stuck
// message turns into advice instead of an endless spinner.
const GIVE_UP_MS = 45_000

/**
 * Follow what happened to a verification SMS after the server queued it.
 *
 * The SMS gateway accepts a message before the phone has sent it, so "code
 * sent" from /otp/request only means "queued". This asks the server until the
 * outcome is final (delivered / failed) or GIVE_UP_MS passes. `ref` is the
 * `delivery_ref` from /otp/request; null means the provider is not trackable
 * and nothing is polled.
 */
export function useSmsDelivery(ref, { onFailed } = {}) {
  const [state, setState] = useState(null)
  const [timedOut, setTimedOut] = useState(false)
  const failedRef = useRef(onFailed)
  failedRef.current = onFailed

  useEffect(() => {
    setState(ref ? 'queued' : null)
    setTimedOut(false)
    if (!ref) return undefined

    let stopped = false
    let timer
    const started = Date.now()

    const tick = async () => {
      try {
        const res = await authApi.otpDelivery(ref)
        if (stopped) return
        if (res.state) setState(res.state)
        if (res.final) {
          if (res.state === 'failed') failedRef.current?.()
          return
        }
      } catch {
        // A missed poll is not a failed SMS; just try again next tick.
        if (stopped) return
      }
      if (Date.now() - started >= GIVE_UP_MS) {
        setTimedOut(true)
        return
      }
      timer = setTimeout(tick, POLL_MS)
    }
    timer = setTimeout(tick, POLL_MS)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [ref])

  return { state, timedOut }
}
