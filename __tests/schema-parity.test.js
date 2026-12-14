/**
 * Schema parity test: backend lib/schema.js (CommonJS) and the frontend
 * mirror frontend/src/lib/schema.js (ESM) must coerce an identical fixture
 * matrix. The ESM module is exercised via a node child process.
 */
const { execFileSync } = require('child_process');
const path = require('path');
const backend = require('../lib/schema.js');

const MATRIX = [
  // [type, value]
  ['percentage', '44.27 %'], ['percentage', '1,234.5'], ['percentage', 44.27],
  ['percentage', 'n/a'], ['percentage', null],
  ['datetime', '2026-06-11T14:30:05Z'], ['datetime', '2026-06-11 14:30:05'],
  ['datetime', 1781181005000], ['datetime', 1781181005],
  ['datetime', '11 Jun 2026 14:30'], ['datetime', 'not a date'],
  ['date', '2026-06-11'], ['date', '2026-06-11T14:30:05Z'], ['date', '2026-12-01x'],
  ['time', '14:31:22'], ['time', '2:30 PM'], ['time', '12:05 AM'], ['time', 'nope'],
  ['categorical', '  healthy  '], ['categorical', 42], ['categorical', null],
  ['binary', 'enabled'], ['binary', 'disabled'], ['binary', '1'], ['binary', '0'],
  ['binary', 'YES'], ['binary', 'off'], ['binary', 'maybe'], ['binary', 2],
  ['boolean', 'true'], ['boolean', 'FALSE'], ['boolean', 'maybe'],
  ['number', '8.42 %'], ['number', 63.95], ['number', 'x'],
  ['string', 42], ['string', null],
  ['', 'passthrough'], ['weirdtype', 'passthrough']
];

// C3 (Round-3 item 7): duration coercion returns SECONDS on BOTH modules
// (backend lib/schema.js flipped after the frontend mirror) — duration cells
// are strict parity fixtures like the rest of the matrix.
const DURATION_MATRIX = [
  ['duration', '127 Days, 3 Hours, 42 Minutes'], // → 10986120 s (was 183102 min)
  ['duration', '2d 3h'],                          // → 183600 s (was 3060 min)
  ['duration', 90],                               // bare number = seconds now
  ['duration', '5 Days'],                         // → 432000 s (was 7200 min)
  ['duration', '3600s'],                          // → 3600 s
  ['duration', '3600'],                           // → 3600 s
  ['duration', '3.5h'],                           // → 12600 s (fractions)
  ['duration', '1.5d'],                           // → 129600 s (fractions)
  ['duration', '-3d'],                            // → -259200 s (sign honoured)
  ['duration', '63.5'],                           // → 63.5 s (decimal bare)
  ['duration', '1y'],                             // passthrough (unknown unit)
  ['duration', 'garbage']                         // passthrough
];

const DURATION_RESULT_CASES = [
  {
    fields: { 'U': 'duration' },
    obj: { U: '1h', Z: 1 }
  }
];

const RESULT_CASES = [
  {
    fields: { 'A': 'percentage', 'B': 'string', 'C': { type: 'categorical', enum: ['x', 'y'] } },
    obj: { A: '57.2 %', B: 'x', C: ' x ', D: 'untouched' }
  },
  {
    fields: { 'T': 'binary', 'D2': 'datetime' },
    obj: { T: 'enabled', D2: '2026-06-11 09:00:00' }
  }
];

