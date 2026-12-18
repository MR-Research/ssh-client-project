// ChartHost — the one chart panel used everywhere results are visualized
// (Run Detail row on the main dashboard, Run Detail panel on /runs).
// Picks each plot PER FIELD (R4-a): the field's resolved chart_type —
// `field.chart_type ?? 'barplot'` (via chartTypeFor(cc, cmd, field);
// GET / → commandCharts). The Round-3 plot-type PREVIEW chips are GONE —
// command-level chart_type was removed from the schemas, so the per-field
// type renders directly, no override. R4 item 9 adds a second mode:
//   • mode 'field' (default, pinned command): per-field rendering below.
//   • mode 'summary' (unpinned / "All commands"): a 2-slice donut —
//     R6-8: succeeded / failed (received and expected are KPI/manifest
//     concepts only, never pie slices) — built from the `summary` prop
//     (chart-summary.js) — the field <select> is hidden; explicit react-
//     apexcharts v2 gotchas: top-level type="pie" + height props, remount
//     key `summary:${JSON.stringify(summary)}` (summaryQuartet drops the
//     non-pie keys, so the key covers the plotted values only — every
//     counter change still forces a clean remount).
// R4 item 7: a barplot field with fieldsDetailed `grouping_var` renders a
// GROUPED barplot — categories are the target's values (reserved row tokens
// site/server/platform/os, or a sibling metric field coerced via its declared
// type; missing → '—'), y = per-category grouping_agg ('sum' default |
// 'mean'); tooltip "<category>: <agg> (<n> servers)"; no bucket with numbers
// → plain per-row barplot. Remount key appends `:g:<var>:<agg>`.
// R4 item 6: `hidden` fields are excluded from the field <select>.
//
// Schema-type renderers (type system: percentage/number/duration/datetime/
// date/time/categorical/binary):
//   percentage/number → bar / scatter / pie per the FIELD's resolved
//     chart_type (percentage axes 0–100 with % ticks; pie keeps the
//     share-of-total numeric pair, e.g. Disk Used/Free, else the ok/failed
//     split)
//   duration          → C3 (Round-3 item 7): values are elapsed SECONDS —
//     vertical bar, x-axis = server name, y-axis = seconds, with a unit
//     summarisation selector on the card (Auto | s | min | hr | day | yr):
//     Auto = largest unit where the max value ≥ 1; axis values are divided
//     by the unit factor and the axis title carries the unit
//     ("Uptime (s) (days)"); ticks are human-readable ("127d 3h")
//   datetime/date/time → scatter on an ApexCharts xaxis.type 'datetime' axis
//   chart_type 'calendar' (any date-ish field) → CalendarWidget month grid
//     (prop pass-through unchanged)
//   categorical       → value-count histogram; enum-declared values are always
//     present (count 0 when absent), out-of-enum observations flagged
//   binary            → true/false donut
//
// react-apexcharts v2: the wrapper's top-level `type` prop (default 'line')
// deep-merges ON TOP of options and clobbers options.chart.type — so every
// ReactApexChart below passes `type` explicitly, or it would all render as
// line charts (and v8 throws for flat number series on a line → blank).
// Round-2 proof: instance reuse across type changes corrupts charts (stale
// datetime series on a categorical axis → "invalid Date format"), so every
// chart is keyed by renderer + resolved chart type + field (+ command)
// (+ `:g:<var>:<agg>` for grouped barplots).
//
// `disabled` (opt-in, main-dashboard Run Detail row only): controls render
// disabled/muted and the chart area shows an empty-state placeholder. The
// /runs RunDetail never passes it, so that page's behavior is unchanged.
// `discoveryError` (optional): the commandCharts source failed to load —
// the chart area shows the error-card pattern instead of a fake "start a run"
// placeholder (no console errors, no blank canvas).
import { useEffect, useMemo, useState } from 'react';
import ReactApexChart from 'react-apexcharts';
import CalendarWidget from './CalendarWidget.jsx';
import { chartTypeFor, coerceValue, fieldHidden, fieldsFor, fieldType, fieldEnum, enumsFor, fieldsDetailedFor } from '../lib/schema';
import { parseNumeric, DURATION_UNIT_FACTORS, autoDurationUnit } from '../lib/metrics';
import { summaryPieSpec } from '../lib/chart-summary';
import { apexOptions, PALETTE, ERROR_COLOR, GRID_COLOR } from '../lib/theme';

