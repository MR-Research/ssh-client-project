/**
 * src/lib/chart-summary.js — pure helpers for the R4 item-9 summary donut
 * (the "All commands" / unpinned view of the Run Detail chart panel).
 *
 * R6-8: the donut has exactly TWO slices — Succeeded, Failed.
 * Received is no longer a slice; Expected is a KPI/manifest concept only —
 * neither ever plots. (RunDetail's call site still passes the 4-key
 * { expected, received, succeeded, failed } object — each a number or
 * null/undefined; `summaryQuartet` keeps the export name but now keeps ONLY
 * the two pie keys — received/expected (and any other non-pie keys) drop as
 * unknown, and null/undefined/non-finite entries among the pie keys drop as
 * before; canonical order preserved.) `summaryPieSpec` turns the remainder
 * into a ready-to-plot pie spec: { labels, series, colors, empty }.
 *
 * Named colors retained (theme.js): Succeeded SUCCESS_COLOR #198754,
 * Failed ERROR_COLOR #dc3545.
 * `colors.length === labels.length` always; `empty` is true when there are
 * no positive slices (all present values ≤ 0, or all null).
 */
import { ERROR_COLOR, SUCCESS_COLOR } from './theme.js';

/** Canonical pie slice order + display labels + colors (2 slices — R6-8). */
const PIE_SLICES = [
  ['succeeded', 'Succeeded', SUCCESS_COLOR],
  ['failed', 'Failed', ERROR_COLOR]
];

const PIE_KEYS = PIE_SLICES.map(([key]) => key);

/**
 * Reduce the caller's summary object to the two plotted donut keys
 * (R6-8: Succeeded, Failed). Export name kept for the unchanged RunDetail
 * call site — non-pie keys (notably `received` and `expected`, the latter a
 * KPI/manifest concept) fall out as unknown keys and are dropped here, along
 * with null/undefined (and non-finite) values. The KPI cards still display
 * Received/Expected from the raw values; only the donut loses them.
 * @param {{expected?:number|null, received?:number|null,
 *          succeeded?:number|null, failed?:number|null}} [q]
 * @returns {object} only the present, finite pie keys (canonical order)
 */
export function summaryQuartet(q = {}) {
  const out = {};
  for (const key of PIE_KEYS) {
    const v = q[key];
    if (v != null && Number.isFinite(v)) out[key] = v;
  }
  return out;
}

/**
 * Pie spec for the summary donut.
 * @returns {{labels: string[], series: number[], colors: string[], empty: boolean}}
 *   labels/series/colors are aligned per present slice (Succeeded → Failed
 *   — 2 slices; Received/Expected never plot); `empty: true` when every
 *   present slice is ≤ 0 (or nothing is present) — the chart panel renders
 *   a placeholder then.
 */
export function summaryPieSpec(q = {}) {
  const quartet = summaryQuartet(q);
  const labels = [];
  const series = [];
  const colors = [];
  for (const [key, label, color] of PIE_SLICES) {
    if (!Object.prototype.hasOwnProperty.call(quartet, key)) continue;
    labels.push(label);
    series.push(quartet[key]);
    colors.push(color);
  }
  const empty = series.length === 0 || series.every(v => v <= 0);
  return { labels, series, colors, empty };
}
