// src/lib/theme.js — ApexCharts theming from the STYLE.md §4 palette.
// Grid #dee2e6, data series #0d6efd / #6610f2 / #495057 / #ced4da,
// error markers #dc3545. Wireframe SVG charts are placeholders; these
// options produce their implemented ApexCharts equivalents.

export const PALETTE = ['#0d6efd', '#6610f2', '#495057', '#ced4da'];
export const DONUT_PALETTE = ['#495057', '#ced4da'];
export const ERROR_COLOR = '#dc3545';
// R4 item 9 — success green for the summary donut's 'Succeeded' slice
// (matches the app's badge-ok tone; kept distinct from PALETTE).
export const SUCCESS_COLOR = '#198754';
export const GRID_COLOR = '#dee2e6';
export const FORE_COLOR = '#495057';

/** Base ApexCharts options (light theme) — spread + override per widget. */
export function apexOptions({ type = 'bar', height = 280, colors = PALETTE } = {}) {
  return {
    chart: {
      type,
      height,
      background: 'transparent',
      foreColor: FORE_COLOR,
      fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif'
    },
    colors,
    grid: { borderColor: GRID_COLOR, strokeDashArray: 4 },
    dataLabels: { enabled: false },
    tooltip: { theme: 'light' }
  };
}
