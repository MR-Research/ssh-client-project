// src/lib/geo.js — GPS resolution for the Leaflet map island.
// Prefers lat/lon surfaced by GET / (from servers.json); falls back to
// src/data/site-coords.json (keyed by site id, then name case-insensitive).

function lookup(fallback, site) {
  if (!fallback || !site) return null;
  if (fallback[site.id]) return fallback[site.id];
  const key = Object.keys(fallback).find(
    k => k.toLowerCase() === String(site.name || '').toLowerCase()
  );
  return key ? fallback[key] : null;
}

/**
 * @param {object} discovery — GET / response
 * @param {object} fallback  — site-coords.json
 * @returns {{ pinned: Array<{id,name,timezone,count,lat,lon,source}>, missing: string[] }}
 */
export function resolveSites(discovery, fallback = {}) {
  const pinned = [];
  const missing = [];
  for (const s of (discovery && discovery.siteIdentifiers) || []) {
    const count = (s.servers || []).length;
    if (s.lat != null && s.lon != null) {
      pinned.push({ id: s.id, name: s.name, timezone: s.timezone, count, lat: s.lat, lon: s.lon, source: 'servers.json' });
      continue;
    }
    const fb = lookup(fallback, s);
    if (fb && fb.lat != null && fb.lon != null) {
      pinned.push({ id: s.id, name: s.name, timezone: s.timezone, count, lat: fb.lat, lon: fb.lon, source: 'site-coords.json' });
    } else {
      missing.push(s.id || s.name);
    }
  }
  return { pinned, missing };
}
