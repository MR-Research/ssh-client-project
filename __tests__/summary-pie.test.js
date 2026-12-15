'use strict';

/**
 * R4 item 9 — frontend/src/lib/chart-summary.js (pure ESM; exercised via a
 * node child process, same pattern as envelope-rows.test.js):
 *   summaryQuartet drops null/undefined entries;
 *   summaryPieSpec → { labels, series, colors, empty } with
 *   - 4-slice canonical order Expected → Received → Succeeded → Failed when
 *     all values are present,
 *   - one fewer slice when a value is null/undefined,
 *   - empty: true when every present slice is ≤ 0 (or nothing is present),
 *   - no nulls in series, colors.length === labels.length (palette reuse:
 *     PALETTE[0]/PALETTE[1] + SUCCESS_COLOR #198754 + ERROR_COLOR #dc3545).
 */
const path = require('path');
const { execFileSync } = require('child_process');

const PROJECT_ROOT = path.join(__dirname, '..');

const ESM_PROBE = `
import { summaryQuartet, summaryPieSpec } from './frontend/src/lib/chart-summary.js';

const out = {};

// Full quartet → 4 slices in canonical order.
out.full = summaryPieSpec({ expected: 4, received: 3, succeeded: 2, failed: 1 });

// expected null → 3 slices (the live-run shape: no expected yet).
out.expectedNull = summaryPieSpec({ expected: null, received: 3, succeeded: 2, failed: 1 });

// undefined entries drop too; aligned colors.
out.succeededUndefined = summaryPieSpec({ expected: 4, received: 3, succeeded: undefined, failed: 0 });

// All present values ≤ 0 → empty: true (zeroes still form slices).
out.allZero = summaryPieSpec({ expected: 0, received: 0, succeeded: 0, failed: 0 });

// Nothing present → empty: true, no slices.
out.none = summaryPieSpec({ expected: null, received: undefined, succeeded: null, failed: undefined });

// Mixed positive + non-positive → NOT empty.
out.mixed = summaryPieSpec({ received: 5, failed: 0 });

// Unknown keys are ignored; quartet keeps canonical order, drops nulls.
out.quartet = summaryQuartet({ expected: null, received: 3, succeeded: 2, failed: 0, junk: 99 });

process.stdout.write(JSON.stringify(out));
`;

describe('chart-summary.summaryPieSpec (R4 item 9)', () => {
  let out;
  beforeAll(() => {
    const stdout = execFileSync(
      process.execPath,
      ['--input-type=module', '-e', ESM_PROBE],
      { cwd: PROJECT_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
    out = JSON.parse(stdout);
  }, 30000);

  test('all four values present → 4 slices in canonical order', () => {
    expect(out.full.labels).toEqual(['Expected', 'Received', 'Succeeded', 'Failed']);
    expect(out.full.series).toEqual([4, 3, 2, 1]);
    expect(out.full.empty).toBe(false);
  });

  test('null expected → 3 slices (live-run shape)', () => {
    expect(out.expectedNull.labels).toEqual(['Received', 'Succeeded', 'Failed']);
    expect(out.expectedNull.series).toEqual([3, 2, 1]);
  });

  test('undefined entries drop, colors stay aligned with labels', () => {
    expect(out.succeededUndefined.labels).toEqual(['Expected', 'Received', 'Failed']);
    expect(out.succeededUndefined.series).toEqual([4, 3, 0]);
    expect(out.succeededUndefined.colors).toHaveLength(out.succeededUndefined.labels.length);
    expect(out.succeededUndefined.empty).toBe(false);
  });

  test('all slices ≤ 0 → empty: true (zeroes are kept, nothing is null)', () => {
    expect(out.allZero.empty).toBe(true);
    expect(out.allZero.series).toEqual([0, 0, 0, 0]);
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
    for (const spec of [out.full, out.expectedNull, out.succeededUndefined, out.allZero, out.none, out.mixed]) {
      expect(spec.series.some(v => v === null || v === undefined)).toBe(false);
      expect(spec.colors).toHaveLength(spec.labels.length);
    }
  });

  test('success/failure slices use SUCCESS_COLOR / ERROR_COLOR from theme', () => {
    expect(out.full.colors).toEqual(['#0d6efd', '#6610f2', '#198754', '#dc3545']);
  });

  test('summaryQuartet drops null/undefined and unknown keys (canonical order)', () => {
    expect(out.quartet).toEqual({ received: 3, succeeded: 2, failed: 0 });
  });
});
