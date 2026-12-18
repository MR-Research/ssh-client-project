// RunList — wireframe 03 Panel A: the shared past-runs table.
// Columns: Run ID (mono) / Started / Scope / Command / Servers expected+
// received / Success+Fail badges / Duration / View. Client-side filters
// (command, site via endpoint heuristic, date range) with Apply/Clear per the
// wireframe, simple pagination (20 per page + Load more). (R6-4: the retention meta was removed.)
// Hides itself while a #run/<id> hash route is open (RunDetail takes over).
import { useEffect, useState } from 'react';
import { listRuns } from '../lib/api';
import { useRunHash, parseShareToken } from '../lib/use-hash-route';
import ShareButton from './ShareButton.jsx';

const PAGE = 20;
const RETENTION_CAP = 200; // backend prunes beyond 200 runs / 7 days

const siteOf = endpoint => {
  const m = String(endpoint || '').match(/^\/sites\/site\/([^/?]+)/);
  return m ? `Site ${m[1]}` : 'All sites';
};
const commandOf = r => r.query?.commandName || 'all';
const durationOf = r => {
  if (!r.startedAt || !r.finishedAt) return '—';
  return `${((new Date(r.finishedAt) - new Date(r.startedAt)) / 1000).toFixed(1)} s`;
};

const EMPTY = { command: '', site: '', from: '', to: '' };

