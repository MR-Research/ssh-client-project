// CalendarWidget — schema-driven calendar renderer (chart_type 'calendar').
// Follows the same widget conventions as the ChartHost renderers: it is
// selected PER FIELD via the C2 resolution (field chart_type → command →
// 'barplot'), mounts fresh per (field, command) via a keyed remount, dimms
// when `disabled`, and reads the schema-typed values from rows[].metrics.
//
// It collects every parseable date/datetime in the selected field across the
// result set and renders them on a month grid. Each scheduled entry carries
// an "Add to calendar" action that exports a single-event .ics (title
// "Update password") — opening it invokes the OS native calendar handler,
// the read-only dashboard's bridge to the wall calendar (see lib/ics.js).
//
// Colour coding mirrors the ops semantics used across the dashboard:
//   future entries → primary blue · today → warning ring · past → danger.
import { useMemo, useState } from 'react';
import { downloadIcs } from '../lib/ics';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

const pad = n => String(n).padStart(2, '0');
const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };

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

export default function CalendarWidget({ rows = [], field = '', height = 300, disabled = false }) {
  // All dated entries in the selected field, grouped by local calendar day.
  const events = useMemo(() => {
    const out = [];
    rows.forEach((r, i) => {
      const epoch = parseDateValue(r.metrics ? r.metrics[field] : r[field]);
      if (epoch == null) return;
      const label = r.label || r.serverId || r.host || r.site || r.DisplayName || r.UserName || `row ${i + 1}`;
      out.push({ epoch, label, raw: r.metrics ? r.metrics[field] : r[field] });
    });
    out.sort((a, b) => a.epoch - b.epoch);
    const byDay = new Map();
    out.forEach(ev => {
      const k = dayKey(new Date(ev.epoch));
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k).push(ev);
    });
    return { list: out, byDay };
  }, [rows, field]);

  const today = startOfToday();
  const first = events.list.length ? new Date(events.list[0].epoch) : new Date();

  // Month cursor — initialised on mount (ChartHost remounts per field via
  // key), so switching fields re-anchors the calendar on its first event.
  const [cursor, setCursor] = useState(() => new Date(first.getFullYear(), first.getMonth(), 1));

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const gridStart = new Date(year, month, 1);
  gridStart.setDate(1 - gridStart.getDay()); // walk back to the Sunday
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

  // Summary strip — same "small muted meta line" convention as other charts.
  const futureCount = events.list.filter(e => e.epoch >= today).length;
  const pastCount = events.list.length - futureCount;
  const latest = events.list.length ? new Date(events.list[events.list.length - 1].epoch) : null;

  const addStyle = disabled ? { opacity: 0.5, pointerEvents: 'none' } : undefined;

  return (
    <div style={addStyle} data-testid="calendar-widget">
      {/* Toolbar: month nav chips + summary — mirrors the plot-type chip row. */}
      <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
        <button type="button" className="chip" onClick={() => step(-1)} aria-label="Previous month">‹</button>
        <span className="small fw-bold" style={{ color: '#343a40', minWidth: 140, textAlign: 'center' }}>
          {MONTHS[month]} {year}
        </span>
        <button type="button" className="chip" onClick={() => step(1)} aria-label="Next month">›</button>
        <button type="button" className="chip" onClick={jumpToday}>today</button>
        {events.list.length > 0 && (
          <button type="button" className="chip" onClick={jumpFirst} title="Jump to the first scheduled entry">
            first · {dayKey(first).slice(0, 10)}
          </button>
        )}
        <span className="small ms-auto" style={{ color: '#6c757d' }}>
          {events.list.length
            ? `${events.list.length} entr${events.list.length === 1 ? 'y' : 'ies'} · ${futureCount} upcoming · ${pastCount} passed` +
              (latest ? ` · latest ${dayKey(latest)}` : '')
            : 'no parseable dates in this field'}
        </span>
      </div>

      {/* Weekday header */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2 }}>
        {WEEKDAYS.map(w => (
          <div key={w} className="small text-center fw-bold pb-1" style={{ color: '#6c757d', fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.4 }}>
            {w}
          </div>
        ))}
      </div>

      {/* Day grid — CSS grid keeps chip flow simple; calendar is naturally
          taller than a fixed chart, so height flows around `height` as a min. */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2, minHeight: Math.max(180, height - 90) }}>
        {cells.map(({ d, inMonth, key }) => {
          const isToday = dayKey(d) === dayKey(new Date());
          const dayEvents = events.byDay.get(key) || [];
          const anyPast = dayEvents.length > 0 && dayEvents[dayEvents.length - 1].epoch < today;
          return (
            <div
              key={key}
              className="border rounded p-1"
              style={{
                minHeight: 74,
                background: inMonth ? '#ffffff' : '#f8f9fa',
                borderColor: isToday ? '#ffc107' : '#dee2e6',
                borderWidth: isToday ? 2 : 1,
                opacity: inMonth ? 1 : 0.55
              }}
              aria-label={`${key}${dayEvents.length ? `, ${dayEvents.length} scheduled entr${dayEvents.length === 1 ? 'y' : 'ies'}` : ''}`}
            >
              <div className="d-flex justify-content-end">
                <span style={{
                  fontSize: 10, fontWeight: 700,
                  color: isToday ? '#b06f00' : (inMonth ? '#495057' : '#adb5bd')
                }}>{d.getDate()}</span>
              </div>
              {dayEvents.map((ev, i) => {
                const isPast = ev.epoch < today;
                const dot = isPast ? '#dc3545' : '#0d6efd';
                const fmt = new Date(ev.epoch).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
                return (
                  <button
                    key={`${key}-${i}`}
                    type="button"
                    className="w-100 text-start border-0 rounded px-1 py-0 mb-1 d-flex align-items-center gap-1"
                    style={{
                      background: isPast ? '#fff5f5' : '#eef4ff',
                      fontSize: 10, cursor: 'pointer', lineHeight: 1.5,
                      color: '#343a40'
                    }}
                    title={`${field}: ${fmt} — add "Update password" to your calendar (.ics)`}
                    onClick={() => downloadIcs({
                      title: 'Update password',
                      startEpoch: ev.epoch,
                      durationMin: 60,
                      description: `${field} — ${fmt} (${ev.label}) — ssh ops dashboard calendar export`
                    })}
                  >
                    <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: '50%', background: dot, flex: '0 0 auto' }} />
                    <span className="text-truncate" style={{ flex: '1 1 auto' }}>
                      <span className="fw-bold">{hhmm(ev.epoch)}</span> {ev.label}
                    </span>
                    <span aria-hidden="true" style={{ fontSize: 11, opacity: anyPast ? 0.7 : 1 }}>📅+</span>
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>

      <div className="small mt-2" style={{ color: '#6c757d' }}>
        colour: <span style={{ color: '#0d6efd' }}>■</span> upcoming · <span style={{ color: '#dc3545' }}>■</span> passed · click an entry to add
        &ldquo;Update password&rdquo; to your calendar — exports a .ics your OS calendar opens natively
      </div>
    </div>
  );
}