// C2 (Round-3 item 6) → R4-a (Round 4): per-field chart resolution —
// command-level chart_type is REMOVED (no fallback remains), so the chart-map
// builder no longer injects a command-level value. chartTypeFor 3-arg
// (fieldsDetailed path, else raw fields) and 2-arg (→ 'barplot') plus the
// fieldsDetailed computation must match between backend and frontend.
// R4-a new keys: fieldSpec gains hidden/grouping_var/grouping_agg; grouping
// targets are cross-validated at resolution time (reserved-token pass-through,
// self-ref drop, unknown-target drop, invalid-agg drop) and fieldHidden is a
// new export — all pinned in the matrix below.
const CHART_CONFIG = {
  command_settings: {
    cmd_legacy: {
      fields: { A: 'percentage', B: 'number' }  // no per-field chart_type → all 'barplot'
    },
    cmd_mixed: {
      fields: {
        A: { type: 'number', chart_type: 'scatter' },  // { type, chart_type }
        B: 'number',                                   // undeclared → 'barplot' (silent)
        C: { chart_type: 'pie' },                      // { chart_type } alone
        D: { type: 'categorical', enum: ['x'], chart_type: 'donut' }, // invalid → warn → 'barplot'
        E: { type: '', enum: ['y'] },                  // enums-map fallback below
        G: { type: 'number', grouping_var: 'site' },                  // reserved token → kept, no agg key
        H: { type: 'number', grouping_var: 'A', grouping_agg: 'mean' }, // sibling → kept
        I: { type: 'number', grouping_var: 'I' },                      // self-ref → drop
        J: { type: 'number', grouping_var: 'nope' },                   // unknown target → drop
        K: { type: 'number', grouping_var: 'A', grouping_agg: 'median' }, // invalid agg → agg dropped only
        L: { type: 'number', grouping_var: 7 },                       // non-string → drop
        XH: { type: 'number', hidden: true },                          // hidden → key present
        XF: { type: 'number', hidden: false }                          // hidden:false → key absent
      },
      enums: { E: ['p', 'q'] }
    },
    cmd_bare: { fields: { G: 'string' } }
  }
};
const CHART_COMMANDS = ['cmd_legacy', 'cmd_mixed', 'cmd_bare'];
const CHART_CALLS = [
  ['cmd_legacy', 'A'], ['cmd_legacy', 'B'], ['cmd_legacy', 'nope'],
  ['cmd_mixed', 'A'], ['cmd_mixed', 'B'], ['cmd_mixed', 'C'],
  ['cmd_mixed', 'D'], ['cmd_mixed', 'E'],
  ['cmd_mixed', 'G'], ['cmd_mixed', 'I'], ['cmd_mixed', 'XH'],
  ['cmd_bare', 'G'], ['cmd_missing', 'z'], ['not_a_command', 'f']
];

// R4-a new-key parity: fieldSpec normalization (hidden / grouping_var /
// grouping_agg) must be identical on both modules.
const SPEC_CASES = [
  { type: 'number', hidden: true },
  { type: 'number', hidden: false },
  { type: 'number' },
  'number',
  { type: 'number', grouping_var: ' site ' },
  { type: 'number', grouping_var: 42 },
  { type: 'number', grouping_var: '   ' },
  { type: 'number', grouping_var: null },
  { type: 'number', grouping_agg: 'mean' },
  { type: 'number', grouping_agg: 'sum' },
  { type: 'number', grouping_agg: 'median' },
  { type: 'number', grouping_var: 'site', grouping_agg: 'mean' }
];

// R4-a new export: fieldHidden(fields, name) → boolean on both modules.
const HIDDEN_FIELDS = {
  H1: { type: 'number', hidden: true },
  H2: { type: 'number', hidden: false },
  H3: 'number'
};
const HIDDEN_NAMES = ['H1', 'H2', 'H3', 'missing', ''];

