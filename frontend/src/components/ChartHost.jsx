// ChartHost — the one chart panel used everywhere results are visualized
// (Run Detail row on the main dashboard, Run Detail panel on /runs).
// Picks renderer from the command's chart_type (GET / → commandCharts;
// '' = barplot default) and shows the STYLE.md §6 plot-type chips — the active
// chip is the configured type, the others preview that renderer on the
// current data. All renders are ApexCharts (themed per STYLE.md §4 via theme.js).
//
// react-apexcharts v2: the wrapper's top-level `type` prop (default 'line')
// deep-merges ON TOP of options and clobbers options.chart.type — so every
// ReactApexChart below passes `type` explicitly, or it would all render as
// line charts (and v8 throws for flat number series on a line → blank).
//
// `disabled` (opt-in, main-dashboard Run Detail row only): controls render
// disabled/muted and the chart area shows an empty-state placeholder. The
// /runs RunDetail never passes it, so that page's behavior is unchanged.
import { useEffect, useState } from 'react';
import ReactApexChart from 'react-apexcharts';
import { chartTypeFor, fieldsFor } from '../lib/schema';
import { parseNumeric } from '../lib/metrics';
import { apexOptions, PALETTE, ERROR_COLOR, GRID_COLOR } from '../lib/theme';

const TYPES = ['barplot', 'scatter', 'pie'];

const toNum = v => {
  const n = typeof v === 'number' ? v : parseNumeric(v);
  return n == null ? null : n;
};

/** Numeric fields to offer: schema-declared `number` first, else auto-detected
 *  from the (already coerced) row metrics. */
function numericFieldsOf(rows, fields) {
  const declared = Object.keys(fields).filter(k => fields[k] === 'number');
  if (declared.length) return declared;
  const keys = new Set();
  rows.forEach(r => Object.keys(r.metrics || {}).forEach(k => keys.add(k)));
  return [...keys].filter(k => rows.some(r => toNum(r.metrics[k]) != null));
}

export default function ChartHost({ rows = [], commandName = '', commandCharts = {}, height = 280, disabled = false }) {
  const configured = chartTypeFor(commandCharts, commandName) || 'barplot';
  const fields = fieldsFor(commandCharts, commandName);
  const fieldOptions = numericFieldsOf(rows, fields);

  const [active, setActive] = useState(configured);
  const [field, setField] = useState('CPU Usage (%)');

  useEffect(() => { setActive(configured); }, [configured, commandName]);
  useEffect(() => {
    const def = fieldOptions.includes('CPU Usage (%)') ? 'CPU Usage (%)' : (fieldOptions[0] || '');
    setField(prev => (fieldOptions.includes(prev) ? prev : def));
  }, [fieldOptions.join('\u0000'), commandName]);

  const labels = rows.map((r, i) => r.serverId || r.host || r.site || `row ${i + 1}`);
  const values = rows.map(r => toNum(r.metrics[field]));

  let chart;
  if (!rows.length) {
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
  } else if (active === 'barplot') {
    chart = (
      <ReactApexChart
        type="bar"
        options={{
          ...apexOptions({ type: 'bar', height }),
          xaxis: { categories: labels },
          yaxis: { labels: { formatter: v => (v == null ? '—' : v) } }
        }}
        series={[{ name: field || 'value', data: values }]}
        width="100%"
      />
    );
  } else if (active === 'scatter') {
    chart = (
      <ReactApexChart
        type="scatter"
        options={{
          ...apexOptions({ type: 'scatter', height }),
          xaxis: { categories: labels }
        }}
        series={[{
          name: field || 'value',
          data: rows.map((r, i) => ({ x: labels[i], y: toNum(r.metrics[field]) }))
        }]}
        width="100%"
      />
    );
  } else {
    // pie → donut: RAM used vs free when the numeric pair is available,
    // otherwise ok/failed split.
    const used = rows.reduce((a, r) => a + (toNum(r.metrics['RAM Used (GB)']) || 0), 0);
    const free = rows.reduce((a, r) => a + (toNum(r.metrics['RAM Free (GB)']) || 0), 0);
    const hasRam = rows.some(r => toNum(r.metrics['RAM Used (GB)']) != null)
      && rows.some(r => toNum(r.metrics['RAM Free (GB)']) != null);
    const ok = rows.filter(r => r.status).length;
    const failed = rows.length - ok;
    const isRam = hasRam && used + free > 0;
    chart = (
      <ReactApexChart
        type="donut"
        options={{
          ...apexOptions({
            type: 'donut', height,
            colors: isRam ? [PALETTE[0], GRID_COLOR] : [PALETTE[0], ERROR_COLOR]
          }),
          stroke: { width: 0 },
          legend: { position: 'right', fontSize: 11 },
          labels: isRam ? ['RAM Used (GB)', 'RAM Free (GB)'] : ['OK', 'Failed'],
          plotOptions: {
            pie: {
              donut: {
                size: '78%',
                labels: {
                  show: true,
                  total: { show: true, label: isRam ? 'RAM total' : 'results', fontSize: '11px' },
                  fontSize: '18px',
                  color: '#343a40'
                }
              }
            }
          }
        }}
        series={isRam
          ? [Math.round(used * 100) / 100, Math.round(free * 100) / 100]
          : [ok, failed]}
        width="100%"
      />
    );
  }

  return (
    <div>
      <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
        <span className="small fw-bold" style={{ color: '#343a40' }}>
          {commandName ? `Results — ${commandName}` : 'Results by server'}
        </span>
        <span className="d-flex gap-1 flex-wrap" role="group" aria-label="Plot type">
          {TYPES.map(t => (
            <button
              key={t}
              type="button"
              className={t === active ? 'chip active' : 'chip'}
              disabled={disabled}
              style={disabled ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
              onClick={() => setActive(t)}
              aria-pressed={t === active}
              title={t === configured ? 'Configured plot type for this command' : `Preview as ${t}`}
            >
              {t}
            </button>
          ))}
        </span>
        {active !== 'pie' && fieldOptions.length > 0 && (
          <label className="small d-flex align-items-center gap-1 ms-auto" style={{ color: '#6c757d' }}>
            field
            <select
              className="form-select form-select-sm"
              style={disabled ? { width: 'auto', opacity: 0.55 } : { width: 'auto' }}
              value={field}
              disabled={disabled}
              onChange={e => setField(e.target.value)}
              aria-label="Chart numeric field"
            >
              {fieldOptions.map(f => <option key={f} value={f}>{f}</option>)}
            </select>
          </label>
        )}
      </div>
      <div className="small mb-2" style={{ color: '#6c757d' }}>
        chart type from command chart_type (barplot | scatter | pie) — per run
        {active === configured ? '' : ` · configured: ${configured} (previewing ${active})`}
      </div>
      {chart}
    </div>
  );
}
