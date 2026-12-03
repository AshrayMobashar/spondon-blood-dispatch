/** WebSocket client for the live dispatch feed (City-Wide Radar).
 *
 *  The rare-blood override reaches the whole city at once — a page that polls
 *  can only ever show the aftermath, so the radar is driven by a socket that
 *  pushes one event per donor reached.
 *
 *  The server sends zone names and counts, never identities or coordinates, so
 *  nothing sensitive is held in the browser to begin with.
 */
import { useEffect, useRef, useState } from 'react'

const HTTP_BASE = import.meta.env.VITE_API_URL || 'http://localhost:1184'
const WS_BASE = HTTP_BASE.replace(/^http/, 'ws')

/** Open a reconnecting socket to `path` (e.g. "/ws/dispatch?…").
 *
 *  Emits synthetic `socket_open` / `socket_closed` events alongside the
 *  server's own. `hello`, if given, is sent as the first frame on every
 *  (re)connect. Close codes 4401/4403 mean "not allowed": retrying would only
 *  hammer the server, so the socket gives up and reports `socket_denied`.
 */
export function openSocket(path, onEvent, { hello } = {}) {
  const url = `${WS_BASE}${path}`
  let socket = null
  let retry = null
  let closed = false
  let attempt = 0

  const connect = () => {
    if (closed) return
    socket = new WebSocket(url)

    socket.onopen = () => {
      attempt = 0
      // Credentials travel as the first frame, never in the URL (URLs are
      // written to server and proxy logs).
      if (hello) socket.send(JSON.stringify(hello))
      onEvent({ event: 'socket_open' })
    }
    socket.onmessage = (msg) => {
      try {
        onEvent(JSON.parse(msg.data))
      } catch {
        /* a malformed frame must not tear the page down */
      }
    }
    socket.onclose = (e) => {
      if (closed) return
      if (e.code === 4401 || e.code === 4403) {
        onEvent({ event: 'socket_denied', code: e.code, reason: e.reason })
        return
      }
      onEvent({ event: 'socket_closed' })
      // Back off, but stay responsive: an emergency is exactly when the tab
      // must not be left silently disconnected.
      const wait = Math.min(8000, 500 * 2 ** attempt++)
      retry = setTimeout(connect, wait)
    }
    socket.onerror = () => socket?.close()
  }

  connect()

  return () => {
    closed = true
    clearTimeout(retry)
    socket?.close()
  }
}

/** Open the feed for one request, or the city-wide feed when `requestId` is null. */
export function openDispatchFeed(requestId, onEvent) {
  return openSocket(`/ws/dispatch${requestId ? `?request_id=${requestId}` : ''}`, onEvent)
}

/**
 * Reload a page's data the moment the server says it changed, instead of
 * polling on a timer.
 *
 * `onRefresh` is the page's existing loader. It runs when one of `events`
 * arrives, and again after any reconnect, since signals sent while the socket
 * was down are lost. A slow fallback poll keeps the page correct even if
 * sockets are blocked (some networks and serverless hosts drop them): every
 * `fallbackMs` while live, every `offlineMs` while not.
 *
 * Returns `live`: true while the socket is connected, for a status badge.
 */
export function useLiveRefresh({
  path, events, onRefresh, enabled = true, fallbackMs = 60_000, offlineMs = 15_000, hello,
}) {
  const [live, setLive] = useState(false)
  const refreshRef = useRef(onRefresh)
  refreshRef.current = onRefresh
  const eventKey = events.join(',')
  const helloKey = hello ? JSON.stringify(hello) : ''

  useEffect(() => {
    if (!enabled || !path) return undefined
    const wanted = new Set(eventKey.split(','))
    let wasDown = false
    const close = openSocket(path, (e) => {
      if (e.event === 'socket_open') {
        setLive(true)
        if (wasDown) refreshRef.current?.()   // catch up on what we missed
        wasDown = false
      } else if (e.event === 'socket_closed' || e.event === 'socket_denied') {
        setLive(false)
        wasDown = true
      } else if (wanted.has(e.event)) {
        refreshRef.current?.()
      }
    }, { hello: helloKey ? JSON.parse(helloKey) : undefined })
    return () => {
      close()
      setLive(false)
    }
  }, [path, eventKey, enabled, helloKey])

  // Safety-net poll, slower while the socket is doing the work.
  useEffect(() => {
    if (!enabled) return undefined
    const id = setInterval(() => refreshRef.current?.(), live ? fallbackMs : offlineMs)
    return () => clearInterval(id)
  }, [enabled, live, fallbackMs, offlineMs])

  return live
}

/**
 * React binding: live radar state assembled from the event stream.
 *
 * Returns `{ status, reached, zones, secured, escalated, log }` where `zones`
 * maps a zone name to how many donors there have been pinged this broadcast.
 */
export function useDispatchFeed(requestId) {
  const [state, setState] = useState(() => initial())
  // Kept in a ref so a burst of events in one tick cannot drop updates.
  const seq = useRef(0)

  useEffect(() => {
    if (!requestId) return undefined
    setState(initial())
    const close = openDispatchFeed(requestId, (e) => {
      seq.current += 1
      setState((s) => reduce(s, e, seq.current))
    })
    return close
  }, [requestId])

  return state
}

function initial() {
  return {
    status: 'connecting',
    reached: 0,
    zones: {},
    poolSize: null,
    secured: null,
    escalated: null,
    lastEventAt: null,
    log: [],
  }
}

function reduce(s, e, id) {
  const note = (text) => [{ id, text, at: Date.now() }, ...s.log].slice(0, 40)

  switch (e.event) {
    case 'socket_open':
      return { ...s, status: 'live' }
    case 'socket_closed':
      return { ...s, status: 'reconnecting' }
    case 'connected':
      return { ...s, status: 'live', log: note('Radar connected — watching for pings.') }
    case 'broadcast_started':
      return {
        ...s,
        status: 'broadcasting',
        reached: 0,
        zones: {},
        poolSize: e.pool_size ?? null,
        secured: null,
        lastEventAt: Date.now(),
        log: note(
          e.dispatch_mode === 'CITYWIDE_RARE'
            ? `City-wide override opened for ${e.blood_type} — no radius applied.`
            : `Ripple opened at ${e.radius_km} km.`,
        ),
      }
    case 'donor_pinged':
      return {
        ...s,
        reached: e.reached_so_far ?? s.reached + 1,
        zones: { ...s.zones, [e.zone]: e.zone_count ?? (s.zones[e.zone] ?? 0) + 1 },
        lastEventAt: Date.now(),
        log: note(
          `Donor reached in ${e.zone}${e.channels?.sms ? ' (push + SMS)' : ' (push)'}.`,
        ),
      }
    case 'broadcast_complete':
      return {
        ...s,
        status: 'complete',
        reached: e.reached ?? s.reached,
        lastEventAt: Date.now(),
        log: note(
          `Broadcast complete — ${e.reached} donor(s) across ${e.zones?.length ?? 0} zone(s).`,
        ),
      }
    case 'donor_secured':
      return {
        ...s,
        status: 'secured',
        secured: { zone: e.from_zone, hospitalZone: e.hospital_zone, at: e.secured_at },
        lastEventAt: Date.now(),
        log: note(`Donor secured — travelling from ${e.from_zone}.`),
      }
    case 'escalated':
      return {
        ...s,
        status: 'escalated',
        escalated: { reason: e.reason, channels: e.channels ?? [] },
        lastEventAt: Date.now(),
        log: note('Nobody answered in time — escalated to blood banks and NGO hotlines.'),
      }
    default:
      return s
  }
}
