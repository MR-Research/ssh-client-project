'use strict';

/**
 * Array-output support (calendar chart_type / get_pw_expiry_dates):
 *  - backend createSummarizeWriter keeps JSON-array json_responses under
 *    json_response['_items'] instead of dropping them to an _error shell;
 *  - frontend lib/metrics.js expands array outputs (raw or _items-wrapped)
 *    into one row per object element via envelopeRows/flattenEnvelopes/
 *    flattenSnapshot. The ESM module is exercised via a node child process
 *    (same pattern as schema-parity.test.js).
 */
const path = require('path');
const { execFileSync } = require('child_process');

const PROJECT_ROOT = path.join(__dirname, '..');

const AD_USERS = [
  { UserName: '09429492', DisplayName: 'David Cantú', PasswordExpires: '2026-12-23 13:04:33' },
  { UserName: '09372515', DisplayName: 'Jennifer Castillo', PasswordExpires: '2026-12-08 17:33:14' },
  { UserName: '09405809', DisplayName: 'Jorge Metri', PasswordExpires: '2026-12-11 16:09:43' }
];

// ── Backend: summarizer retains array outputs under `_items` ────────────────

describe('createSummarizeWriter — array json_response retention', () => {
  let serverMod;

  function makeRes() {
    const writes = [];
    return { writes, json() { return JSON.parse(writes.join('')); }, write(s) { writes.push(s); }, end() {} };
  }

  beforeAll(() => {
    const savedMode = process.env.MOCK_MODE;
    process.env.MOCK_MODE = '0';
    jest.resetModules();
    serverMod = require(path.join(PROJECT_ROOT, 'server.js'));
    if (savedMode === undefined) delete process.env.MOCK_MODE; else process.env.MOCK_MODE = savedMode;
  });

  test('array json_response is kept under _items (not dropped to _error)', () => {
    const res = makeRes();
    const writer = serverMod.createSummarizeWriter(res, 0, 1); // expected=1 → final flush on first result
    writer({
      _ssh_status: true,
      _ssh_error: null,
      server: { host: '10.0.0.215', port: 22, user: 'u', name: 'WIN-AD-01', platform: 'windows', site: 'Main' },
      command_list: ['get_pw_expiry_dates'],
      json_response: AD_USERS,
      commandName: 'get_pw_expiry_dates'
    });
    const snapshot = JSON.parse(res.writes.join('')).get_pw_expiry_dates.windows['10.0.0.215'].json_response;
    expect(Array.isArray(snapshot._items)).toBe(true);
    expect(snapshot._items).toHaveLength(3);
    expect(snapshot._items[0].UserName).toBe('09429492');
    expect(snapshot._error).toBeUndefined();
  });

  test('object json_response still merges flat metrics (no regression)', () => {
    const res = makeRes();
    const writer = serverMod.createSummarizeWriter(res, 0, 1);
    writer({
      _ssh_status: true,
      _ssh_error: null,
      server: { host: '10.0.0.40', port: 22, user: 'u', name: 'LIN-01', platform: 'linux', site: 'Main' },
      command_list: ['get_server_stats'],
      json_response: { 'CPU Usage (%)': '12 %' },
      commandName: 'get_server_stats'
    });
    const snapshot = JSON.parse(res.writes.join('')).get_server_stats.linux['10.0.0.40'].json_response;
    expect(snapshot['CPU Usage (%)']).toBe('12 %');
    expect(snapshot._items).toBeUndefined();
  });
});

// ── Frontend ESM mirror: row expansion ──────────────────────────────────────

