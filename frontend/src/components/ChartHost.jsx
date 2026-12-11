// ChartHost — the one chart panel used everywhere results are visualized
// (Run Detail row on the main dashboard, Run Detail panel on /runs).
// Picks the base renderer from the command's chart_type (GET / → commandCharts;
// '' = barplot default) and shows the STYLE.md §6 plot-type chips — the active
// chip is the configured type, the others preview that renderer on the
// current data. All renders are ApexCharts (themed per STYLE.md §4 via theme.js).
//
// Schema-type renderers (type system: percentage/number/duration/datetime/
// date/time/categorical/binary):
//   percentage/number → bar / scatter / pie per the command's chart_type
//     (percentage axes 0–100 with % ticks; pie keeps the share-of-total
//     numeric pair, e.g. Disk Used/Free, else the ok/failed split)
//   duration          → horizontal bar, "2d 3h 42m"-style tick labels
//   datetime/date/time → scatter on an ApexCharts xaxis.type 'datetime' axis
//   categorical       → value-count histogram; enum-declared values are always
//     present (count 0 when absent), out-of-enum observations flagged
//   binary            → true/false donut
// The §6 chips only preview for percentage/number fields — a field's
// schema type takes over the renderer, so chips are hidden there.
//
// react-apexcharts v2: the wrapper's top-level `type` prop (default 'line')
// deep-merges ON TOP of options and clobbers options.chart.type — so every
// ReactApexChart below passes `type` explicitly, or it would all render as
// line charts (and v8 throws for flat number series on a line → blank).
//
// `disabled` (opt-in, main-dashboard Run Detail row only): controls render
// disabled/muted and the chart area shows an empty-state placeholder. The
// /runs RunDetail never passes it, so that page's behavior is unchanged.
// `discoveryError` (optional): the commandCharts source failed to load —
// the chart area shows the error-card pattern instead of a fake "start a run"
// placeholder (no console errors, no blank canvas).
import { useEffect, useMemo, useState } from 'react';
import ReactApexChart from 'react-apexcharts';
import { chartTypeFor, fieldsFor, fieldType, fieldEnum, enumsFor } from '../lib/schema';
import { parseNumeric, formatUptime } from '../lib/metrics';
import { apexOptions, PALETTE, ERROR_COLOR, GRID_COLOR } from '../lib/theme';

const TYPES = ['barplot', 'scatter', 'pie'];

const toNum = v => {
  const n = typeof v === 'number' ? v : parseNumeric(v);
  return n == null ? null : n;
};

/** "2d 3h 42m"-style labels for duration axis ticks / tooltips. */
const fmtDur = v => (v == null ? '—' : formatUptime(v));

/** Coerced datetime/date/time value → epoch ms for an Apex datetime axis. */
const toEpoch = (v, type) => {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v > 1e12 ? v : v * 1000; // s vs ms
  if (type === 'time') {
    // time-only values ("14:31:00") are not valid Date strings — anchor to a
    // fixed reference epoch so the datetime axis stays well-defined.
    const m = String(v).match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (m) return Date.UTC(1970, 0, 1, +m[1], +m[2], +(m[3] || 0));
  }
  const d = new Date(v);
  return isNaN(d) ? null : d.getTime();
};

const toHHMM = epoch => {
  const d = new Date(epoch);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
};

/** Field types ChartHost can plot, and which §6 chips may preview them. */
const TYPE_META = {
  percentage: { label: '%', chips: true },
  number: { label: '#', chips: true },
  duration: { label: '⏱ duration', chips: false },
  datetime: { label: '🕐 datetime', chips: false },
  date: { label: '📅 date', chips: false },
  time: { label: '🕐 time', chips: false },
  categorical: { label: '✎ categorical', chips: false },
  binary: { label: '◐ binary', chips: false }
};

/** Chartable fields: the schema-declared chartable set (declaration order),
 *  else auto-detected numeric metrics for commands without a fields map. */
function chartableFieldsOf(rows, fields) {
  const declared = Object.keys(fields).filter(k => TYPE_META[fieldType(fields, k)]);
  if (declared.length) return declared;
  const keys = new Set();
  rows.forEach(r => Object.keys(r.metrics || {}).forEach(k => keys.add(k)));
  return [...keys].filter(k => rows.some(r => toNum(r.metrics[k]) != null));
}

