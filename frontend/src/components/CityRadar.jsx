/** City-Wide Radar — the family's live view of a rare-blood broadcast.
 *
 *  Privacy is the design constraint, not a caveat: a donor is never a dot at
 *  their own position. Every donor is generalised server-side into one of the
 *  published city zones, and this map draws zones only. Nothing here can be
 *  read back to an address, and the browser is never sent the coordinates in
 *  the first place — see `app/zones.py`.
 *
 *  Leaflet over OpenStreetMap tiles (see lib/mapTiles.js), the same free,
 *  key-less setup as TrackerMap and CommuteMap. It used to be Google Maps,
 *  which needs an API key and billing; without one the radar degraded to a
 *  diagram. Leaflet is driven imperatively from effects: React owns the data,
 *  Leaflet owns the canvas.
 */
import { useEffect, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { addBaseTiles } from '../lib/mapTiles.js'

const DHAKA = [23.78, 90.39]

const STYLE_ID = 'city-radar-style'
if (typeof document !== 'undefined' && !document.getElementById(STYLE_ID)) {
  const el = document.createElement('style')
  el.id = STYLE_ID
  el.textContent = `
  .leaflet-container{background:#0d111a;font-family:inherit}
  .leaflet-bar a{background:#161b26;color:#cbd5e1;border-color:#263041}
  .leaflet-bar a:hover{background:#1f2635}
  .cr-label{white-space:nowrap;font-size:11px;font-weight:600;text-shadow:0 1px 3px #000,0 0 2px #000;
    transform:translate(-50%,-100%);pointer-events:none}
  .cr-dot{border-radius:9999px;box-shadow:0 0 0 2px rgba(13,17,26,.9)}
  /* A zone that was just reached flashes once, so a new ping is noticeable
     without reading the numbers. */
  .cr-pulse{animation:cr-pulse 1.4s ease-out 2}
  @keyframes cr-pulse{0%{stroke-opacity:.95;stroke-width:6}100%{stroke-opacity:0;stroke-width:22}}
  /* The override's reach is the whole city, so a broadcast washes the map. */
  .cr-wash{position:absolute;inset:0;z-index:400;pointer-events:none;border-radius:.75rem;
    background:radial-gradient(circle,rgba(239,68,68,.16),rgba(239,68,68,0) 70%);
    animation:cr-wash 1.6s ease-in-out infinite}
  @keyframes cr-wash{0%,100%{opacity:.35}50%{opacity:1}}
  `
  document.head.appendChild(el)
}

const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )

