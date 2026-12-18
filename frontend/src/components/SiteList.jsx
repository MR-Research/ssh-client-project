// SiteList — "Servers by Site" progress-list card (extracted from FleetPanels
// for the Round-3 split, STYLE.md §4 progress-bar idiom). Data from GET /.
import { useEffect, useState } from 'react';
import { discover } from '../lib/api';

export default function SiteList() {
  const [state, setState] = useState({ loading: true, error: null, data: null });

  useEffect(() => {
    let alive = true;
    const load = () => {
      discover()
        .then(d => alive && setState({ loading: false, error: null, data: d }))
        .catch(e => alive && setState(prev => ({ loading: false, error: String(e?.message || e), data: prev.data })));
    };
    load();
    window.addEventListener('dashboard:refresh', load);
    return () => {
      alive = false;
      window.removeEventListener('dashboard:refresh', load);
    };
  }, []);

  const { loading, error, data } = state;
  if (loading && !data) return <div className="text-secondary small p-3">Loading fleet data…</div>;
  if (error && !data) return <div className="alert alert-danger m-0" role="alert">Fleet data unavailable: {error}</div>;

  const sites = (data.siteIdentifiers || []).map(s => ({
    name: s.name, id: s.id, count: (s.servers || []).length
  }));
  const total = sites.reduce((a, s) => a + s.count, 0);
  const max = Math.max(1, ...sites.map(s => s.count));

  return (
    <div className="dash-card h-100">
      <div className="dash-card-head">
        <span className="dash-card-title">Servers by Site</span>
      </div>
      <div className="px-3 pb-3">
        {error && <div className="alert alert-warning py-1 px-2 small" role="status">Refresh failed — showing last known data</div>}
        {sites.map(s => (
          <div key={s.id} className="mb-2">
            <div className="d-flex align-items-baseline" style={{ fontSize: 12 }}>
              <span className="flex-grow-1 text-truncate" style={{ color: '#495057' }}>{s.name}</span>
              <span className="fw-bold" style={{ color: '#343a40' }}>{s.count}</span>
            </div>
            <div className="prog-track" role="progressbar" aria-valuenow={s.count} aria-valuemin={0} aria-valuemax={max} aria-label={`${s.name}: ${s.count} servers`}>
              <div className="prog-fill" style={{ width: `${(s.count / max) * 100}%` }} />
            </div>
          </div>
        ))}
        <div className="d-flex align-items-baseline border-top pt-2 mt-2" style={{ borderColor: '#dee2e6', fontSize: 12 }}>
          <span className="flex-grow-1 fw-bold" style={{ color: '#343a40' }}>Total</span>
          <span className="fw-bold" style={{ color: '#343a40' }}>{total}</span>
        </div>
      </div>
    </div>
  );
}