const ESM_PROBE = `
import { envelopeRows, flattenEnvelopes, flattenSnapshot } from './frontend/src/lib/metrics.js';

const AD_USERS = ${JSON.stringify(AD_USERS)};

const env = (json_response, extra = {}) => ({
  _ssh_status: true,
  _ssh_error: null,
  server: { host: '10.0.0.215', port: 22, user: 'u', name: 'WIN-AD-01', platform: 'windows', site: 'Main' },
  commandName: 'get_pw_expiry_dates',
  json_response,
  ...extra
});

const out = {};

// 1. Raw array json_response → one row per element, with label + itemIndex.
const expanded = envelopeRows(env(AD_USERS));
out.rawArray = {
  count: expanded.length,
  firstMetricsIsElement: JSON.stringify(expanded[0].metrics) === JSON.stringify(AD_USERS[0]),
  label: expanded[0].label,
  serverId: expanded[0].serverId,
  indexes: expanded.map(r => r.itemIndex)
};

// 2. _items-wrapped (summarize wire form) → same expansion.
out.itemsWrapped = envelopeRows(env({ _items: AD_USERS })).length;

// 3. Object output → single-row legacy behaviour, no itemIndex/label.
const single = envelopeRows(env({ 'CPU Usage (%)': '12 %' }));
out.object = { count: single.length, hasItemIndex: 'itemIndex' in single[0], metrics: single[0].metrics };

// 4. Non-object elements are filtered; scalars-only array → one empty row.
out.scalarsOnly = envelopeRows(env([1, 2, 3]))[0].metrics;
out.mixed = envelopeRows(env([null, AD_USERS[1], 'junk'])).map(r => r.label);

// 5. flattenEnvelopes / flattenSnapshot go through the same expansion.
out.flattenEnvelopesCount = flattenEnvelopes([env({}), env(AD_USERS)]).length;
out.flattenSnapshotCount = flattenSnapshot({
  get_pw_expiry_dates: {
    windows: { '10.0.0.215': { site: 'Main', _ssh_status: true, _ssh_error: null, json_response: { _items: AD_USERS } } }
  }
}).length;

process.stdout.write(JSON.stringify(out));
`;

describe('metrics.js envelopeRows — array-output expansion (ESM)', () => {
  let out;
  beforeAll(() => {
    const stdout = execFileSync(
      process.execPath,
      ['--input-type=module', '-e', ESM_PROBE],
      { cwd: PROJECT_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
    out = JSON.parse(stdout);
  }, 30000);

  test('raw array json_response expands to one labelled row per element', () => {
    expect(out.rawArray.count).toBe(3);
    expect(out.rawArray.firstMetricsIsElement).toBe(true);
    expect(out.rawArray.label).toBe('David Cantú');
    expect(out.rawArray.serverId).toBe('WIN-AD-01');
    expect(out.rawArray.indexes).toEqual([0, 1, 2]);
  });

  test('_items-wrapped arrays expand identically', () => {
    expect(out.itemsWrapped).toBe(3);
  });

  test('object outputs stay single rows (no regression)', () => {
    expect(out.object.count).toBe(1);
    expect(out.object.hasItemIndex).toBe(false);
    expect(out.object.metrics['CPU Usage (%)']).toBe('12 %');
  });

  test('non-object elements are filtered; scalars-only arrays give one empty row', () => {
    expect(out.scalarsOnly).toEqual({});
    expect(out.mixed).toEqual(['Jennifer Castillo']);
  });

  test('flattenEnvelopes and flattenSnapshot use the same expansion', () => {
    // 1 empty-object envelope (1 row) + 3 AD users = 4
    expect(out.flattenEnvelopesCount).toBe(4);
    expect(out.flattenSnapshotCount).toBe(3);
  });
});

// ── Schema enum pin: 'calendar' is a first-class chart_type on both modules ─

describe("SUPPORTED_CHART_TYPES includes 'calendar' (parity)", () => {
  const backend = require('../lib/schema.js');

  test('backend accepts calendar per-field (R4-a: field-level only, no command-level key)', () => {
    expect(backend.SUPPORTED_CHART_TYPES).toContain('calendar');
    expect(backend.fieldSpec({ type: 'datetime', chart_type: 'calendar' }).chart_type).toBe('calendar');
    const schema = {
      // a legacy command-level chart_type must be ignored/stripped under R4-a
      chart_type: 'scatter',
      fields: { PasswordExpires: { type: 'datetime', chart_type: 'calendar' } }
    };
    const built = backend.getSchema(
      { command_settings: { get_pw_expiry_dates: schema } },
      'get_pw_expiry_dates'
    );
    expect(built).not.toHaveProperty('chart_type');
    expect(built.fieldsDetailed.PasswordExpires.chart_type).toBe('calendar');
  });

  test('frontend mirror lists calendar too (source pin)', () => {
    const fs = require('fs');
    const src = fs.readFileSync(path.join(PROJECT_ROOT, 'frontend/src/lib/schema.js'), 'utf8');
    expect(src).toMatch(/SUPPORTED_CHART_TYPES\s*=\s*\[[^\]]*'calendar'/);
  });
});