export default function CityRadar({ zones = [], summary, live, hospitalZone, bloodType }) {
  const holder = useRef(null)
  const map = useRef(null)
  const zoneLayer = useRef(null)
  const routeLayer = useRef(null)
  const fitted = useRef(false)
  const seen = useRef({})

  // Create the map once.
  useEffect(() => {
    if (map.current || !holder.current) return
    map.current = L.map(holder.current, {
      zoomControl: true,
      attributionControl: true,
      scrollWheelZoom: false,   // the radar sits mid-page; don't hijack scrolling
    }).setView(DHAKA, 11)
    addBaseTiles(map.current)
    zoneLayer.current = L.layerGroup().addTo(map.current)
    routeLayer.current = L.layerGroup().addTo(map.current)

    // The card can mount mid-layout; let Leaflet re-measure once it settles.
    const ro = new ResizeObserver(() => map.current?.invalidateSize())
    ro.observe(holder.current)
    return () => {
      ro.disconnect()
      map.current?.remove()
      map.current = null
    }
  }, [])

  // Zone blobs + labels, redrawn when the pool or the live counts change.
  useEffect(() => {
    const m = map.current
    if (!m) return
    zoneLayer.current.clearLayers()

    const byZone = new Map((summary?.zones ?? []).map((z) => [z.zone, z]))
    const maxEligible = Math.max(1, ...(summary?.zones ?? []).map((z) => z.eligible))
    const points = []
    const nowReached = live?.zones ?? {}

    zones.forEach((z) => {
      const eligible = byZone.get(z.name)?.eligible ?? 0
      const reached = nowReached[z.name] ?? 0
      const isHospital = z.name === hospitalZone
      if (!eligible && !isHospital) return

      const center = [z.lat, z.lng]
      points.push(center)

      if (eligible > 0) {
        // Radius encodes how many donors the zone holds: a coverage area,
        // never a pin on a person. 900 m minimum so one donor still reads as
        // an area rather than a point.
        const radius = 900 + (eligible / maxEligible) * 2600
        L.circle(center, {
          radius,
          color: reached ? '#22c55e' : '#4b5563',
          opacity: reached ? 0.9 : 0.5,
          weight: reached ? 2 : 1,
          fillColor: reached ? '#22c55e' : '#374151',
          fillOpacity: reached ? 0.22 : 0.1,
          interactive: false,
        }).addTo(zoneLayer.current)

        if (reached && seen.current[z.name] !== reached) {
          L.circle(center, {
            radius, color: '#22c55e', fill: false, weight: 4,
            className: 'cr-pulse', interactive: false,
          }).addTo(zoneLayer.current)
        }
      }

      const colour = isHospital ? '#ef4444' : reached ? '#22c55e' : '#9ca3af'
      const size = isHospital ? 14 : 8
      L.marker(center, {
        interactive: false,
        keyboard: false,
        icon: L.divIcon({
          className: '',
          iconSize: [size, size],
          iconAnchor: [size / 2, size / 2],
          html: `<div class="cr-dot" style="width:${size}px;height:${size}px;background:${colour}"></div>`,
        }),
      }).addTo(zoneLayer.current)

      const count = eligible ? ` · ${reached ? `${reached}/` : ''}${eligible}` : ''
      L.marker(center, {
        interactive: false,
        keyboard: false,
        icon: L.divIcon({
          className: '',
          iconSize: [0, 0],
          iconAnchor: [0, size / 2 + 4],
          html: `<div class="cr-label" style="color:${colour}">${esc(z.name)}${count}${
            isHospital ? ' · hospital' : ''}</div>`,
        }),
      }).addTo(zoneLayer.current)
    })
    seen.current = { ...nowReached }

    // Frame the city once; after that the viewer's pan/zoom is theirs.
    if (points.length && !fitted.current) {
      m.fitBounds(L.latLngBounds(points).pad(0.2), { maxZoom: 13 })
      fitted.current = true
    }
  }, [zones, summary, live?.zones, hospitalZone])

  // The accepted donor's route: zone centroid to hospital zone, nothing finer.
  useEffect(() => {
    if (!map.current) return
    routeLayer.current.clearLayers()
    const from = zones.find((z) => z.name === live?.secured?.zone)
    const to = zones.find((z) => z.name === hospitalZone)
    if (!from || !to) return
    L.polyline([[from.lat, from.lng], [to.lat, to.lng]], {
      color: '#22c55e', weight: 3, dashArray: '6 8', interactive: false,
    }).addTo(routeLayer.current)
  }, [zones, live?.secured, hospitalZone])

  return (
    <div>
      <div className="relative">
        <div
          ref={holder}
          className="h-[420px] w-full overflow-hidden rounded-xl border border-line"
        />
        {live?.status === 'broadcasting' && <div className="cr-wash" />}
      </div>
      <Legend bloodType={bloodType} live={live} />
    </div>
  )
}

function Legend({ bloodType, live }) {
  return (
    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 border-t border-line pt-3 text-[10px] text-text-faint">
      <span className="flex items-center gap-1.5">
        <span className="size-2 rounded-full bg-primary" /> hospital zone
      </span>
      <span className="flex items-center gap-1.5">
        <span className="size-2 rounded-full bg-[#4b5563]" /> {bloodType} donors available
      </span>
      <span className="flex items-center gap-1.5">
        <span className="size-2 rounded-full bg-success" /> pinged in this broadcast
        {live?.reached ? ` (${live.reached})` : ''}
      </span>
      <span className="ml-auto text-[#4b5563]">
        circle size = donors in that zone; positions are zone centres, never a donor&apos;s own
      </span>
    </div>
  )
}