export default function ChartHost({
  rows = [], commandName = '', commandCharts = {},
  height = 280, disabled = false, discoveryError = null
}) {
  const configured = chartTypeFor(commandCharts, commandName) || 'barplot';
  const fields = fieldsFor(commandCharts, commandName);
  const enums = enumsFor(commandCharts, commandName);
  const fieldOptions = useMemo(
    () => chartableFieldsOf(rows, fields),
    [fields, commandName, rows.map(r => Object.keys(r.metrics || {}).sort().join('\u0000')).join('\u0001')]
  );

  const [active, setActive] = useState(configured);
  const [field, setField] = useState('');

  // Command (schema) changes → back to the configured plot type.
  useEffect(() => { setActive(configured); }, [configured, commandName]);
  // Never leave an empty-looking select: keep the selection if still valid,
  // otherwise default to the FIRST chartable field. (No data → disabled
  // "— no fields yet —" placeholder is rendered instead.)
  useEffect(() => {
    setField(prev => (prev && fieldOptions.includes(prev) ? prev : (fieldOptions[0] || '')));
  }, [fieldOptions.join('\u0000'), commandName]);

  const selType = fieldType(fields, field);
  const selEnum = fieldEnum(fields, field, enums);
  const labels = rows.map((r, i) => r.serverId || r.host || r.site || `row ${i + 1}`);
  const values = rows.map(r => toNum(r.metrics[field]));

  // Which renderer owns the selected field: schema type takes precedence;
  // the §6 chips (barplot/scatter/pie) apply to percentage/number fields.
  let renderer;
  if (field && !TYPE_META[selType]) renderer = active;
  else if (selType === 'categorical') renderer = 'categorical';
  else if (selType === 'binary') renderer = 'binary';
  else if (selType === 'duration') renderer = 'hbar';
  else if (selType === 'datetime' || selType === 'date' || selType === 'time') renderer = 'timeaxis';
  else renderer = active;

  let chart;
  if (!rows.length) {
    if (discoveryError) {
      chart = (
        <div
          className="border rounded p-3 small text-danger"
          style={{ height: Math.max(140, height - 90), display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#fff5f5', borderColor: '#f1aeb5' }}
          role="alert"
        >
          <div className="text-center">
            <div className="fw-bold mb-1">Chart panel unavailable</div>
            <div>Failed to load command charts from the backend: {discoveryError}</div>
          </div>
        </div>
      );
    } else {
      chart = disabled ? (
        <div
          className="d-flex align-items-center justify-content-center text-secondary small"
          style={{ height: Math.max(140, height - 90), border: '1px dashed #ced4da', borderRadius: 6, background: '#f8f9fa' }}
          aria-live="polite"
        >
          Start a run to populate this panel
        </div>
      ) : (
        <div className="p-3 text-secondary small">No data yet — charts render as results stream in.</div>
      );
    }
  } else if (renderer === 'hbar') {
    // duration → horizontal bar with "2d 3h 42m"-style tick labels.
    chart = (
      <ReactApexChart
key={`${renderer}:${field}:${commandName}`}
        type="bar"
        options={{
          ...apexOptions({ type: 'bar', height }),
          plotOptions: { bar: { horizontal: true } },
          xaxis: {
            labels: { formatter: fmtDur },
            tickAmount: 4
          },
          yaxis: {
            max: 8,
            labels: { formatter: v => (labels.includes(v) ? v : `${Math.round(v)} rows`) }
          }
        }}
        series={[{ name: field, data: values }] }
        width="100%"
      />
    );
  } else if (renderer === 'timeaxis') {
    // datetime/date/time → points per server on a datetime axis.
    const ticks = selType === 'date'
      ? v => v
      : selType === 'time'
        ? v => toHHMM(v)
        : v => new Date(v).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' });
    const epochs = rows.map(r => toEpoch(r.metrics[field], selType));
    const points = rows
      .map((r, i) => (epochs[i] == null ? null : { x: epochs[i], y: 0 }))
      .filter(Boolean);
    chart = (
      <ReactApexChart
key={`${renderer}:${field}:${commandName}`}
        type="scatter"
        options={{
          ...apexOptions({ type: 'scatter', height }),
          xaxis: {
            type: 'datetime',
            labels: { formatter: ticks, datetimeUTC: false }
          },
          markers: { size: 6, colors: [PALETTE[0]] }
        }}
        series={[{ name: field, data: points }]}
        width="100%"
      />
    );
  } else if (renderer === 'categorical') {
    // Value-count histogram: enum values always present (count 0), out-of-enum
    // observations get a flagged series.
    const counts = {};
    rows.forEach(r => {
      const v = r.metrics[field];
      if (v === null || v === undefined || v === '') return;
      const key = typeof v === 'string' ? v : String(v);
      counts[key] = (counts[key] || 0) + 1;
    });
    const cats = (selEnum || []).map(v => [v, counts[v] || 0]);
    const seen = new Set(selEnum || []);
    const odd = Object.entries(counts).filter(([v]) => !seen.has(v)).map(([v, c]) => [`${v} ⚠ (not in enum)`, c]);
    const categories = [...cats, ...odd.map(x => x[0])];
    const inEnum = [...cats.map(x => x[1]), ...odd.map(x => 0)];
    const flagged = [...cats.map(() => 0), ...odd.map(x => x[1])];
    chart = (
      <ReactApexChart
key={`${renderer}:${field}:${commandName}`}
        type="bar"
        options={{
          ...apexOptions({
            type: 'bar', height,
            colors: [...PALETTE, ERROR_COLOR].slice(0, categories.length)
          }),
          dataLabels: { enabled: true, style: { fontSize: '11px', color: '#343a40' } },
          xaxis: {
            categories,
            labels: { rotate: categories.length > 4 ? -35 : 0, rotateLabels: categories.length > 4 ? -35 : 0, fontSize: '10px' }
          },
          yaxis: {
            labels: { formatter: v => `${Math.round(v)} row${v === 1 ? '' : 's'}` },
            min: 0,
            allowDecimals: false
          },
          plotOptions: { bar: { columnWidth: '55%' } },
          tooltip: {
            theme: 'light',
            y: { formatter: v => `${v} of ${rows.length} row${rows.length === 1 ? '' : 's'}` }
          }
        }}
        series={[
          { name: `${field} — declared values`, data: inEnum },
          ...(odd.length ? [{ name: `${field} — outside declared enum`, data: flagged }] : [])
        ]}
        width="100%"
      />
    );
  } else if (renderer === 'binary') {
    const t = rows.filter(r => r.metrics[field] === true).length;
    const f = rows.filter(r => r.metrics[field] === false).length;
    const other = rows.length - t - f;
    const seriesData = [t, f, ...(other > 0 ? [other] : [])];
    chart = (
      <ReactApexChart
key={`${renderer}:${field}:${commandName}`}
        type="donut"
        options={{
          ...apexOptions({
            type: 'donut', height,
            colors: [PALETTE[0], GRID_COLOR, ERROR_COLOR]
          }),
          stroke: { width: 0 },
          legend: { position: 'right', fontSize: 11 },
          labels: seriesData.length === 3 ? ['true', 'false', 'other'] : ['true', 'false'],
          plotOptions: {
            pie: {
              donut: {
                size: '78%',
                labels: {
                  show: true,
                  total: { show: true, label: field, fontSize: '11px' },
                  fontSize: '18px',
                  color: '#343a40'
                }
              }
            }
          }
        }}
        series={seriesData}
        width="100%"
      />
    );
  } else if (active === 'barplot') {
    const isPct = selType === 'percentage';
    chart = (
      <ReactApexChart
key={`${renderer}:${field}:${commandName}`}
        type="bar"
        options={{
          ...apexOptions({ type: 'bar', height }),
          xaxis: {
            categories: labels,
            labels: { rotate: labels.length > 8 ? -35 : 0, rotateLabels: labels.length > 8 ? -35 : 0, fontSize: '10px' }
          },
          yaxis: {
            min: isPct ? 0 : undefined,
            max: isPct ? 100 : undefined,
            labels: { formatter: v => (isPct ? `${v}%` : (v == null ? '—' : v)) }
          },
          tooltip: {
            theme: 'light',
            y: isPct ? { formatter: v => `${v}%` } : { formatter: v => (v == null ? '—' : v) }
          }
        }}
        series={[{ name: field || 'value', data: values }] }
        width="100%"
      />
    );
  } else if (active === 'scatter') {
    chart = (
      <ReactApexChart
key={`${renderer}:${field}:${commandName}`}
        type="scatter"
        options={{
          ...apexOptions({ type: 'scatter', height }),
          xaxis: {
            categories: labels,
            labels: { rotate: labels.length > 8 ? -35 : 0, rotateLabels: labels.length > 8 ? -35 : 0, fontSize: '10px' }
          },
          yaxis: {
            min: selType === 'percentage' ? 0 : undefined,
            max: selType === 'percentage' ? 100 : undefined,
            labels: { formatter: v => (selType === 'percentage' ? `${v}%` : (v == null ? '—' : v)) }
          },
          markers: { size: 6, colors: [PALETTE[0]] }
        }}
        series={[{
          name: field || 'value',
          data: rows.map((r, i) => ({ x: labels[i], y: toNum(r.metrics[field]) }))
        }]}
        width="100%"
      />
    );
  } else {
    // pie → donut: share-of-total numeric pairs (RAM Used/Free, Disk Used/Free)
    // when the pair is present in the data, otherwise the ok/failed split.
    const pairs = [
      ['RAM Used (GB)', 'RAM Free (GB)', 'RAM'],
      ['Disk Used (GB)', 'Disk Free (GB)', 'Disk']
    ].filter(([a, b]) =>
      rows.some(r => toNum(r.metrics[a]) != null) && rows.some(r => toNum(r.metrics[b]) != null));
    const [a, b, unit] = pairs[0] || [];
    const v1 = a ? rows.reduce((s, r) => s + (toNum(r.metrics[a]) || 0), 0) : 0;
    const v2 = b ? rows.reduce((s, r) => s + (toNum(r.metrics[b]) || 0), 0) : 0;
    const ok = rows.filter(r => r.status).length;
    const failed = rows.length - ok;
    const isPair = !!a && v1 + v2 > 0;
    chart = (
      <ReactApexChart
key={`${renderer}:${field}:${commandName}`}
        type="donut"
        options={{
          ...apexOptions({
            type: 'donut', height,
            colors: isPair ? [PALETTE[0], GRID_COLOR] : [PALETTE[0], ERROR_COLOR]
          }),
          stroke: { width: 0 },
          legend: { position: 'right', fontSize: 11 },
          labels: isPair ? [a, b] : ['OK', 'Failed'],
          plotOptions: {
            pie: {
              donut: {
                size: '78%',
                labels: {
                  show: true,
                  total: { show: true, label: isPair ? `${unit} total` : 'results', fontSize: '11px' },
                  fontSize: '18px',
                  color: '#343a40'
                }
              }
            }
          }
        }}
        series={isPair
          ? [Math.round(v1 * 100) / 100, Math.round(v2 * 100) / 100]
          : [ok, failed]}
        width="100%"
      />
    );
  }

  const chipsVisible = TYPE_META[selType]?.chips !== false;

  return (
    <div>
      <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
        <span className="small fw-bold" style={{ color: '#343a40' }}>
          {commandName ? `Results — ${commandName}` : 'Results by server'}
        </span>
        {chipsVisible && (
          <span className="d-flex gap-1 flex-wrap" role="group" aria-label="Plot type">
            {TYPES.map(t => (
              <button
                key={t}
                type="button"
                className={t === renderer ? 'chip active' : 'chip'}
                disabled={disabled}
                style={disabled ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
                onClick={() => setActive(t)}
                aria-pressed={t === renderer}
                title={t === configured ? 'Configured plot type for this command' : `Preview as ${t}`}
              >
                {t}
              </button>
            ))}
          </span>
        )}
        <label className="small d-flex align-items-center gap-1 ms-auto" style={{ color: '#6c757d' }}>
          field
          <select
            className="form-select form-select-sm"
            style={disabled ? { width: 'auto', opacity: 0.55 } : { width: 'auto' }}
            value={field}
            disabled={disabled || fieldOptions.length === 0}
            onChange={e => setField(e.target.value)}
            aria-label="Chart field"
          >
            {!rows.length && <option value="">— no fields yet —</option>}
            {rows.length > 0 && fieldOptions.map(f => (
              <option key={f} value={f}>
                {f} · {TYPE_META[fieldType(fields, f)]?.label || 'auto #'}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="small mb-2" style={{ color: '#6c757d' }}>
        {field && TYPE_META[selType]
          ? `field type ${selType}${selEnum ? ` (enum: ${selEnum.join(' / ')})` : ''} drives the plot`
          : 'chart type from command chart_type (barplot | scatter | pie)'}
        {renderer === active ? '' : ` · configured: ${configured} (previewing ${renderer})`}
      </div>
      {chart}
    </div>
  );
}
