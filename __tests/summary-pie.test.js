'use strict';

/**
 * R4 item 9 / R5-3 — frontend/src/lib/chart-summary.js (pure ESM; exercised
 * via a node child process, same pattern as envelope-rows.test.js):
 *   summaryQuartet keeps the export name but reduces to the THREE plotted
 *   pie keys (R5-3): Expected is a KPI/manifest concept only and is dropped
 *   as an unknown key, along with null/undefined/non-finite values;
 *   summaryPieSpec → { labels, series, colors, empty } with
 *   - 3-slice canonical order Received → Succeeded → Failed when all values
 *     are present,
 *   - one fewer slice when a value is null/undefined,
 *   - empty: true when every present slice is ≤ 0 (or nothing is present),
 *   - no nulls in series, colors.length === labels.length (named colors:
 *     PALETTE[1] #6610f2 + SUCCESS_COLOR #198754 + ERROR_COLOR #dc3545 —
 *     #0d6efd is NOT re-indexed into the donut).
 */
const path = require('path');
const { execFileSync } = require('child_process');

const PROJECT_ROOT = path.join(__dirname, '..');

const ESM_PROBE = `
import { summaryQuartet, summaryPieSpec } from './frontend/src/lib/chart-summary.js';

const out = {};

// Full quartet input → Expected DROPPED at the pie layer; 3 canonical slices.
out.full = summaryPieSpec({ expected: 4, received: 3, succeeded: 2, failed: 1 });

// undefined entries drop too; aligned colors.
out.succeededUndefined = summaryPieSpec({ expected: 4, received: 3, succeeded: undefined, failed: 0 });

// All present values ≤ 0 → empty: true (zeroes still form slices).
out.allZero = summaryPieSpec({ expected: 0, received: 0, succeeded: 0, failed: 0 });

// Nothing present → empty: true, no slices.
out.none = summaryPieSpec({ expected: null, received: undefined, succeeded: null, failed: undefined });

// Mixed positive + non-positive → NOT empty.
out.mixed = summaryPieSpec({ received: 5, failed: 0 });

// Unknown keys are ignored; quartet drops non-pie keys (expected!) + nulls,
// keeps canonical order of the plotted keys.
out.quartet = summaryQuartet({ expected: 4, received: 3, succeeded: 2, failed: 0, junk: 99 });

process.stdout.write(JSON.stringify(out));
`;

describe('chart-summary.summaryPieSpec (R4 item 9 / R5-3)', () => {
  let out;
  beforeAll(() => {
    const stdout = execFileSync(
      process.execPath,
      ['--input-type=module', '-e', ESM_PROBE],
      { cwd: PROJECT_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
    out = JSON.parse(stdout);
  }, 30000);

  test('expected is never a slice: 4-key input plots 3 slices in canonical order', () => {
    expect(out.full.labels).toEqual(['Received', 'Succeeded', 'Failed']);
    expect(out.full.series).toEqual([3, 2, 1]);
    expect(out.full.empty).toBe(false);
  });

  test('undefined entries drop, colors stay aligned with labels', () => {
    expect(out.succeededUndefined.labels).toEqual(['Received', 'Failed']);
    expect(out.succeededUndefined.series).toEqual([3, 0]);
    expect(out.succeededUndefined.colors).toHaveLength(out.succeededUndefined.labels.length);
    expect(out.succeededUndefined.empty).toBe(false);
  });

  test('all slices ≤ 0 → empty: true (zeroes are kept, nothing is null)', () => {
    expect(out.allZero.empty).toBe(true);
    expect(out.allZero.series).toEqual([0, 0, 0]);
    expect(out.allZero.series.some(v => v === null)).toBe(false);
  });

  test('no values present → empty: true with no slices', () => {
    expect(out.none.empty).toBe(true);
    expect(out.none.labels).toEqual([]);
    expect(out.none.series).toEqual([]);
    expect(out.none.colors).toEqual([]);
  });

  test('any positive slice → not empty', () => {
    expect(out.mixed.empty).toBe(false);
    expect(out.mixed.series).toEqual([5, 0]);
  });

  test('no nulls in series; colors.length === labels.length (all cases)', () => {
    for (const spec of [out.full, out.succeededUndefined, out.allZero, out.none, out.mixed]) {
      expect(spec.series.some(v => v === null || v === undefined)).toBe(false);
      expect(spec.colors).toHaveLength(spec.labels.length);
    }
  });

  test('named slice colors: Received #6610f2, Succeeded #198754, Failed #dc3545', () => {
    expect(out.full.colors).toEqual(['#6610f2', '#198754', '#dc3545']);
  });

  test('summaryQuartet drops expected (non-pie) + junk + nulls, keeps canonical order (R5-3 intent pin)', () => {
    expect(out.quartet).toEqual({ received: 3, succeeded: 2, failed: 0 });
  });
});