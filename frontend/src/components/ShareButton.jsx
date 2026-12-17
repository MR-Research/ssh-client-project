// ShareButton — R4-c (item 13 frontend): the share-link action for a
// recorded run. Props-driven: { runId, variant? } — variant 'sm' (btn-sm)
// for run-list rows and the run-detail header.
//
//   On mount: GET /api/results/:id/share?format=json → { token|null, revoked }
//     • 401 / 404 / 503 / non-success / network failure → render NOTHING.
//       (response-driven: when auth is NOT engaged the endpoint answers 200
//       without a cookie — open-legacy mode — so the button works there too;
//       raw fetch, deliberately NOT api.guardedFetch, so a stale cookie hides
//       the button instead of bouncing the page to /login mid-interaction —
//       the other guarded fetchers on the page perform the redirect.)
//     • no live token (never shared, or revoked) → single button: POST
//       (idempotent mint / re-mint) then copy.
//     • live token → primary "Copy link" + muted two-step "Revoke"
//       ('Revoke' → 'Confirm?' inline state, auto-arms back; no window.confirm).
//
// Copy: origin + '/runs#' + token (the token rides the URL hash — it never
// hits server access logs). navigator.clipboard with a
// document.execCommand('copy') fallback; success flashes an inline
// "Link copied ✓" badge (CSS opacity transition — no alert()).
//
// R7-a — DEFAULT-PLOT SELECTOR (optional): pass `chartOptions` (array of
// { command, field, label }) and the button gains a "Default view" select:
// the FIRST option is always the GENERAL PIE (summary donut — the historical
// default), the rest are the run's (command · field) charts. The pick rides
// the share POST as { defaultChart } and is validated/persisted server-side
// (lib/share.js); public viewers land on that field's chart. With a live
// token, changing the pick UPDATES the token in place (the link never
// changes); without one it is kept for the next mint. Callers without
// chartOptions (run-list rows) render exactly the old UI.
import { useEffect, useRef, useState } from 'react';

const COPIED_FLASH_MS = 1800;
const CONFIRM_ARM_MS = 3000;

const dcKey = dc => (dc ? `${dc.command}\u0000${dc.field}` : '');