describe('lib/schema.js — extended type system', () => {
  const cfg = {
    commands: ['c'],
    command_settings: {
      c: {
        chart_type: 'pie',
        fields: { P: 'percentage', U: 'duration', H: { type: 'categorical', enum: ['a', 'b'] } },
        enums: { Legacy: ['x', 'y'] }
      }
    }
  };

  test('SUPPORTED_TYPES exposes the full vocabulary', () => {
    expect(backend.SUPPORTED_TYPES).toEqual(expect.arrayContaining([
      'string', 'number', 'boolean', 'percentage', 'duration',
      'datetime', 'date', 'time', 'categorical', 'binary'
    ]));
  });

  test('getSchema returns fields + enums + fieldsDetailed (R4-a: top-level chart_type removed)', () => {
    const s = backend.getSchema(cfg, 'c');
    expect(s).not.toHaveProperty('chart_type');
    expect(backend.fieldType(s.fields, 'H')).toBe('categorical');
    expect(backend.fieldEnum(s.fields, 'H')).toEqual(['a', 'b']);
    expect(backend.fieldEnum(s.fields, 'Legacy', s.enums)).toEqual(['x', 'y']);
  });

  test('percentage strips units; duration → seconds; object-form coerce', () => {
    expect(backend.coerceValue('44.27 %', 'percentage')).toBe(44.27);
    expect(backend.coerceValue('127 Days, 3 Hours, 42 Minutes', 'duration')).toBe(10986120);
    expect(backend.coerceValue('2d 3h', 'duration')).toBe(183600);
    expect(backend.coerceValue('2:30 PM', 'time')).toBe('14:30:00');
    expect(backend.coerceValue('enabled', 'binary')).toBe(true);
    expect(backend.coerceValue('disabled', 'binary')).toBe(false);
    expect(backend.coerceValue('0/1-ish', 'binary')).toBe('0/1-ish');
    expect(backend.coerceResult(
      { P: 'percentage', U: 'duration' }, { P: '57.2 %', U: '1h', Z: 1 }
    )).toEqual({ P: 57.2, U: 3600, Z: 1 });
  });

  test('datetime/date/time normalize; unconvertible passthrough', () => {
    expect(backend.coerceValue('2026-06-11T14:30:05Z', 'datetime')).toBe('2026-06-11T14:30:05.000Z');
    expect(backend.coerceValue('2026-06-11 garbage', 'date')).toBe('2026-06-11'); // tolerant prefix extraction
    expect(backend.coerceValue('12:05 AM', 'time')).toBe('00:05:00');
    expect(backend.coerceValue('cleaned', 'categorical')).toBe('cleaned');
  });
});