/** Field-selector plot-type markers: the resolved per-field chart type. */
const CHART_TYPE_META = { barplot: '📊 barplot', scatter: '📈 scatter', pie: '🥧 pie', calendar: '🗓 calendar' };

/** R4 item 7 — reserved grouping_var row tokens → row metadata. */
const GROUPING_ROW_TOKENS = {
  site: row => row.site,
  server: row => row.serverId || row.host,
  platform: row => row.platform,
  os: row => row.platform
};

/** Category value for a grouping_var target: reserved tokens read row
 *  metadata; sibling metric fields coerce via the target's declared type
 *  then String(). Missing/empty → '' (bucketed under '—' by the caller —
 *  the row is never skipped). */
function groupCategoryValue(row, target, fields) {
  const extract = GROUPING_ROW_TOKENS[target];
  const raw = extract ? extract(row) : (row && row.metrics ? row.metrics[target] : undefined);
  if (raw === null || raw === undefined || raw === '') return '';
  return String(coerceValue(raw, extract ? '' : fieldType(fields, target)));
}

const toNum = v => {
  const n = typeof v === 'number' ? v : parseNumeric(v);
  return n == null ? null : n;
};

/**
 * Duration metric → elapsed seconds (C3): already-coerced numbers pass
 * through; raw strings run the schema parser ("2d 3h" → 183600, "3600s" →
 * 3600, "127 Days, 3 Hours, 42 Minutes" → 10986120). null when unparseable.
 */
const toSeconds = v => {
  if (v === null || v === undefined || v === '') return null;
  const c = coerceValue(v, 'duration');
  return typeof c === 'number' && Number.isFinite(c) ? c : null;
};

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

/** Chartable fields: the schema-declared chartable set MINUS R4-a `hidden`
 *  fields (declaration order); else auto-detected numeric metrics for
 *  commands without a fields map (auto-detect branch unchanged). */
export function chartableFieldsOf(rows, fields) {
  const declared = Object.keys(fields).filter(k => !fieldHidden(fields, k) && TYPE_META[fieldType(fields, k)]);
  if (declared.length) return declared;
  const keys = new Set();
  rows.forEach(r => Object.keys(r.metrics || {}).forEach(k => keys.add(k)));
  return [...keys].filter(k => rows.some(r => toNum(r.metrics[k]) != null));
}

