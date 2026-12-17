// CalendarListView — the list companion of the calendar panel (R4-d item 4).
// Rendered beside the CalendarWidget month grid (col-12 col-xl-5 under one
// row). Shows the same derived events as a chronological ASC list with a
// filter segment — This week | This month | Expired | All (default) — plus an
// independent per-site select ("site: all | …"), reusing the navigator's site
// option source semantics (distinct sorted non-empty event sites).
//
// Each row: status dot (blue upcoming / red past) · `site · label` ·
// date-time (en-GB medium+short) · relative "in Nd" / "Nd ago" · trailing
// action — UPCOMING rows only get the "add to calendar" button (item 5);
// past rows render a muted "expired" tag instead (view-only, no .ics).
// `highlight` (Set of event ids, from the navigator Go) accents matching rows.
import { useEffect, useMemo, useState } from 'react';

const DAY = 86_400_000;
const fmtDateTime = epoch => new Date(epoch).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
// item 3 chip/row identity: "site · label"; omit the site half when empty.
const chipText = ev => (ev.site ? `${ev.site} · ${ev.label}` : ev.label);

/** Whole-day distance from today: "in 9d" / "3d ago" / "today". */
function relDays(today, epoch) {
  const d = new Date(epoch);
  d.setHours(0, 0, 0, 0);
  const n = Math.round((d.getTime() - today) / DAY);
  return n > 0 ? `in ${n}d` : n < 0 ? `${-n}d ago` : 'today';
}

const SEGMENTS = [
  ['week', 'This week'],
  ['month', 'This month'],
  ['expired', 'Expired'],
  ['all', 'All']
];

/**
 * @param {Array}  events    derived events (site/label/epoch/id), any order —
 *                           sorted ASC here; the navigator's site/name filter
 *                           has ALREADY been applied upstream
 * @param {number} today     startOfToday() epoch ms
 * @param {boolean} disabled dimmed, no interaction
 * @param {(ev)=>void} onAdd  "add to calendar" action (upcoming rows only)
 * @param {?Set} highlight   navigator Go highlight set (event ids)
 * @param {number} maxHeight scroll region height (≈ calendar height minus chrome)
 */
