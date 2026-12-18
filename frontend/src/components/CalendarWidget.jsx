// CalendarWidget — schema-driven calendar renderer (chart_type 'calendar').
// Follows the same widget conventions as the ChartHost renderers: it is
// selected PER FIELD via the C2 resolution (field chart_type → command →
// 'barplot'), mounts fresh per (field, command) via a keyed remount, dimms
// when `disabled`, and reads the schema-typed values from rows[].metrics.
//
// R4-d (Round-4 items 2–5): the widget is now a CALENDAR PANEL:
//   • person navigator toolbar (item 2) — Site + DisplayName selects (name
//     options filtered by the chosen site) with Go / Clear. The selects are a
//     real VIEW FILTER: non-matching events disappear from grid + list; Go
//     additionally jumps the month cursor to the earliest match and highlights
//     the matching entries (accent ring + scroll-into-view); Clear resets the
//     selects and the highlight (calendar keeps its current month).
//   • event identity (item 3) — every entry derives `{ epoch, label, site }`
//     from the display row (row.label = DisplayName/UserName fallback for
//     expanded array json_responses; row.site = site name); chips read
//     `site · label` (site half omitted when empty).
//   • CalendarListView (item 4) — chronological list beside the month grid
//     (col-12 col-xl-7 grid / col-12 col-xl-5 list) with This week |
//     This month | Expired | All segment + per-site select.
//   • upcoming-only actions (item 5) — past entries render as muted
//     non-button chips / action-less rows; only upcoming entries carry the
//     "Add to calendar" .ics export (title "Update password", lib/ics.js).
//
// R6-5 (height parity): the list column's scroll region has no fixed
// maxHeight cap — it fills the column (flex-grow:1). The R6-5 stretch-only
// parity ONLY holds while the grid column is the taller side: with large
// event counts the list's intrinsic height wins and drags the row (and the
// whole panel) out of proportion. Fix: the grid column's height is MEASURED
// (ResizeObserver, resize fallback) and pinned onto the list column as an
// explicit height — a definite height lets the scroll region resolve and
// scroll INTERNALLY instead of growing the panel. `bodyH` remains only as
// the grid's minHeight.
// R6-6 (day-cell cap + click-to-filter): day cells keep minHeight:74 and
// gain maxHeight:112 + overflow:hidden; a day with more chips than fit
// shows its last visible slot as a non-interactive "+N more" marker. Cells
// with ≥1 event are clickable/keyboard-focusable (role=button, Enter/Space)
// and set dayFilter — the list then shows ONLY that day's events
// (pipeline: navigator → dayFilter → list segment/site selects); the
// active day renders an accent ring on the cell + a `day: YYYY-MM-DD ✕`
// chip in the list header. The navigator Clear clears dayFilter too;
// month navigation does NOT; re-clicking the same cell toggles it off.
//
// Colour coding mirrors the ops semantics used across the dashboard:
//   future entries → primary blue · today → warning ring · past → danger.
import { useEffect, useMemo, useRef, useState } from 'react';
import { downloadIcs } from '../lib/ics';
import { foldNameKey } from '../lib/calendar-names.js';
import CalendarListView from './CalendarListView.jsx';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

const pad = n => String(n).padStart(2, '0');
const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
const fmtDateTime = epoch => new Date(epoch).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

/**
 * Parse a schema value (datetime "YYYY-MM-DD HH:mm:ss" / ISO, date
 * "YYYY-MM-DD", epoch s/ms) into local epoch ms. null when unparseable —
 * error strings like "User not found or error: …" and "Unknown"/"Never"
 * simply drop off the calendar.
 */
function parseDateValue(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v > 1e12 ? v : v * 1000;
  const s = String(v).trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)).getTime();
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]).getTime();
  const t = Date.parse(s);
  return isNaN(t) ? null : t;
}

