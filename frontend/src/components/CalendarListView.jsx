// CalendarListView — the list companion of the calendar panel (R4-d item 4).
// Rendered beside the CalendarWidget month grid (col-12 col-xl-5 under one
// row). Shows the same derived events as a chronological ASC list with a
// filter segment — This week | This month | Expired | All (default) — plus an
// independent per-site select ("site: all | …"), reusing the navigator's site
// option source semantics (distinct sorted non-empty event sites).
//
// R6-5: the scroll region no longer carries a fixed maxHeight cap — it fills
// its column (flex-grow:1 + min-height:0 under the h-100 flex-column root),
// so the list box is exactly as tall as the calendar column (.row stretch).
// R6-6: `dayFilter` (a 'YYYY-MM-DD' day key picked by clicking a calendar
// day cell) narrows the events BEFORE the list's own segment/site selects
// (pipeline: navigator → dayFilter → list segments); the header shows a
// `day: YYYY-MM-DD ✕` chip while active (✕ → onClearDay).
//
// Each row: status dot (blue upcoming / red past) · `site · label` ·
// date-time (en-GB medium+short) · relative "in Nd" / "Nd ago" · trailing
// action — UPCOMING rows only get the "add to calendar" button (item 5);
// past rows render a muted "expired" tag instead (view-only, no .ics).
// `highlight` (Set of event ids, from the navigator Go) accents matching rows.
import { useEffect, useMemo, useState } from 'react';

const DAY = 86_400_000;
const pad2 = n => String(n).padStart(2, '0');
// Local calendar-day key for an epoch — same shape as the widget's grid day
// keys, so the R6-6 dayFilter matches the clicked cell exactly.
const dayKeyOf = epoch => {
  const d = new Date(epoch);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
};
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
 * @param {?string} dayFilter R6-6 active day key ('YYYY-MM-DD') — only that
 *                            day's events pass to the segment/site filters
 * @param {()=>void} onClearDay R6-6 — clear the active day filter (✕ chip)
 */
export default function CalendarListView({ events = [], today, disabled = false, onAdd, highlight, dayFilter = null, onClearDay }) {
  const [seg, setSeg] = useState('all');
  const [siteSel, setSiteSel] = useState('');

  // R6-6: the day filter sits between the navigator filter (upstream) and
  // the list's own segment/site selects — a site absent from the selected
  // day drops out of the options, and the fallback effect below resets a
  // stale pick (same semantics as the navigator-driven fallback).
  const pool = useMemo(
    () => (dayFilter ? events.filter(ev => dayKeyOf(ev.epoch) === dayFilter) : events),
    [events, dayFilter]
  );

  // Distinct sorted non-empty event sites (navigator option source semantics).
  const siteOptions = useMemo(
    () => [...new Set(pool.map(e => e.site).filter(Boolean))].sort(),
    [pool]
  );

  // Upstream (navigator / day-filter) narrowing can remove the selected
  // site — keep the pick while still valid, otherwise fall back to
  // "site: all".
  useEffect(() => {
    if (siteSel && !siteOptions.includes(siteSel)) setSiteSel('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteOptions.join('\u0000')]);

  const sorted = useMemo(() => [...pool].sort((a, b) => a.epoch - b.epoch), [pool]);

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
      {/* Header: count badge + segment + independent site select + R6-6
          active-day chip (✕ clears the day filter; the navigator Clear does
          too). */}
      <div className="d-flex flex-wrap align-items-center gap-2 mb-1" style={{ minWidth: 0 }}>
        <span className="small fw-bold" style={{ color: '#343a40' }}>list ({visible.length})</span>
        {dayFilter && (
          <span className="chip d-inline-flex align-items-center" style={{ fontSize: 11, padding: '1px 6px' }} title="The list is filtered to this day — click ✕ to clear">
            <span>day: {dayFilter}</span>
            <button
              type="button"
              className="btn btn-link btn-sm"
              style={{ padding: 0, fontSize: 11, lineHeight: 1, marginLeft: 4 }}
              aria-label="Clear day filter"
              disabled={disabled}
              onClick={onClearDay}
            >✕</button>
          </span>
        )}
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

      {/* Scroll region — R6-5: fills the column (flex-grow:1 + minHeight:0;
          the root keeps h-100 d-flex flex-column, the .row columns stretch to
          one shared height and the grid side sets it) — NO fixed maxHeight
          cap. The R5 overflow hardening (minWidth:0 / maxWidth:100% /
          overflowX:hidden; rows truncate inside the column) is unchanged. */}
      <div
        className="border rounded flex-grow-1"
        style={{ minHeight: 0, overflowY: 'auto', overflowX: 'hidden', minWidth: 0, maxWidth: '100%', background: '#fff' }}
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
