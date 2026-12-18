'use strict';

/**
 * R4 item 9 / R6-8 — frontend/src/lib/chart-summary.js (pure ESM; exercised
 * via a node child process, same pattern as envelope-rows.test.js).
 *
 * R6-8 (supersedes the ROUND-5 R5-3 3-slice pins): the donut has exactly
 * TWO slices — Succeeded, Failed. `received` (like `expected` and any other
 * non-pie key) is NEVER a pie slice: summaryQuartet keeps the export name
 * but now keeps ONLY the two pie keys — received/expected/junk drop as
 * unknowns, null/undefined/non-finite entries among the pie keys drop as
 * before. `summaryPieSpec` → { labels, series, colors, empty }:
 *   - 2-slice canonical order Succeeded → Failed when both values are
 *     present (the 4-key RunDetail call-site shape still works),
 *   - one fewer slice when a pie value is null/undefined,
 *   - empty: true when every present slice is ≤ 0 (or nothing is present),
 *   - no nulls in series, colors.length === labels.length (named colors:
 *     SUCCESS_COLOR #198754 + ERROR_COLOR #dc3545 — no re-indexing).
 */
const path = require('path');
const { execFileSync } = require('child_process');

const PROJECT_ROOT = path.join(__dirname, '..');

const ESM_PROBE = `
import { summaryQuartet, summaryPieSpec } from './frontend/src/lib/chart-summary.js';

const out = {};

// Full 4-key call-site object (RunDetail shape) → received + expected DROPPED
// at the pie layer; exactly 2 canonical slices.
out.full = summaryPieSpec({ expected: 4, received: 3, succeeded: 2, failed: 1 });

// INTENT PIN: a received-only payload (or one with received present) must
// NEVER plot received as a slice.
out.receivedPresent = summaryPieSpec({ received: 9, succeeded: 2, failed: 1 });

// Pie-value undefined entries drop; aligned colors.
out.succeededUndefined = summaryPieSpec({ received: 3, succeeded: undefined, failed: 2 });

// All present values ≤ 0 → empty: true (zeroes still form slices).
out.allZero = summaryPieSpec({ received: 0, succeeded: 0, failed: 0 });

// Nothing present → empty: true, no slices.
out.none = summaryPieSpec({ received: null, succeeded: null, failed: undefined });

// Mixed positive + non-positive among pie keys → NOT empty.
out.mixed = summaryPieSpec({ received: 5, succeeded: 0, failed: 2 });

// Unknown keys are ignored: quartet keeps ONLY the two pie keys
// (received/expected/junk all drop), canonical order preserved.
out.quartet = summaryQuartet({ expected: 4, received: 3, succeeded: 2, failed: 1, junk: 99 });

// Non-finite pie values drop (finite-only guarantee).
out.quartetNonFinite = summaryQuartet({ received: 3, succeeded: NaN, failed: Infinity });

process.stdout.write(JSON.stringify(out));
`;

describe('chart-summary.summaryPieSpec (R4 item 9 / R6-8)', () => {
  let out;
  beforeAll(() => {
    const stdout = execFileSync(
      process.execPath,
      ['--input-type=module', '-e', ESM_PROBE],
      { cwd: PROJECT_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
    out = JSON.parse(stdout);
  }, 30000);

  test('4-key call-site shape plots exactly 2 slices in canonical order', () => {
    expect(out.full.labels).toEqual(['Succeeded', 'Failed']);
    expect(out.full.series).toEqual([2, 1]);
    expect(out.full.empty).toBe(false);
  });

  test('INTENT PIN: received is NEVER a slice (R6-8)', () => {
    expect(out.receivedPresent.labels).toEqual(['Succeeded', 'Failed']);
    expect(out.receivedPresent.series).toEqual([2, 1]);
    expect(out.full.labels).not.toContain('Received');
    expect(out.receivedPresent.labels).not.toContain('Received');
  });

  test('undefined pie entries drop, colors stay aligned with labels', () => {
    expect(out.succeededUndefined.labels).toEqual(['Failed']);
    expect(out.succeededUndefined.series).toEqual([2]);
    expect(out.succeededUndefined.colors).toHaveLength(out.succeededUndefined.labels.length);
    expect(out.succeededUndefined.empty).toBe(false);
  });

  test('all slices ≤ 0 → empty: true (zeroes are kept, nothing is null)', () => {
    expect(out.allZero.empty).toBe(true);
    expect(out.allZero.series).toEqual([0, 0]);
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
    expect(out.mixed.series).toEqual([0, 2]);
  });

  test('no nulls in series; colors.length === labels.length (all cases)', () => {
    for (const spec of [out.full, out.receivedPresent, out.succeededUndefined, out.allZero, out.none, out.mixed]) {
      expect(spec.series.some(v => v === null || v === undefined)).toBe(false);
      expect(spec.colors).toHaveLength(spec.labels.length);
    }
  });

  test('named slice colors: Succeeded #198754, Failed #dc3545', () => {
    expect(out.full.colors).toEqual(['#198754', '#dc3545']);
  });

  test('summaryQuartet keeps ONLY the two pie keys: received/expected/junk drop (R6-8 intent pin)', () => {
    expect(out.quartet).toEqual({ succeeded: 2, failed: 1 });
    expect(out.quartet).not.toHaveProperty('received');
    expect(out.quartet).not.toHaveProperty('expected');
    expect(out.quartet).not.toHaveProperty('junk');
  });

  test('non-finite pie values (NaN/Infinity) drop like nulls', () => {
    expect(out.quartetNonFinite).toEqual({});
  });
});