export default function RunList() {
  const { runId, shareToken, openRun } = useRunHash();
  const [runs, setRuns] = useState(null);
  const [error, setError] = useState(null);
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState(EMPTY);
  const [applied, setApplied] = useState(EMPTY);

  useEffect(() => {
    // R4-c: a share-token hash renders the PUBLIC run view (RunDetail) — the
    // cookie-gated history fetch would 401 for an anonymous viewer, so skip
    // it while the share route is open. `parseShareToken()` covers the first
    // run of this effect (the hook's shareToken syncs one tick later — see
    // use-hash-route): the fetch must not fire in that window either.
    if (shareToken || parseShareToken()) {
      setRuns(null);
      setError(null);
      return undefined;
    }
    let alive = true;
    listRuns(RETENTION_CAP)
      .then(r => alive && (setRuns(r.runs || []), setError(null)))
      .catch(e => alive && (setError(String(e?.message || e)), setRuns([])));
    return () => { alive = false; };
  }, [shareToken]);

  // Reset to first page whenever filters change
  useEffect(() => { setPage(1); }, [applied]);

  // RunDetail panel is open (stored OR public share route).
  if (runId || shareToken) return null;

  const all = runs || [];
  const commandOptions = [...new Set(all.map(commandOf))];
  const siteOptions = [...new Set(all.map(r => siteOf(r.endpoint)))];

  const filtered = all.filter(r =>
    (!applied.command || commandOf(r) === applied.command) &&
    (!applied.site || siteOf(r.endpoint) === applied.site) &&
    (!applied.from || r.startedAt >= applied.from) &&
    (!applied.to || r.startedAt <= `${applied.to}T23:59:59.999Z`)
  );

  const dirty = JSON.stringify(draft) !== JSON.stringify(applied);

  // Real pagination over the filtered set (20 per page)
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const pageSafe = Math.min(page, pages);
  const pageItems = filtered.slice((pageSafe - 1) * PAGE, pageSafe * PAGE);

  return (
    <div className="dash-card">
      <div className="dash-card-head">
        <span className="dash-card-title">Run History</span>
        <span className="dash-card-meta">GET /api/results · recorded by the backend for every run</span>
      </div>
      <div className="px-3 pb-3">
        {/* Filter row (wireframe 03 Panel A) */}
        <div className="row g-2 align-items-end mb-3">
          <div className="col-6 col-md-3">
            <label className="form-label small mb-1" htmlFor="rl-cmd">Command</label>
            <select id="rl-cmd" className="form-select form-select-sm" value={draft.command}
              onChange={e => setDraft(d => ({ ...d, command: e.target.value }))}>
              <option value="">All commands</option>
              {commandOptions.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div className="col-6 col-md-3">
            <label className="form-label small mb-1" htmlFor="rl-site">Site</label>
            <select id="rl-site" className="form-select form-select-sm" value={draft.site}
              onChange={e => setDraft(d => ({ ...d, site: e.target.value }))}>
              <option value="">All sites</option>
              {siteOptions.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div className="col-6 col-md-2">
            <label className="form-label small mb-1" htmlFor="rl-from">Date from</label>
            <input id="rl-from" type="date" className="form-control form-control-sm" value={draft.from}
              onChange={e => setDraft(d => ({ ...d, from: e.target.value }))} />
          </div>
          <div className="col-6 col-md-2">
            <label className="form-label small mb-1" htmlFor="rl-to">Date to</label>
            <input id="rl-to" type="date" className="form-control form-control-sm" value={draft.to}
              onChange={e => setDraft(d => ({ ...d, to: e.target.value }))} />
          </div>
          <div className="col-12 col-md-2 d-flex gap-2">
            <button type="button" className="btn btn-primary btn-sm flex-grow-1" disabled={!dirty} onClick={() => setApplied(draft)}>
              Apply
            </button>
            <button type="button" className="btn btn-outline-secondary btn-sm" disabled={!dirty}
              onClick={() => { setDraft(EMPTY); setApplied(EMPTY); }}>
              Clear
            </button>
          </div>
        </div>

        {error && <div className="alert alert-danger py-2 small" role="alert">Run history unavailable: {error}</div>}
        {!error && runs === null && <div className="text-secondary small">Loading run history…</div>}
        {!error && runs !== null && filtered.length === 0 && (
          <div className="text-secondary small">
            {all.length === 0
              ? 'No runs recorded yet — every console/backend run is persisted and will appear here.'
              : 'No runs match the current filters.'}
          </div>
        )}

        {filtered.length > 0 && (
          <div className="table-responsive">
            <table className="table align-middle server-table" aria-label="Past runs">
              <thead>
                <tr>
                  <th scope="col">Run ID</th>
                  <th scope="col">Started</th>
                  <th scope="col">Scope</th>
                  <th scope="col">Command</th>
                  <th scope="col">Servers</th>
                  <th scope="col">Success / Fail</th>
                  <th scope="col">Duration</th>
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map(r => (
                  <tr key={r.id}>
                    <td className="font-monospace" style={{ fontSize: 11 }}>{r.id}</td>
                    <td>{r.startedAt ? new Date(r.startedAt).toLocaleString() : '—'}</td>
                    <td>{siteOf(r.endpoint)}</td>
                    <td>{commandOf(r)}</td>
                    <td>{r.received}/{r.expected}</td>
                    <td>
                      {r.succeeded > 0 && <span className="badge badge-ok rounded-pill">{r.succeeded} ok</span>}{' '}
                      {r.failed > 0
                        ? <span className="badge badge-fail rounded-pill">{r.failed} fail</span>
                        : <span className="badge badge-neutral rounded-pill">0 fail</span>}
                    </td>
                    <td>{durationOf(r)}</td>
                    <td>
                      <div className="d-flex align-items-center gap-1" onClick={e => e.stopPropagation()}>
                        <button type="button" className="btn btn-outline-primary btn-sm" onClick={() => openRun(r.id)}>
                          View
                        </button>
                        {/* R4-c: per-row share action (hides itself on 401/404/503) */}
                        <ShareButton runId={r.id} variant="sm" />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination footer */}
        <div className="d-flex flex-wrap align-items-center gap-2 mt-2 pt-2 border-top" style={{ borderColor: '#dee2e6' }}>
          <span className="small" style={{ color: '#6c757d' }}>
            showing {filtered.length === 0 ? 0 : (pageSafe - 1) * PAGE + 1}–{Math.min(pageSafe * PAGE, filtered.length)} of {filtered.length} run(s)
            {applied.command || applied.site || applied.from || applied.to ? ' (filtered)' : ''}
            {/* R6-4: the retention fragment removed; RETENTION_CAP stays —
                it still caps the listRuns(RETENTION_CAP) fetch above. */}
          </span>
          <div className="ms-auto d-flex gap-1">
            <button type="button" className="btn btn-outline-secondary btn-sm" disabled={pageSafe <= 1}
              onClick={() => setPage(p => Math.max(1, p - 1))}>« Prev</button>
            <span className="badge badge-neutral rounded-pill align-self-center">page {pageSafe} / {pages}</span>
            <button
              type="button"
              className="btn btn-outline-secondary btn-sm"
              disabled={pageSafe >= pages}
              onClick={() => setPage(p => Math.min(pages, p + 1))}
            >
              Next »
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