export default function CalendarListView({ events = [], today, disabled = false, onAdd, highlight, maxHeight = 300 }) {
  const [seg, setSeg] = useState('all');
  const [siteSel, setSiteSel] = useState('');

  // Distinct sorted non-empty event sites (navigator option source semantics).
  const siteOptions = useMemo(
    () => [...new Set(events.map(e => e.site).filter(Boolean))].sort(),
    [events]
  );

  // Upstream (navigator) filtering can remove the selected site — keep the
  // pick while still valid, otherwise fall back to "site: all".
  useEffect(() => {
    if (siteSel && !siteOptions.includes(siteSel)) setSiteSel('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteOptions.join('\u0000')]);

  const sorted = useMemo(() => [...events].sort((a, b) => a.epoch - b.epoch), [events]);

  const siteOk = ev => !siteSel || ev.site === siteSel;

  const segMatch = (s, ev) => {
    if (!siteOk(ev)) return false;
    switch (s) {
      case 'week': // today … next 7 days (inclusive), never past
        return ev.epoch >= today && ev.epoch < today + 7 * DAY;
      case 'month': { // same calendar month as now, future only
        if (ev.epoch < today) return false;
        const d = new Date(ev.epoch);
        const n = new Date();
        return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth();
      }
      case 'expired':
        return ev.epoch < today;
      default:
        return true;
    }
  };

  // Per-segment counts under the current site selection (drives the badge).
  const counts = useMemo(() => {
    const c = {};
    SEGMENTS.forEach(([s]) => { c[s] = sorted.filter(ev => segMatch(s, ev)).length; });
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sorted, siteSel, today]);

  const visible = sorted.filter(ev => segMatch(seg, ev));
  const addStyle = disabled ? { opacity: 0.5, pointerEvents: 'none' } : undefined;

  return (
    // minWidth/maxWidth 0/100%: as a flex item of the col this div's
    // min-width:auto floor (min-content of the nowrap label rows — long AD
    // "site · DisplayName"s measure ~260px+) used to blow the box past the
    // col-xl-5 column and the card. Rows now truncate inside the column.
    <div data-testid="calendar-list" style={{ ...addStyle, minWidth: 0, maxWidth: '100%' }} className="h-100 d-flex flex-column">
      {/* Header: count badge + segment + independent site select */}
      <div className="d-flex flex-wrap align-items-center gap-2 mb-1" style={{ minWidth: 0 }}>
        <span className="small fw-bold" style={{ color: '#343a40' }}>list ({visible.length})</span>
        <span className="btn-group btn-group-sm" role="group" aria-label="List time filter" style={{ flexWrap: 'wrap' }}>
          {SEGMENTS.map(([s, label]) => (
            <button
              key={s}
              type="button"
              className={`btn ${s === seg ? 'btn-primary' : 'btn-outline-secondary'}`}
              disabled={disabled}
              aria-pressed={s === seg}
              onClick={() => setSeg(s)}
              title={
                s === 'week' ? 'Events from today through the next 7 days'
                : s === 'month' ? `Events in ${new Date().toLocaleString('en-GB', { month: 'long', year: 'numeric' })} (future only)`
                : s === 'expired' ? 'Events that have already passed (view-only)'
                : 'Every dated entry in the field'}
            >
              {label} ({counts[s]})
            </button>
          ))}
        </span>
        <select
          className="form-select form-select-sm"
          style={{ width: 'auto', maxWidth: '100%', marginLeft: 'auto', minWidth: 0 }}
          value={siteSel}
          disabled={disabled}
          onChange={e => setSiteSel(e.target.value)}
          aria-label="Filter list by site"
        >
          <option value="">site: all</option>
          {siteOptions.map(s => <option key={s} value={s}>site: {s}</option>)}
        </select>
      </div>

      {/* Scroll region — max-height tracks the calendar so both columns sit level */}
      <div
        className="border rounded flex-grow-1"
        style={{ maxHeight: Math.max(120, maxHeight), overflowY: 'auto', overflowX: 'hidden', minWidth: 0, maxWidth: '100%', background: '#fff' }}
        aria-label="Calendar event list"
      >
        {!visible.length ? (
          <div className="p-3 text-secondary small" role="status">No events match these filters.</div>
        ) : (
          visible.map((ev, i) => {
            const isPast = ev.epoch < today;
            const hl = highlight && highlight.has(ev.id);
            return (
              <div
                key={`${ev.id}-${ev.epoch}`}
                data-cal-row
                className={`d-flex align-items-center gap-2 px-2 py-1 ${i < visible.length - 1 ? 'border-bottom' : ''}`}
                style={{
                  fontSize: 12,
                  minWidth: 0, maxWidth: '100%', overflow: 'hidden',
                  background: hl ? '#eef4ff' : (isPast ? '#fafbfc' : '#fff'),
                  boxShadow: hl ? 'inset 0 0 0 2px #0d6efd' : undefined,
                  opacity: isPast ? 0.75 : 1
                }}
              >
                <span aria-hidden="true" style={{
                  width: 7, height: 7, borderRadius: '50%',
                  background: isPast ? '#dc3545' : '#0d6efd', flex: '0 0 auto'
                }} />
                <span className="text-truncate" style={{ flex: '1 1 auto', minWidth: 0 }}>
                  <span className="fw-bold">{chipText(ev)}</span>
                </span>
                <span style={{ whiteSpace: 'nowrap', color: '#6c757d' }}>
                  {fmtDateTime(ev.epoch)} · {relDays(today, ev.epoch)}
                </span>
                {isPast ? (
                  <span className="badge rounded-pill badge-neutral" title="Already passed — view-only (item 5: no calendar action)">
                    expired
                  </span>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    style={{ fontSize: 11, padding: '1px 8px', whiteSpace: 'nowrap' }}
                    aria-label={`Add to calendar: ${chipText(ev)}`}
                    title={`Add "Update password" to your calendar (.ics)`}
                    onClick={() => onAdd(ev)}
                  >
                    add to calendar
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