const hhmm = epoch => {
  const d = new Date(epoch);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

// R6-6 day-cell cap metrics: a chip row is 15px (10px font @ line-height 1.5)
// + 4px mb-1 = 37px per slot (MEASURED in-browser: chip row 33px + margin —
// the original 19px estimate was wrong and clipped the marker 34px below the
// cap); the cell chrome is p-1 (8px) + 2×1px border + the 15px date row
// (measured) = 25px. Slots that fit in the 112px cap:
// floor((112 − 25) / 37) = 2 → a day with >2 events shows the first chip and
// the last visible slot becomes the non-interactive "+N more" marker.
const CELL_MAX_H = 112;
const CHIP_SLOT_H = 37;
const CELL_CHROME_H = 8 + 2 + 15;
const DAY_FIT = Math.max(1, Math.floor((CELL_MAX_H - CELL_CHROME_H) / CHIP_SLOT_H));

// item 3: chip/row identity — `site · label`; omit the site half when it is
// empty (label always has a fallback, so both-empty degenerates to the label).
const chipText = ev => (ev.site ? `${ev.site} · ${ev.label}` : ev.label);

export default function CalendarWidget({ rows = [], field = '', height = 300, disabled = false }) {
  // Item 3: derive every parseable entry ONCE, with its identity. `id` is the
  // row index in the source row array — stable across the navigator filtering
  // that only REMOVES events (used for the Go highlight set).
  const events = useMemo(() => {
    const out = [];
    rows.forEach((r, i) => {
      const raw = r.metrics ? r.metrics[field] : r[field];
      const epoch = parseDateValue(raw);
      if (epoch == null) return;
      const label = r.label || r.serverId || r.host || r.DisplayName || r.UserName || `row ${i + 1}`;
      const site = r.site || '';
      // Stable identity across live updates: content key, not row position
      // (row order shifts as streaming results append/replace).
      out.push({ id: `${site}\u0000${label}\u0000${epoch}`, epoch, label, site, raw });
    });
    out.sort((a, b) => a.epoch - b.epoch);
    return out;
  }, [rows, field]);

  const today = startOfToday();
  const first = events.length ? new Date(events[0].epoch) : new Date();

  // Month cursor — initialised on mount (ChartHost remounts per field via
  // key), so switching fields re-anchors the calendar on its first event.
  const [cursor, setCursor] = useState(() => new Date(first.getFullYear(), first.getMonth(), 1));

  // ── Item 2: person navigator (site + display name; a real view filter) ──
  const [siteSel, setSiteSel] = useState('');
  const [nameSel, setNameSel] = useState('');
  const [highlight, setHighlight] = useState(null); // Set of event ids, or null
  // R6-6: active day filter (a grid day key 'YYYY-MM-DD', or null). Set by
  // clicking / Enter-Space on a cell that has ≥1 event; re-clicking the same
  // cell toggles it off. Month navigation deliberately does NOT clear it;
  // the navigator Clear and the list's `day:` chip ✕ do.
  const [dayFilter, setDayFilter] = useState(null);

  // Distinct sorted non-empty row sites (only sites present in dated events —
  // undated rows never render, so they would offer an unmatchable option).
  const siteOptions = useMemo(
    () => [...new Set(events.map(e => e.site).filter(Boolean))].sort(),
    [events]
  );
  // Name options follow the site facet: choosing a site restricts the names
  // to that site; "All sites" offers every distinct label. ACCENT GROUPING
  // (R6): spellings that match exactly except for accents ("José Silva" vs
  // "Jose Silva") collapse to ONE option — the first-seen raw spelling is
  // the representative; filtering matches every accent variant (below).
  const nameOptions = useMemo(() => {
    const pool = siteSel ? events.filter(e => e.site === siteSel) : events;
    const byKey = new Map();
    for (const e of pool) {
      if (!e.label) continue;
      const k = foldNameKey(e.label);
      if (k && !byKey.has(k)) byKey.set(k, e.label);
    }
    return [...byKey.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([, label]) => label);
  }, [events, siteSel]);

  // Site change drops the name pick when it no longer exists under it
  // (keep it otherwise — e.g. a name present in several sites).
  useEffect(() => {
    if (nameSel && !nameOptions.includes(nameSel)) setNameSel('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nameOptions.join('\u0000')]);

  // The applied view filter — non-matching events disappear from grid + list.
  // Name comparison is ACCENT-FOLDED: picking "Jose …" also shows every
  // spelling of that name that differs only by diacritics (R6 grouping).
  const effName = nameSel && nameOptions.includes(nameSel) ? nameSel : '';
  const filtered = useMemo(
    () => events.filter(ev => {
      if (siteSel && ev.site !== siteSel) return false;
      if (effName && foldNameKey(ev.label) !== foldNameKey(effName)) return false;
      return true;
    }),
    [events, siteSel, effName]
  );

  // R6-6: the list view is the day-filtered view — navigator → dayFilter →
  // (list's own segment/site selects inside CalendarListView). The month
  // grid keeps the navigator-filtered month as before.
  const listEvents = useMemo(
    () => (dayFilter ? filtered.filter(ev => dayKey(new Date(ev.epoch)) === dayFilter) : filtered),
    [filtered, dayFilter]
  );

  // Go: jump the month cursor to the earliest matching entry and highlight
  // the matches (accent ring on chip/row).
  const onGo = () => {
    if (!siteSel && !effName) return;
    if (filtered.length) {
      const d = new Date(filtered[0].epoch);
      setCursor(new Date(d.getFullYear(), d.getMonth(), 1));
    }
    setHighlight(new Set(filtered.map(e => e.id)));
  };
  // Clear: reset selects + highlight + R6-6 day filter; the calendar KEEPS
  // its current month (a "first event" chip remains available for
  // re-anchoring).
  const onClear = () => { setSiteSel(''); setNameSel(''); setHighlight(null); setDayFilter(null); };

  // R6-5 (large-list fix): measure the month-grid column and pin the list
  // column to it. ResizeObserver tracks month navigation / cell-cap changes;
  // window-resize is the no-RO fallback. No feedback loop: the list column's
  // height never influences the grid column's.
  const gridColRef = useRef(null);
  const [gridColH, setGridColH] = useState(0);
  useEffect(() => {
    const el = gridColRef.current;
    if (!el) return undefined;
    const measure = () => {
      // INTRINSIC height, not the (flex-stretched) column rect: at xl the
      // column is a stretched flex item, so its own height reflects the ROW
      // — which the list column can inflate before this effect pins anything
      // (measuring the rect locked in the disproportion). The intrinsic
      // stack = column top → bottom of its last child (the day grid); the
      // column carries no vertical padding (Bootstrap gutters are x-only).
      const kids = el.children;
      const last = kids && kids.length ? kids[kids.length - 1] : null;
      const top = el.getBoundingClientRect().top;
      const h = last ? Math.round(last.getBoundingClientRect().bottom - top) : 0;
      if (h > 0) setGridColH(h);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // First highlighted chip scrolls into view after Go (and after any reflow
  // the cursor jump causes).
  const rootRef = useRef(null);
  useEffect(() => {
    if (!highlight || !highlight.size) return;
    const el = rootRef.current && rootRef.current.querySelector('[data-cal-hl="1"]');
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [highlight, cursor]);

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const gridStart = new Date(year, month, 1);
  gridStart.setDate(1 - gridStart.getDay()); // walk back to the Sunday

  // Day grouping of the FILTERED view (grid + list see the same events).
  const byDay = new Map();
  filtered.forEach(ev => {
    const k = dayKey(new Date(ev.epoch));
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(ev);
  });

  const cells = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    return { d, inMonth: d.getMonth() === month, key: dayKey(d) };
  });

  const step = delta => setCursor(new Date(year, month + delta, 1));
  const jumpToday = () => {
    const n = new Date();
    setCursor(new Date(n.getFullYear(), n.getMonth(), 1));
  };
  const jumpFirst = () => setCursor(new Date(first.getFullYear(), first.getMonth(), 1));

  // Item 6: .ics machinery (lib/ics.js) — title "Update password", one event.
  const addEvent = ev => {
    const fmt = fmtDateTime(ev.epoch);
    downloadIcs({
      title: 'Update password',
      startEpoch: ev.epoch,
      durationMin: 60,
      description: `${field} — ${fmt} (${ev.label}) — ssh ops dashboard calendar export`
    });
  };

  // Summary strip — counts reflect the (possibly navigator-filtered) view.
  const futureCount = filtered.filter(e => e.epoch >= today).length;
  const pastCount = filtered.length - futureCount;
  const latest = filtered.length ? new Date(filtered[filtered.length - 1].epoch) : null;

  const addStyle = disabled ? { opacity: 0.5, pointerEvents: 'none' } : undefined;
  const bodyH = Math.max(180, height - 90);

  return (
    <div ref={rootRef} style={addStyle} data-testid="calendar-widget">
      {/* Person navigator toolbar (item 2) — one responsive row above the grid. */}
      <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
        <select
          className="form-select form-select-sm"
          style={{ width: 'auto' }}
          value={siteSel}
          disabled={disabled}
          onChange={e => setSiteSel(e.target.value)}
          aria-label="Filter by site"
        >
          <option value="">All sites</option>
          {siteOptions.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <select
          className="form-select form-select-sm"
          style={{ width: 'auto' }}
          value={effName}
          disabled={disabled}
          onChange={e => setNameSel(e.target.value)}
          aria-label="Filter by name"
        >
          <option value="">All names</option>
          {nameOptions.map(n => <option key={n} value={n}>{n}</option>)}
        </select>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={disabled || (!siteSel && !effName)}
          onClick={onGo}
          aria-label="Go to selection"
          title="Filter to these entries, jump the month to the earliest match and highlight them"
        >
          Go
        </button>
        <button
          type="button"
          className="btn btn-outline-secondary btn-sm"
          disabled={disabled || (!siteSel && !effName && !highlight && !dayFilter)}
          onClick={onClear}
          aria-label="Clear selection"
          title="Reset the site/name selects, the highlight and the day filter (keeps the current month)"
        >
          Clear
        </button>
        <span className="small ms-auto" style={{ color: '#6c757d' }}>
          {filtered.length
            ? `${filtered.length} entr${filtered.length === 1 ? 'y' : 'ies'} · ${futureCount} upcoming · ${pastCount} passed` +
              (latest ? ` · latest ${dayKey(latest)}` : '')
            : 'no parseable dates in this field'}
        </span>
      </div>

      {/* Item 4: two-column panel — month grid | chronological list view. */}
      <div className="row g-2">
        <div className="col-12 col-xl-7" ref={gridColRef}>
          {/* Toolbar: month nav chips — mirrors the plot-type chip row. */}
          <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
            <button type="button" className="chip" onClick={() => step(-1)} aria-label="Previous month">‹</button>
            <span className="small fw-bold" style={{ color: '#343a40', minWidth: 140, textAlign: 'center' }}>
              {MONTHS[month]} {year}
            </span>
            <button type="button" className="chip" onClick={() => step(1)} aria-label="Next month">›</button>
            <button type="button" className="chip" onClick={jumpToday}>today</button>
            {events.length > 0 && (
              <button type="button" className="chip" onClick={jumpFirst} title="Jump to the first scheduled entry">
                first · {dayKey(first).slice(0, 10)}
              </button>
            )}
          </div>

          {/* Weekday header */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 2 }}>
            {WEEKDAYS.map(w => (
              <div key={w} className="small text-center fw-bold pb-1" style={{ color: '#6c757d', fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.4 }}>
                {w}
              </div>
            ))}
          </div>

          {/* Day grid — CSS grid keeps chip flow simple; calendar is naturally
              taller than a fixed chart, so height flows around `height` as a min. */}
          <div data-testid="calendar-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 2, minHeight: bodyH }}>
            {cells.map(({ d, inMonth, key }) => {
              const isToday = dayKey(d) === dayKey(new Date());
              const dayEvents = byDay.get(key) || [];
              const anyPast = dayEvents.length > 0 && dayEvents[dayEvents.length - 1].epoch < today;
              // R6-6: beyond DAY_FIT slots the cell caps at 112px — render
              // the first DAY_FIT-1 chips, then a non-interactive "+N more"
              // marker in the last visible slot (overflow:hidden clips the
              // rest; the full day still shows in the list when the cell is
              // selected).
              const overflow = dayEvents.length > DAY_FIT;
              const shown = overflow ? dayEvents.slice(0, DAY_FIT - 1) : dayEvents;
              const moreN = overflow ? dayEvents.length - (DAY_FIT - 1) : 0;
              // R6-6: cells with events are button-like (click OR Enter/
              // Space toggles the day filter; re-click toggles off); empty
              // cells stay inert.
              const clickable = dayEvents.length > 0;
              const toggleDay = () => setDayFilter(f => (f === key ? null : key));
              return (
                <div
                  key={key}
                  className="border rounded p-1"
                  data-cal-day={key}
                  role={clickable ? 'button' : undefined}
                  tabIndex={clickable && !disabled ? 0 : undefined}
                  aria-pressed={clickable ? dayFilter === key : undefined}
                  onClick={clickable ? toggleDay : undefined}
                  onKeyDown={clickable ? e => {
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleDay(); }
                  } : undefined}
                  style={{
                    minHeight: 74,
                    maxHeight: CELL_MAX_H,
                    overflow: 'hidden',
                    background: inMonth ? '#ffffff' : '#f8f9fa',
                    borderColor: isToday ? '#ffc107' : '#dee2e6',
                    borderWidth: isToday ? 2 : 1,
                    opacity: inMonth ? 1 : 0.55,
                    // R6-6 active-day ring — same accent language as the
                    // navigator Go highlight (0 0 0 2px primary).
                    boxShadow: dayFilter === key ? '0 0 0 2px #0d6efd' : undefined,
                    cursor: clickable ? 'pointer' : 'default'
                  }}
                  aria-label={`${key}${dayEvents.length ? `, ${dayEvents.length} scheduled entr${dayEvents.length === 1 ? 'y' : 'ies'}` : ''}${clickable ? ' — activate to filter the list to this day' : ''}`}
                >
                  <div className="d-flex justify-content-end">
                    <span style={{
                      fontSize: 10, fontWeight: 700,
                      color: isToday ? '#b06f00' : (inMonth ? '#495057' : '#adb5bd')
                    }}>{d.getDate()}</span>
                  </div>
                  {shown.map((ev, i) => { // R6 reviewer H-1: the capped slice (NOT all dayEvents) — the '+N more' marker below is only reachable when the grid renders `shown`.
                    // Item 5: past ⇔ epoch < startOfToday() — past entries are
                    // view-only (muted chip, red dot, no 📅+, not clickable);
                    // upcoming entries keep the .ics "Add to calendar" action.
                    const isPast = ev.epoch < today;
                    const dot = isPast ? '#dc3545' : '#0d6efd';
                    const fmt = fmtDateTime(ev.epoch);
                    const hl = highlight && highlight.has(ev.id);
                    const inner = (
                      <>
                        <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: '50%', background: dot, flex: '0 0 auto' }} />
                        <span className="text-truncate" style={{ flex: '1 1 auto' }}>
                          <span className="fw-bold">{hhmm(ev.epoch)}</span> {chipText(ev)}
                        </span>
                        {!isPast && <span aria-hidden="true" style={{ fontSize: 11, opacity: anyPast ? 0.7 : 1 }}>📅+</span>}
                      </>
                    );
                    const chipStyle = {
                      fontSize: 10, lineHeight: 1.5,
                      background: isPast ? '#f8f9fa' : '#eef4ff',
                      color: isPast ? '#6c757d' : '#343a40',
                      cursor: isPast ? 'default' : 'pointer',
                      boxShadow: hl ? '0 0 0 2px #0d6efd' : undefined
                    };
                    return isPast ? (
                      <div
                        key={`${key}-${i}`}
                        className="w-100 text-start border-0 rounded px-1 py-0 mb-1 d-flex align-items-center gap-1"
                        style={chipStyle}
                        data-cal-hl={hl ? '1' : undefined}
                        aria-disabled="true"
                        title={`${field}: ${fmt} — expired (passed) — no calendar action`}
                      >
                        {inner}
                      </div>
                    ) : (
                      <button
                        key={`${key}-${i}`}
                        type="button"
                        className="w-100 text-start border-0 rounded px-1 py-0 mb-1 d-flex align-items-center gap-1"
                        style={chipStyle}
                        data-cal-hl={hl ? '1' : undefined}
                        title={`${field}: ${fmt} — add "Update password" to your calendar (.ics)`}
                        // The chip's own action must not bubble into the
                        // cell's day-filter toggle.
                        onClick={e => { e.stopPropagation(); addEvent(ev); }}
                      >
                        {inner}
                      </button>
                    );
                  })}
                  {moreN > 0 && (
                    <div
                      className="w-100 rounded px-1 mb-1"
                      data-cal-more={moreN}
                      aria-hidden="true"
                      style={{
                        fontSize: 10,
                        lineHeight: 1.5,
                        textAlign: 'center',
                        color: '#6c757d',
                        background: '#f1f3f5',
                        pointerEvents: 'none'
                      }}
                      title={`${dayEvents.length} entries on ${key} — cell is height-capped; click the cell to list the full day`}
                    >
                      +{moreN} more
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div
          className="col-12 col-xl-5 d-flex"
          style={gridColH > 0 ? { height: gridColH, maxHeight: gridColH } : undefined}
        >
          <CalendarListView
            events={listEvents}
            today={today}
            disabled={disabled}
            onAdd={addEvent}
            highlight={highlight}
            dayFilter={dayFilter}
            onClearDay={() => setDayFilter(null)}
          />
        </div>
      </div>

      <div className="small mt-2" style={{ color: '#6c757d' }}>
        colour: <span style={{ color: '#0d6efd' }}>■</span> upcoming · <span style={{ color: '#dc3545' }}>■</span> passed ·
        click an UPCOMING entry to add &ldquo;Update password&rdquo; to your calendar (.ics) — expired entries are view-only;
        the list view (right) filters the same events: This week / This month / Expired / All
      </div>
    </div>
  );
}
