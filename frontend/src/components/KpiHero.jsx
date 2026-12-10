// KpiHero — the 4-card KPI row at the top of the main dashboard (wireframe 01).
// Total Sites / Total Servers / Commands Available come from GET /;
// Last Run from GET /results (latest manifest only).
// NOTE: the former "Avg CPU / RAM" card is intentionally GONE — dashboard
// widgets must not assume a single command's result schema: metric field names
// ("CPU Usage (%)", "RAM Usage (%)", …) are per-command and only the
// commandCharts-driven ChartHost/ServerTable know them. Defensive: a single
// error card when the backend is unreachable; re-fetches on 'dashboard:refresh'.
import { useEffect, useState } from 'react';
import { discover, listRuns } from '../lib/api';

export default function KpiHero() {
  const [state, setState] = useState({ loading: true, error: null, data: null });

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const [d, list] = await Promise.all([discover(), listRuns(1)]);
        if (!alive) return;
        setState({ loading: false, error: null, data: { d, last: (list.runs || [])[0] || null } });
      } catch (e) {
        if (alive) setState({ loading: false, error: String(e?.message || e), data: null });
      }
    };
    load();
    window.addEventListener('dashboard:refresh', load);
    return () => {
      alive = false;
      window.removeEventListener('dashboard:refresh', load);
    };
  }, []);

  const { loading, error, data } = state;

  if (error) {
    return (
      <div className="alert alert-danger" role="alert">
        <strong>Backend unreachable.</strong> {error} — dashboard widgets need the mock/API server
        (<code>GET /api/</code> via the same-origin proxy).
      </div>
    );
  }

  let cards;
  if (loading || !data) {
    cards = [
      { label: 'Total Sites', value: '…' },
      { label: 'Total Servers', value: '…' },
      { label: 'Commands Available', value: '…' },
      { label: 'Last Run', value: '…' }
    ];
  } else {
    const { d, last } = data;
    const ts = last && last.startedAt ? new Date(last.startedAt).toLocaleString() : '—';
    const idTail = last && last.id ? last.id.slice(-13) : '';
    cards = [
      {
        label: 'Total Sites',
        value: d.totalSites ?? (d.siteIdentifiers || []).length,
        sub: `${(d.siteIdentifiers || []).length} site group(s) in servers.json`
      },
      {
        label: 'Total Servers',
        value: (d.availableServers || []).length,
        sub: 'windows + linux across all sites'
      },
      {
        label: 'Commands Available',
        value: (d.availableCommands || []).length,
        sub: (d.availableCommands || []).slice(0, 3).join(', ') || '—'
      },
      {
        label: 'Last Run',
        value: ts,
        sub: last ? `${idTail} · ${last.received}/${last.expected} servers` : 'none recorded yet',
        badge: last
          ? last.status === 'completed'
            ? ['OK', 'badge-ok']
            : last.status === 'aborted'
              ? ['ABORTED', 'badge-warn']
              : [String(last.status).toUpperCase(), 'badge-neutral']
          : null
      }
    ];
  }

  return (
    <div className="row g-3">
      {cards.map(c => (
        <div className="col-6 col-lg-3" key={c.label}>
          <div className="dash-card kpi h-100">
            <div className="kpi-label">{c.label}</div>
            <div className="kpi-value d-flex align-items-center gap-2 flex-wrap">
              {c.value}
              {c.badge && <span className={`badge rounded-pill ${c.badge[1]}`}>{c.badge[0]}</span>}
            </div>
            {c.sub && <div className="kpi-sub">{c.sub}</div>}
          </div>
        </div>
      ))}
    </div>
  );
}