export default function ChartHost({
  rows = [], commandName = '', commandCharts = {},
  height = 280, disabled = false, discoveryError = null,
  mode = 'field', summary = null,
  initialField = '' // R7-a: share-view default plot seed (validated below)
}) {
  // R4-a: no command-level chart_type remains — the per-field resolved type
  // (field.chart_type ?? 'barplot') IS the plot type.
  const fields = fieldsFor(commandCharts, commandName);
  const enums = enumsFor(commandCharts, commandName);
  const fieldOptions = useMemo(
    () => chartableFieldsOf(rows, fields),
    [fields, commandName, rows.map(r => Object.keys(r.metrics || {}).sort().join('\u0000')).join('\u0001')]
  );

  const [field, setField] = useState('');
  const [durUnit, setDurUnit] = useState('auto'); // C3 duration unit selector

  // Command changes → reset the unit pick (per-field resolution is stateless).
  useEffect(() => { setDurUnit('auto'); }, [commandName]);
  // Never leave an empty-looking select: keep the selection if still valid,
  // otherwise honour the R7-a share seed (initialField — only when it names
  // a chartable field), otherwise default to the FIRST chartable field.
  // (No data → disabled "— no fields yet —" placeholder is rendered instead.)
  useEffect(() => {
    setField(prev => {
      // R7-a: the share seed WINS over a stale `prev` when valid — child
      // effects run before the parent's share-pin effect, so on first
      // commit prev may already hold the fieldOptions[0] fallback. Share
      // payloads are static, so this cannot fight a user pick.
      if (initialField && fieldOptions.includes(initialField)) return initialField;
      if (prev && fieldOptions.includes(prev)) return prev;
      return fieldOptions[0] || '';
    });
  }, [fieldOptions.join('\u0000'), commandName, initialField]);

  const selType = fieldType(fields, field);
  const selEnum = fieldEnum(fields, field, enums);
  // The selected field's resolved plot type (R4-a: field chart_type ??
  // 'barplot' — always a valid type).
  const resolved = field ? chartTypeFor(commandCharts, commandName, field) : '';
  const labels = rows.map((r, i) => r.serverId || r.host || r.site || `row ${i + 1}`);
  const values = rows.map(r => toNum(r.metrics[field]));

  // Which renderer owns the selected field: the 'calendar' chart_type owns
  // date/datetime visualisation; otherwise schema type takes precedence, and
  // the per-field resolved chart_type applies to percentage/number fields.
  let renderer;
  if (field && resolved === 'calendar') renderer = 'calendar';
  else if (field && !TYPE_META[selType]) renderer = resolved || 'barplot';
  else if (selType === 'categorical') renderer = resolved === 'pie' ? 'catpie' : 'categorical';
  else if (selType === 'binary') renderer = 'binary';
  else if (selType === 'duration') renderer = 'durbar';
  else if (selType === 'datetime' || selType === 'date' || selType === 'time') renderer = 'timeaxis';
  else renderer = resolved || 'barplot';

  // R4 item 7: populated when the selected barplot field carries a valid
  // grouping_var (fieldsDetailed) — feeds the meta line.
  let groupMeta = null;

  let chart;
  if (mode === 'summary') {
    // R4 item 9 — FIRST branch (after all hooks, before the empty-data
    // branches): summary donut (2 slices: succeeded / failed — R6-8).
    // Explicit react-apexcharts v2 props (type="pie" + height);
    // values in the key force a clean remount on every counter change.
    const spec = summaryPieSpec(summary);
    if (!summary || spec.empty) {
      chart = (
        <div className="p-3 text-secondary small" style={{ minHeight: Math.max(140, height - 90) }} aria-live="polite">
          No results yet — the summary donut fills in as the run completes.
        </div>
      );
    } else {
      chart = (
        <ReactApexChart
          key={`summary:${JSON.stringify(summary)}`}
          height={height}
          type="pie"
          options={{
            ...apexOptions({ type: 'pie', height, colors: spec.colors }),
            stroke: { width: 0 },
            legend: { position: 'right', fontSize: 11 },
            labels: spec.labels,
            plotOptions: {
              pie: {
                donut: {
                  size: '74%',
                  labels: {
                    show: true,
                    // R6-8 honest center: the 2-slice donut's plotted total.
                    // Apex's default center formatter sums the series
                    // (succeeded + failed), which is exactly what 'results'
                    // should say — no custom formatter needed.
                    total: {
                      show: true,
                      label: 'results',
                      fontSize: '11px'
                    },
                    fontSize: '16px', color: '#343a40'
                  }
                }
              }
            },
            tooltip: { theme: 'light' }
          }}
          series={spec.series}
          width="100%"
        />
      );
    }
  } else if (!rows.length) {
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
  } else if (renderer === 'calendar') {
    // Calendar chart_type: every parseable date/datetime in the selected
    // field lands on a month grid; each entry exports a one-event .ics
    // ("Update password") for the OS native calendar handler.
    chart = (
      <CalendarWidget
        key={`calendar:${resolved}:${field}:${commandName}`}
        rows={rows}
        field={field}
        height={height}
        disabled={disabled}
      />
    );
  } else if (renderer === 'durbar') {
    // C3: duration values are elapsed SECONDS → bar plot, x-axis = server
    // name, y-axis = seconds. The unit selector divides the axis values;
    // "Auto" picks the largest unit where the max value is ≥ 1.
    const secs = rows.map(r => toSeconds(r.metrics[field]));
    const present = secs.filter(v => v != null);
    const maxSec = present.length ? Math.max(...present) : 0;
    const unit = durUnit !== 'auto' && DURATION_UNIT_FACTORS[durUnit] ? durUnit : autoDurationUnit(maxSec);
    const factor = DURATION_UNIT_FACTORS[unit];
    const unitPlural = { s: 'seconds', min: 'minutes', hr: 'hours', day: 'days', yr: 'years' }[unit];
    // R6-9: unit-TRUE tick/tooltip formatter (ChartHost-local pure helper —
    // lib/metrics.js is mirrored and stays untouched). The series is already
    // in unit space (÷ factor), so ticks/tooltip print the unit-space value
    // with the unit's compact suffix — never re-expanded to seconds:
    // yr → "0.37 yr", day → "14 d", hr → "6.5 hr". Rounding ≤ 2 decimals,
    // trailing zeros trimmed. (Before: formatDurationSeconds(v * factor)
    // printed human durations like "30d" on a year-scaled axis.)
    const unitSuffix = { s: 's', min: 'min', hr: 'hr', day: 'd', yr: 'yr' }[unit];
    const fmtUnitValue = v => {
      const rounded = Math.round(v * 100) / 100;
      return `${String(rounded)} ${unitSuffix}`;
    };
    chart = (
      <ReactApexChart
              height={height}
        key={`durbar:${resolved}:${field}:${commandName}`}
        type="bar"
        options={{
          ...apexOptions({ type: 'bar', height }),
          xaxis: {
            categories: labels,
            labels: { rotate: labels.length > 8 ? -35 : 0, rotateLabels: labels.length > 8 ? -35 : 0, fontSize: '10px' }
          },
          yaxis: {
            min: 0,
            title: { text: `${field} (${unitPlural})`, style: { fontSize: '11px', color: '#6c757d', fontWeight: 600 } },
            // R6-9: ticks show plain unit-space numbers with the unit's
            // compact suffix ("14 d", "6.5 hr", "0.37 yr"); the axis title
            // still carries the unit in plural form.
            labels: { formatter: v => (v == null ? '' : fmtUnitValue(v)) }
          },
          tooltip: {
            theme: 'light',
            // Same unit-space value + suffix — no double-formatted seconds.
            y: { formatter: v => (v == null ? '—' : fmtUnitValue(v)) }
          }
        }}
        series={[{ name: field, data: secs.map(v => (v == null ? null : v / factor)) }]}
        width="100%"
      />
    );
  } else if (renderer === 'timeaxis') {
    // datetime/date/time → points per server on a datetime axis.
    const ticks = selType === 'date'
      ? v => (typeof v === 'number' ? new Date(v).toISOString().slice(0, 10) : String(v))
      : selType === 'time'
        ? v => toHHMM(v)
        : v => new Date(v).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' });
    const epochs = rows.map(r => toEpoch(r.metrics[field], selType));
    const points = rows
      .map((r, i) => (epochs[i] == null ? null : { x: epochs[i], y: 0 }))
      .filter(Boolean);
    chart = (
      <ReactApexChart
              height={height}
        key={`timeaxis:${resolved}:${field}:${commandName}`}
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
              height={height}
        key={`categorical:${resolved}:${field}:${commandName}`}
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
  } else if (renderer === 'catpie') {
    // Categorical field resolved to pie (C2): donut of value counts, enum
    // values always present, out-of-enum observations flagged.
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
    const entries = [...cats, ...odd];
    chart = (
      <ReactApexChart
              height={height}
        key={`catpie:${resolved}:${field}:${commandName}`}
        type="donut"
        options={{
          ...apexOptions({
            type: 'donut', height,
            colors: [...PALETTE, ERROR_COLOR].slice(0, entries.length)
          }),
          stroke: { width: 0 },
          legend: { position: 'right', fontSize: 11 },
          labels: entries.map(([v]) => v),
          plotOptions: {
            pie: {
              donut: {
                size: '74%',
                labels: {
                  show: true,
                  total: { show: true, label: `${field} values`, fontSize: '11px' },
                  fontSize: '16px', color: '#343a40'
                }
              }
            }
          },
          tooltip: { theme: 'light', y: { formatter: v => `${v} of ${rows.length} row${rows.length === 1 ? '' : 's'}` } }
        }}
        series={entries.map(([, c]) => c)}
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
              height={height}
        key={`binary:${resolved}:${field}:${commandName}`}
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
  } else if (renderer === 'barplot') {
    const isPct = selType === 'percentage';
    // R4 item 7 — the field's declared grouping (frozen R4-a wire shape):
    // fieldsDetailed carries grouping_var/grouping_agg iff validly declared.
    const grp = fieldsDetailedFor(commandCharts, commandName)[field] || {};
    const gv = grp.grouping_var;
    const ga = gv ? (grp.grouping_agg || 'sum') : '';
    const plainBar = (
      <ReactApexChart
              height={height}
        key={`barplot:${resolved}:${field}:${commandName}`}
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
        series={[{ name: field || 'value', data: values }]}
        width="100%"
      />
    );
    if (!gv) {
      chart = plainBar;
    } else {
      // Grouped barplot: buckets Map<category, values[]> in insertion
      // order; missing category values group under '—' (rows are never
      // skipped); per-bucket grouping_agg ('sum' default | 'mean').
      const buckets = new Map();
      let numericTotal = 0;
      rows.forEach(r => {
        const cat = groupCategoryValue(r, gv, fields) || '—';
        const v = toNum(r.metrics[field]);
        if (v != null && Number.isFinite(v)) numericTotal += 1;
        if (!buckets.has(cat)) buckets.set(cat, []);
        buckets.get(cat).push(v);
      });
      // Client guard: no bucket yielded a number → plain per-row barplot.
      if (!numericTotal) {
        chart = plainBar;
      } else {
        const categories = [...buckets.keys()];
        const counts = [];
        const groupedData = [];
        buckets.forEach(vals => {
          const nums = vals.filter(v => v != null && Number.isFinite(v));
          counts.push(nums.length);
          const total = nums.reduce((a, b) => a + b, 0);
          const agg = ga === 'mean' ? (nums.length ? total / nums.length : null) : (nums.length ? total : null);
          groupedData.push(agg == null ? null : Math.round(agg * 100) / 100);
        });
        chart = (
          <ReactApexChart
            height={height}
            key={`barplot:${resolved}:${field}:${commandName}:g:${gv}:${ga}`}
            type="bar"
            options={{
              ...apexOptions({ type: 'bar', height }),
              xaxis: {
                categories,
                labels: { rotate: categories.length > 4 ? -35 : 0, rotateLabels: categories.length > 4 ? -35 : 0, fontSize: '10px' }
              },
              yaxis: {
                min: 0,
                labels: { formatter: v => (v == null ? '—' : (isPct ? `${v}%` : v)) }
              },
              tooltip: {
                theme: 'light',
                custom: ({ dataPointIndex }) => {
                  const v = groupedData[dataPointIndex];
                  const n = counts[dataPointIndex];
                  // Categories come from fleet script output — Apex renders
                  // custom-tooltip HTML, so escape before interpolating.
                  const cat = String(categories[dataPointIndex] ?? '').replace(/[&<>"']/g,
                    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
                  return `<div class="apexcharts-tooltip light"><div class="apexcharts-tooltip-text series-text">`
                    + `<b>${cat}: ${v == null ? '—' : v}${isPct ? '%' : ''}</b>`
                    + ` <span style="color:#6c757d">(${n} server${n === 1 ? '' : 's'})</span>`
                    + `</div></div>`;
                }
              }
            }}
            series={[{ name: `${field} — ${ga === 'mean' ? 'mean' : 'sum'} by ${gv}`, data: groupedData }]}
            width="100%"
          />
        );
        groupMeta = { gv, ga, servers: numericTotal };
      }
    }
  } else if (renderer === 'scatter') {
    chart = (
      <ReactApexChart
              height={height}
        key={`scatter:${resolved}:${field}:${commandName}`}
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
    // pie/donut is FIELD-DRIVEN (review Finding 2): plot the SELECTED field
    // as each server's share of it — never an unrelated hardcoded pair.
    // Numeric-ish values only; when nothing positive exists (or the field is
    // textual), fall back to the OK/Failed result split with honest labels.
    const shares = rows.map(r => toNum(r.metrics[field]));
    const total = shares.reduce((s, v) => s + (v != null && v > 0 ? v : 0), 0);
    const ok = rows.filter(r => r.status).length;
    const failed = rows.length - ok;
    const useShares = total > 0;
    chart = (
      <ReactApexChart
              height={height}
        key={`pie:${resolved}:${field}:${commandName}`}
        type="donut"
        options={{
          ...apexOptions({
            type: 'donut', height,
            colors: useShares ? PALETTE : [PALETTE[0], ERROR_COLOR]
          }),
          stroke: { width: 0 },
          legend: { position: 'right', fontSize: 11 },
          labels: useShares ? labels : ['OK', 'Failed'],
          plotOptions: {
            pie: {
              donut: {
                size: useShares ? '62%' : '78%',
                labels: {
                  show: true,
                  total: { show: true, label: useShares ? `${field} by server` : 'results', fontSize: '10px' },
                  fontSize: useShares ? '12px' : '18px',
                  color: '#343a40'
                }
              }
            }
          },
          tooltip: { theme: 'light' }
        }}
        series={useShares ? shares.map(v => (v != null && v > 0 ? Math.round(v * 100) / 100 : 0)) : [ok, failed]}
        width="100%"
      />
    );
  }

  return (
    <div>
      <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
        <span className="small fw-bold" style={{ color: '#343a40' }}>
          {mode === 'summary'
            ? 'Results — summary (all commands)'
            : commandName ? `Results — ${commandName}` : 'Results by server'}
        </span>
        {mode === 'field' && renderer === 'durbar' && (
          <span className="d-flex gap-1 flex-wrap" role="group" aria-label="Duration unit">
            {['auto', 's', 'min', 'hr', 'day', 'yr'].map(u => (
              <button
                key={u}
                type="button"
                className={u === durUnit ? 'chip active' : 'chip'}
                disabled={disabled}
                style={disabled ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
                onClick={() => setDurUnit(u)}
                aria-pressed={u === durUnit}
                title={u === 'auto' ? 'Auto: largest unit where the max value is ≥ 1' : `Show the axis in ${u}`}
              >
                {u === 'auto' ? 'Auto' : u}
              </button>
            ))}
          </span>
        )}
        {mode === 'field' && (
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
              {rows.length > 0 && fieldOptions.map(f => {
                const d = fieldsDetailedFor(commandCharts, commandName)[f] || {};
                const g = d.grouping_var
                  ? ` · grouped by ${d.grouping_var} (${d.grouping_agg || 'sum'})`
                  : '';
                return (
                  <option key={f} value={f}>
                    {f} · {TYPE_META[fieldType(fields, f)]?.label || 'auto #'} · {CHART_TYPE_META[chartTypeFor(commandCharts, commandName, f)] || '📊 barplot'}{g}
                  </option>
                );
              })}
            </select>
          </label>
        )}
      </div>
      {mode !== 'summary' && (
        // R6-4(D): the summary-view meta line is GONE (the R6-8 2-slice
        // donut makes it stale; the title carries identity). The functional
        // field-type / grouped-by / duration-unit / calendar hints stay for
        // the pinned-field mode — a meta span that would end up empty is
        // removed entirely, leaving no stray separators.
        <div className="small mb-2" style={{ color: '#6c757d' }}>
          {field && TYPE_META[selType]
            ? `field type ${selType}${selEnum ? ` (enum: ${selEnum.join(' / ')})` : ''} drives the plot`
            : 'field chart_type resolves the plot (default: barplot)'}
          {groupMeta ? ` · grouped by ${groupMeta.gv} (${groupMeta.ga} of ${groupMeta.servers} server${groupMeta.servers === 1 ? '' : 's'})` : ''}
          {renderer === 'durbar' ? ` · values are elapsed seconds (C3), axis unit: ${durUnit === 'auto' ? 'auto' : durUnit}` : ''}
          {renderer === 'calendar' ? ' · click an entry to export a .ics ("Update password") for your OS calendar' : ''}
        </div>
      )}
      {chart}
    </div>
  );
}
