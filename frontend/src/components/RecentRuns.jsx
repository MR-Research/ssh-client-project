// RecentRuns — bottom row of the main dashboard (wireframe 01): a compact
// recent-runs table (GET /results, newest first, linking into the hash-routed
// /runs#run/<id> detail) and the Quick Actions card. "Run All Servers" pokes
// the RunConsole island via a custom event; "Refresh" refetches local data and
// notifies the other dashboard islands ('dashboard:refresh').
import { useEffect, useState } from 'react';
import { listRuns } from '../lib/api';
import OsPie from './OsPie.jsx';

const durationOf = r => {
  if (!r.startedAt || !r.finishedAt) return '—';
  return `${((new Date(r.finishedAt) - new Date(r.startedAt)) / 1000).toFixed(1)} s`;
};

/** Distinct commands a run covered: manifest query.commandName ('all' → "all"),
 *  plus any per-result commands observed in the run's rows (mixed runs). */
const commandsOf = r => {
  const names = new Set();
  (r.query?.commandNames || (r.query?.commandName ? [r.query.commandName] : [])).forEach(n => names.add(n));
  (r.rows || []).forEach(x => { if (x?.command) names.add(x.command); });
  if (!names.size) return 'all';
  const list = [...names];
  return list.length === 1 ? (list[0] === 'all' ? 'all' : list[0]) : `all (${list.filter(n => n !== 'all').join(', ')})`;
};

export default function RecentRuns() {
  const [runs, setRuns] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    const load = () => {
      listRuns(5)
        .then(r => alive && (setRuns(r.runs || []), setError(null)))
        .catch(e => alive && (setError(String(e?.message || e)), setRuns([])));
    };
    load();
    window.addEventListener('dashboard:refresh', load);
    return () => {
      alive = false;
      window.removeEventListener('dashboard:refresh', load);
    };
  }, []);

  const onQuickRun = () => window.dispatchEvent(new CustomEvent('dashboard:quick-run', { detail: { scope: { type: 'all' } } }));
  const onRefresh = () => {
    // Dispatch only — the dashboard:refresh listener above re-fetches once.
    window.dispatchEvent(new CustomEvent('dashboard:refresh'));
  };

  return (
    <div className="row g-3">
      <div className="col-lg-7">
        <div className="dash-card h-100">
          <div className="dash-card-head">
            <span className="dash-card-title">Recent Runs</span>
            <span className="dash-card-meta">GET /api/results · newest first</span>
          </div>
          <div className="px-3 pb-3">
            {error && <div className="alert alert-danger py-2 small" role="alert">Run history unavailable: {error}</div>}
            {!error && runs === null && <div className="text-secondary small">Loading run history…</div>}
            {!error && runs !== null && runs.length === 0 && (
              <div className="text-secondary small">No runs recorded yet — runs appear here once the console executes something.</div>
            )}
            {runs && runs.length > 0 && (
              <div className="table-responsive">
                <table className="table table-sm align-middle server-table" aria-label="Recent runs">
                  <thead>
                    <tr>
                      <th scope="col">Started</th>
                      <th scope="col">Run</th>
                      <th scope="col">Commands</th>
                      <th scope="col">Servers</th>
                      <th scope="col">Result</th>
                      <th scope="col">Duration</th>
                      <th scope="col">
                        <span className="visually-hidden">Open</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.map(r => (
                      <tr key={r.id}>
                        <td>{r.startedAt ? new Date(r.startedAt).toLocaleString() : '—'}</td>
                        <td className="font-monospace">{r.id.slice(-14)}</td>
                        <td className="text-nowrap">{commandsOf(r)}</td>
                        <td>{r.received}/{r.expected}</td>
                        <td>
                          {r.succeeded > 0 && <span className="badge badge-ok rounded-pill">{r.succeeded} ok</span>}{' '}
                          {r.failed > 0
                            ? <span className="badge badge-fail rounded-pill">{r.failed} fail</span>
                            : <span className="badge badge-neutral rounded-pill">0 fail</span>}
                        </td>
                        <td>{durationOf(r)}</td>
                        <td>
                          <a className="small fw-bold" href={`/runs#run/${r.id}`}>View →</a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="col-lg-5">
        {/* Round 3: Quick Actions + Servers by OS split 50/50 (stacked <lg). */}
        <div className="row g-3 h-100">
          <div className="col-12 col-lg-6">
        <div className="dash-card h-100">
          <div className="dash-card-head">
            <span className="dash-card-title">Quick Actions</span>
            <span className="dash-card-meta">read-only dashboard — actions only start &amp; view runs</span>
          </div>
          <div className="px-3 pb-3 d-flex flex-column gap-2">
            <button type="button" className="btn btn-primary" onClick={onQuickRun}>
              ▶ Run All Servers
            </button>
            <div className="small text-secondary">Starts a live run of every saved command against all servers (run console below).</div>
            <a className="btn btn-outline-secondary" href="/runs">
              🕘 View Past Runs
            </a>
            <div className="small text-secondary">Opens the run history and hash-routed run detail (/runs#run/&lt;id&gt;).</div>
            <button type="button" className="btn btn-outline-secondary" onClick={onRefresh}>
              ↻ Refresh
            </button>
            <div className="small text-secondary">Refetches discovery and recent runs across all dashboard panels.</div>
          </div>
        </div>
          </div>
          <div className="col-12 col-lg-6">
            <OsPie />
          </div>
        </div>
      </div>
    </div>
  );
}
