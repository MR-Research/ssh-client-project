// WorldMap — Leaflet map of site locations (STYLE.md §4 map idiom).
// client:only="react" on pages (needs browser/DOM); safe to nest in other
// islands too (map init only happens in an effect, SSR render is an empty div).
// Pins come from GET / lat/lon (servers.json) with src/data/site-coords.json
// fallback; sites with no coordinates anywhere are listed in a note below.
import { useEffect, useRef, useState } from 'react';
import 'leaflet/dist/leaflet.css';
// NOTE: leaflet itself is imported dynamically inside the map effect — its
// module top-level touches `window`, which is unavailable during static
// prerender of client:load islands that embed this component (e.g. RunDetail).
import { discover } from '../lib/api';
import { resolveSites } from '../lib/geo';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export default function WorldMap({ fallback = {}, siteFilter = null, height = 360, className = '' }) {
  const elRef = useRef(null);
  const [state, setState] = useState({ loading: true, error: null, pinned: [], missing: [] });
  // Value-key the filter so callers can pass fresh arrays per render (live
  // runs re-dispatch constantly) without re-triggering discovery/map rebuilds.
  const siteFilterKey = siteFilter ? siteFilter.join('|') : '';

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const d = await discover();
        let { pinned, missing } = resolveSites(d, fallback);
        if (siteFilter && siteFilter.length) {
          const set = new Set(siteFilter.map(s => String(s)));
          pinned = pinned.filter(p => set.has(p.name) || set.has(p.id));
        }
        if (!alive) return;
        setState({ loading: false, error: null, pinned, missing: siteFilter ? [] : missing });
      } catch (e) {
        if (alive) setState({ loading: false, error: String(e?.message || e), pinned: [], missing: [] });
      }
    };
    load();
    window.addEventListener('dashboard:refresh', load);
    return () => {
      alive = false;
      window.removeEventListener('dashboard:refresh', load);
    };
  }, [fallback, siteFilterKey]);

  useEffect(() => {
    if (!elRef.current) return;
    let map = null;
    let disposed = false;
    (async () => {
      const L = (await import('leaflet')).default;
      // dispose/unmount may have raced the dynamic import; never init on a
      // stale or detached container ("Map container not found").
      if (disposed || !elRef.current || !elRef.current.isConnected) return;
      map = L.map(elRef.current, { zoomControl: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(map);
    const bounds = [];
    state.pinned.forEach(s => {
      bounds.push([s.lat, s.lon]);
      const pin = L.circleMarker([s.lat, s.lon], {
        radius: 8, fillColor: '#ffffff', fillOpacity: 1, color: '#495057', weight: 2
      }).addTo(map);
      L.circleMarker([s.lat, s.lon], { radius: 3, fillColor: '#495057', color: '#495057', weight: 0, interactive: false }).addTo(map);
      pin.bindPopup(
        `<div style="min-width:170px;font-size:12px"><strong>${esc(s.name)}</strong>` +
        `<table style="margin-top:4px"><tr><td style="color:#6c757d">site id</td><td><code>${esc(s.id)}</code></td></tr>` +
        `<tr><td style="color:#6c757d">servers</td><td>${esc(s.count)}</td></tr>` +
        `<tr><td style="color:#6c757d">timezone</td><td>${esc(s.timezone || '—')}</td></tr>` +
        `<tr><td style="color:#6c757d">coords</td><td>${esc(s.source)}</td></tr></table></div>`
      );
    });
    if (bounds.length === 1) map.setView(bounds[0], 4);
    else if (bounds.length > 1) map.fitBounds(bounds, { padding: [28, 28] });
    else map.setView([20, 0], 2);
    })();
    return () => {
      disposed = true;
      if (map) map.remove();
    };
  }, [state.pinned]);

  return (
    <div className={`w-100 ${className}`}>
      <div ref={elRef} className="w-100 rounded" style={{ height, background: '#eef2f5' }} />
      {state.loading && <div className="mt-2 small text-secondary">Loading site locations…</div>}
      {state.error && (
        <div className="alert alert-danger mt-2 py-2 small" role="alert">
          Map data unavailable: {state.error}
        </div>
      )}
      {!state.loading && !state.error && !state.pinned.length && (
        <div className="mt-2 small text-secondary">No sites with coordinates to plot.</div>
      )}
      {!state.loading && !state.error && state.missing.length > 0 && (
        <div className="mt-2 small" style={{ color: '#6c757d' }}>
          No map coordinates for: {state.missing.join(', ')} — not shown on the map.
        </div>
      )}
    </div>
  );
}