export default function ShareButton({ runId, variant = 'sm', chartOptions = null }) {
  const sm = variant === 'sm' ? ' btn-sm' : '';
  const [share, setShare] = useState(null); // { token, revoked } once the GET lands
  const [known, setKnown] = useState(false); // GET answered at all (200)
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // R7-a: the default-plot pick (null → general pie). Seeded from the GET
  // (server-persisted pick) when this instance renders the selector.
  const [def, setDef] = useState(null);
  const [serverPick, setServerPick] = useState(null); // raw GET defaultChart
  const [savedFlash, setSavedFlash] = useState(false);
  const copyTimer = useRef(null);
  const confirmTimer = useRef(null);
  const savedTimer = useRef(null);
  const hasSelector = Array.isArray(chartOptions) && chartOptions.length > 0;

  useEffect(() => {
    let alive = true;
    setShare(null);
    setKnown(false);
    setBusy(false);
    setCopied(false);
    setConfirming(false);
    if (!runId) return undefined;
    setServerPick(null);
    fetch(`/api/results/${encodeURIComponent(runId)}/share?format=json`, { credentials: 'same-origin' })
      .then(r => r.json().catch(() => null).then(j => ({ status: r.status, j })))
      .then(({ status, j }) => {
        if (!alive) return;
        if (status !== 200 || !j || j.success === false) return; // hide (401/404/503)
        setKnown(true);
        setShare({ token: j.token || null, revoked: !!j.revoked });
        setServerPick(j.defaultChart && typeof j.defaultChart === 'object' ? j.defaultChart : null);
      })
      .catch(() => { /* network failure → render nothing */ });
    return () => { alive = false; };
  }, [runId]);

  // R7-a: adopt the server-persisted pick as soon as BOTH it and a matching
  // option list exist (chartOptions may load after the GET resolved).
  useEffect(() => {
    if (!hasSelector || !serverPick) return;
    if (chartOptions.some(o => o.command === serverPick.command && o.field === serverPick.field)) {
      setDef(serverPick);
    }
  }, [hasSelector, serverPick, chartOptions]);

  // Clear transient timers on unmount.
  useEffect(() => () => {
    if (copyTimer.current) clearTimeout(copyTimer.current);
    if (confirmTimer.current) clearTimeout(confirmTimer.current);
    if (savedTimer.current) clearTimeout(savedTimer.current);
  }, []);

  // Two-step revoke: first click arms the confirm state (3 s auto-disarm).
  const armConfirm = () => {
    setConfirming(true);
    if (confirmTimer.current) clearTimeout(confirmTimer.current);
    confirmTimer.current = setTimeout(() => setConfirming(false), CONFIRM_ARM_MS);
  };

  const doRevoke = async () => {
    setConfirming(false);
    setBusy(true);
    try {
      const res = await fetch(`/api/results/${encodeURIComponent(runId)}/share?format=json`, { method: 'DELETE', credentials: 'same-origin' });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j || j.success === false) throw new Error((j && j.message) || `HTTP ${res.status}`);
      setShare({ token: null, revoked: true }); // old link is now dead; Share re-mints
    } catch (e) {
      /* revoke failed — keep the current state; the buttons stay as they were */
    } finally {
      setBusy(false);
    }
  };

  if (!known || !share) return null;

  const link = share.token ? window.location.origin + '/runs#' + share.token : null;

  const flashCopied = () => {
    setCopied(true);
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(false), COPIED_FLASH_MS);
  };

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      flashCopied();
    } catch (e) {
      // Clipboard API unavailable (insecure context / permission) — the
      // legacy selection path.
      const ta = document.createElement('textarea');
      ta.value = link;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
      ta.remove();
      if (ok) flashCopied();
    }
  };

  // R7-a: pick changed — with a live token, persist IMMEDIATELY (same token,
  // in-place update); without one, the pick simply rides the next mint.
  const onPickChange = async (value) => {
    const next = value ? (chartOptions.find(o => dcKey(o) === value) || null) : null;
    setDef(next);
    if (!(share && share.token && !share.revoked)) return; // nothing live to update
    setBusy(true);
    try {
      const res = await fetch(`/api/results/${encodeURIComponent(runId)}/share?format=json`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ defaultChart: next })
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j || j.success === false) throw new Error((j && j.message) || `HTTP ${res.status}`);
      setSavedFlash(true);
      if (savedTimer.current) clearTimeout(savedTimer.current);
      savedTimer.current = setTimeout(() => setSavedFlash(false), COPIED_FLASH_MS);
    } catch (e) {
      /* update failed — the local pick stays; a later Share/mint persists it */
    } finally {
      setBusy(false);
    }
  };

  // No live token → one action: mint (POST is idempotent; re-mints after a
  // revocation) and copy the resulting link. The R7-a pick rides the body
  // ({ defaultChart: null } = the general pie — explicit, so an old pick can
  // never resurrect).
  const ensureAndCopy = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/results/${encodeURIComponent(runId)}/share?format=json`, {
        method: 'POST',
        credentials: 'same-origin',
        ...(hasSelector ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ defaultChart: def }) } : {})
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j || j.success === false || !j.token) throw new Error((j && j.message) || `HTTP ${res.status}`);
      setShare({ token: j.token, revoked: false });
      try {
        await navigator.clipboard.writeText(window.location.origin + '/runs#' + j.token);
        flashCopied();
      } catch (e) {
        /* clipboard unavailable — the token is now live; Copy link re-tries */
      }
    } catch (e) {
      /* mint failed — state unchanged, button stays actionable */
    } finally {
      setBusy(false);
    }
  };

  return (
    <span
      className="d-inline-flex align-items-center gap-1"
      onClick={e => e.stopPropagation()} // row click (View) must not fire
    >
      {hasSelector && (
        <label className="d-inline-flex align-items-center gap-1 small" style={{ color: '#6c757d' }}>
          default view
          <select
            className="form-select form-select-sm"
            style={{ width: 'auto', maxWidth: 260 }}
            value={dcKey(def)}
            disabled={busy}
            onChange={e => onPickChange(e.target.value)}
            aria-label="Default chart shown when this share link is opened"
            title="Which chart public viewers land on — the general pie is the default"
            data-testid="share-default-chart"
          >
            <option value="">General pie chart (default)</option>
            {chartOptions.map(o => <option key={dcKey(o)} value={dcKey(o)}>{o.label}</option>)}
          </select>
        </label>
      )}
      <span
        aria-hidden={!savedFlash}
        className="small"
        style={{ color: '#146c43', opacity: savedFlash ? 1 : 0, transition: `opacity ${COPIED_FLASH_MS / 2}ms ease`, whiteSpace: 'nowrap' }}
      >
        Default saved ✓
      </span>
      {share.token && !share.revoked ? (
        <>
          <button type="button" className={`btn btn-outline-primary${sm}`} disabled={busy}
            onClick={copy} aria-label="Copy the public share link to this run">
            Copy link
          </button>
          <button type="button"
            className={`btn btn-link text-decoration-none text-danger small${sm}`}
            disabled={busy}
            onClick={() => (confirming ? doRevoke() : armConfirm())}
            aria-label={confirming ? 'Confirm: revoke the public share link' : 'Revoke the public share link'}
            title={confirming ? 'Click again to revoke — the shared link will stop working' : 'Revoke the public share link'}
          >
            {confirming ? 'Confirm?' : 'Revoke'}
          </button>
        </>
      ) : (
        <button type="button" className={`btn btn-outline-primary${sm}`} disabled={busy}
          onClick={ensureAndCopy} aria-label="Create and copy the public share link for this run">
          {share.revoked ? 'Re-share' : 'Share'}
        </button>
      )}
      <span
        aria-hidden={!copied}
        className="small"
        style={{ color: '#146c43', opacity: copied ? 1 : 0, transition: `opacity ${COPIED_FLASH_MS / 2}ms ease`, whiteSpace: 'nowrap' }}
      >
        Link copied ✓
      </span>
    </span>
  );
}