describe('backend ↔ frontend schema parity', () => {
  // Run the ESM mirror through node and compare every matrix cell.
  const script = `
    import * as fe from './frontend/src/lib/schema.js';
    const matrix = JSON.parse(process.argv[1]);
    const results = JSON.parse(process.argv[2]);
    const durationMatrix = JSON.parse(process.argv[3]);
    const durationResults = JSON.parse(process.argv[4]);
    const chartConfig = JSON.parse(process.argv[5]);
    const chartCommands = JSON.parse(process.argv[6]);
    const chartCalls = JSON.parse(process.argv[7]);
    const specCases = JSON.parse(process.argv[8]);
    const hiddenFields = JSON.parse(process.argv[9]);
    const hiddenNames = JSON.parse(process.argv[10]);
    const chartMap = {};
    for (const cmd of Object.keys(chartConfig.command_settings)) {
      const cs = chartConfig.command_settings[cmd];
      // R4-a: the served wire has no command-level chart_type — the builder
      // no longer injects one (legacy keys were dropped from the fixture).
      chartMap[cmd] = { fields: cs.fields || {}, enums: cs.enums || {} };
    }
    const out = {
      coerce: matrix.map(([t, v]) => String(fe.coerceValue(v, t))),
      coerceResult: results.map(rc => JSON.stringify(fe.coerceResult(rc.fields, rc.obj))),
      duration: durationMatrix.map(([, v]) => String(fe.coerceValue(v, 'duration'))),
      durationResult: durationResults.map(rc => JSON.stringify(fe.coerceResult(rc.fields, rc.obj))),
      ctLegacy: chartCommands.map(c => fe.chartTypeFor(chartMap, c)),
      ctPerField: chartCalls.map(([, cmd, f]) => fe.chartTypeFor(chartMap, cmd, f)),
      fieldsDetailed: chartCommands.map(c => JSON.stringify(fe.fieldsDetailedFor(chartMap, c))),
      fieldsDetailedServed: chartCommands.map(c => {
        const served = { [c]: { ...chartMap[c], fieldsDetailed: fe.fieldsDetailedFor(chartMap, c) } };
        return JSON.stringify(fe.fieldsDetailedFor(served, c));
      }),
      fieldsDetailedEmpty: JSON.stringify(fe.fieldsDetailedFor({ cmd_missing: {} }, 'cmd_missing')),
      specs: specCases.map(e => JSON.stringify(fe.fieldSpec(e))),
      hidden: hiddenNames.map(n => fe.fieldHidden(hiddenFields, n))
    };
    process.stdout.write(JSON.stringify(out));
  `;
  const raw = execFileSync(process.execPath, ['--input-type=module', '-e', script,
    JSON.stringify(MATRIX), JSON.stringify(RESULT_CASES),
    JSON.stringify(DURATION_MATRIX), JSON.stringify(DURATION_RESULT_CASES),
    JSON.stringify(CHART_CONFIG), JSON.stringify(CHART_COMMANDS), JSON.stringify(CHART_CALLS),
    JSON.stringify(SPEC_CASES), JSON.stringify(HIDDEN_FIELDS), JSON.stringify(HIDDEN_NAMES)],
    { cwd: path.join(__dirname, '..'), encoding: 'utf8' });
  const fe = JSON.parse(raw);

  const beCoerce = MATRIX.map(([t, v]) => String(backend.coerceValue(v, t)));
  const beResults = RESULT_CASES.map(rc => JSON.stringify(backend.coerceResult(rc.fields, rc.obj)));
  const beDuration = DURATION_MATRIX.map(([, v]) => String(backend.coerceValue(v, 'duration')));
  const beDurationResults = DURATION_RESULT_CASES.map(rc => JSON.stringify(backend.coerceResult(rc.fields, rc.obj)));

  const beChartMap = backend.buildSchemas(CHART_CONFIG, CHART_COMMANDS.concat(Object.keys(CHART_CONFIG.command_settings).filter(c => !CHART_COMMANDS.includes(c))));
  const beCtLegacy = CHART_COMMANDS.map(c => backend.chartTypeFor(beChartMap, c));
  const beCtPerField = CHART_CALLS.map(([, cmd, f]) => backend.chartTypeFor(beChartMap, cmd, f));
  const beFieldsDetailed = CHART_COMMANDS.map(c => JSON.stringify(backend.getSchema(CHART_CONFIG, c).fieldsDetailed));
  const beSpecs = SPEC_CASES.map(e => JSON.stringify(backend.fieldSpec(e)));
  const beHidden = HIDDEN_NAMES.map(n => backend.fieldHidden(HIDDEN_FIELDS, n));

  test('coerceValue identical on both modules for the whole fixture matrix', () => {
    MATRIX.forEach(([t, v], i) => {
      // real comparison: backend output must equal frontend output
      expect({ t, vIn: String(v), be: String(backend.coerceValue(v, t)) })
        .toEqual({ t, vIn: String(v), be: fe.coerce[i] });
    });
  });

  test('coerceResult identical on both modules incl. object-form field entries', () => {
    RESULT_CASES.forEach((rc, i) => {
      expect(JSON.parse(beResults[i])).toEqual(JSON.parse(fe.coerceResult[i]));
    });
  });

  test('C3: duration parity — SECONDS on both modules (pinned values)', () => {
    // Frozen C3 contract: numeric passthrough; "3600s"/"3600" → 3600;
    // "2d 3h" → 183600; "127 Days, 3 Hours, 42 Minutes" → 10986120.
    const pinned = {
      '127 Days, 3 Hours, 42 Minutes': '10986120',
      '2d 3h': '183600',
      '90': '90',
      '5 Days': '432000',
      '3600s': '3600',
      '3600': '3600',
      '3.5h': '12600',
      '1.5d': '129600',
      '-3d': '-259200',
      '63.5': '63.5',
      '1y': '1y',
      'garbage': 'garbage'
    };
    DURATION_MATRIX.forEach(([, v], i) => {
      expect({ vIn: String(v), fe: fe.duration[i], be: beDuration[i] })
        .toMatchObject({ vIn: String(v), fe: pinned[String(v)], be: pinned[String(v)] });
    });
  });

  test('C3: coerceResult duration is seconds on BOTH modules', () => {
    DURATION_RESULT_CASES.forEach((rc, i) => {
      expect(JSON.parse(fe.durationResult[i])).toEqual({ U: 3600, Z: 1 });
      expect(JSON.parse(beDurationResults[i])).toEqual({ U: 3600, Z: 1 });
    });
  });

  test('R4-a: chartTypeFor identical on both modules (2-arg → barplot; 3-arg per-field)', () => {
    expect(fe.ctLegacy).toEqual(beCtLegacy);
    // no command-level fallback remains: every 2-arg call resolves to 'barplot'
    expect(fe.ctLegacy).toEqual(CHART_COMMANDS.map(() => 'barplot'));
    expect(fe.ctPerField).toEqual(beCtPerField);
  });

  test('R4-a: fieldSpec parity — hidden/grouping_var/grouping_agg normalization identical', () => {
    expect(fe.specs).toEqual(beSpecs);
    // spot-pin the resolution semantics both modules must agree on
    const parsed = beSpecs.map(s => JSON.parse(s));
    expect(parsed[0].hidden).toBe(true);            // { hidden: true }
    expect(parsed[1].hidden).toBeUndefined();       // { hidden: false } → key omitted
    expect(parsed[4].grouping_var).toBe('site');    // ' site ' trimmed
    expect(parsed[5].grouping_var).toBeUndefined(); // 42 (non-string) → dropped
    expect(parsed[6].grouping_var).toBeUndefined(); // '   ' (empty) → dropped
    expect(parsed[7].grouping_var).toBeUndefined(); // null (undeclared) → silent
    expect(parsed[8].grouping_agg).toBe('mean');
    expect(parsed[9].grouping_agg).toBe('sum');
    expect(parsed[10].grouping_agg).toBeUndefined(); // 'median' invalid → dropped
    expect(parsed[11]).toEqual({ type: 'number', enum: undefined, chart_type: undefined, hidden: undefined, grouping_var: 'site', grouping_agg: 'mean' });
  });

  test('R4-a: fieldHidden parity — boolean on both modules for every name case', () => {
    expect(fe.hidden).toEqual(beHidden);
    expect(beHidden).toEqual([true, false, false, false, false]);
  });

  test('R4-a: fieldsDetailed resolution identical on both modules (compute path, incl. grouping cross-validation)', () => {
    CHART_COMMANDS.forEach((c, i) => {
      expect(JSON.parse(fe.fieldsDetailed[i])).toEqual(JSON.parse(beFieldsDetailed[i]));
    });
    // pin the cross-validation outcomes both sides must agree on:
    const mixed = JSON.parse(beFieldsDetailed[1]);
    expect(mixed.G).toEqual({ type: 'number', chart_type: 'barplot', grouping_var: 'site' });            // reserved token passes, undeclared agg → key absent
    expect(mixed.H).toEqual({ type: 'number', chart_type: 'barplot', grouping_var: 'A', grouping_agg: 'mean' }); // sibling kept
    expect(mixed.I).toEqual({ type: 'number', chart_type: 'barplot' });                                  // self-ref dropped
    expect(mixed.J).toEqual({ type: 'number', chart_type: 'barplot' });                                  // unknown target dropped
    expect(mixed.K).toEqual({ type: 'number', chart_type: 'barplot', grouping_var: 'A' });               // invalid agg dropped only
    expect(mixed.L).toEqual({ type: 'number', chart_type: 'barplot' });                                  // non-string dropped
    expect(mixed.XH).toEqual({ type: 'number', chart_type: 'barplot', hidden: true });
    expect(mixed.XF).toEqual({ type: 'number', chart_type: 'barplot' });                                 // hidden:false → key absent
  });

  test('R4-a: fieldsDetailedFor prefers a served fieldsDetailed over recomputing', () => {
    CHART_COMMANDS.forEach((c, i) => {
      // served copy (with fieldsDetailed present) must be passed through unchanged
      expect(JSON.parse(fe.fieldsDetailedServed[i])).toEqual(JSON.parse(fe.fieldsDetailed[i]));
    });
    // frontend-only accessor sanity (run in the ESM child): served-free shape → {}
    expect(JSON.parse(fe.fieldsDetailedEmpty)).toEqual({});
  });
});