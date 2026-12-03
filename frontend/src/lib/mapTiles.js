import L from 'leaflet'

/**
 * The street-map background shared by every Leaflet map in the app
 * (CommuteMap, TrackerMap, CityRadar). One place to change provider.
 *
 * Provider: OpenStreetMap's own tile servers. Free, and no API key.
 * CARTO's dark tiles were used before, but CARTO now requires a key and serves
 * an "API KEY REQUIRED" watermark tile without one (as an ordinary 200
 * image, so nothing errors; the map just looks broken).
 *
 * OSM tiles are light; a CSS filter (`.spondon-dark-tiles` below) inverts them
 * into the app's dark palette. Only the tiles are filtered: markers, circles
 * and labels keep their real colours.
 *
 * OSM's tile usage policy (operations.osmfoundation.org/policies/tiles) asks
 * for attribution, a normal browser referrer, and modest traffic. That fits a
 * demo or a small deployment. For heavy production traffic, switch this URL to
 * a keyed provider (e.g. MapTiler or Stadia free tiers) here.
 */
const STYLE_ID = 'spondon-map-tiles'
if (typeof document !== 'undefined' && !document.getElementById(STYLE_ID)) {
  const el = document.createElement('style')
  el.id = STYLE_ID
  el.textContent = `
  .spondon-dark-tiles{filter:invert(100%) hue-rotate(180deg) brightness(.92) contrast(.88) saturate(.6)}
  `
  document.head.appendChild(el)
}

export function addBaseTiles(map) {
  return L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    className: 'spondon-dark-tiles',
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map)
}
