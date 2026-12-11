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
  ['duration', '127 Days, 3 Hours, 42 Minutes'], ['duration', '2d 3h'],
  ['duration', 90], ['duration', '5 Days'], ['duration', 'garbage'],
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

const RESULT_CASES = [
  {
    fields: { 'A': 'percentage', 'B': 'duration', 'C': { type: 'categorical', enum: ['x', 'y'] } },
    obj: { A: '57.2 %', B: '1h 30m', C: ' x ', D: 'untouched' }
  },
  {
    fields: { 'T': 'binary', 'D2': 'datetime' },
    obj: { T: 'enabled', D2: '2026-06-11 09:00:00' }
  }
];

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

  test('getSchema returns chart_type + fields + enums; object-form fields work', () => {
    const s = backend.getSchema(cfg, 'c');
    expect(s.chart_type).toBe('pie');
    expect(backend.fieldType(s.fields, 'H')).toBe('categorical');
    expect(backend.fieldEnum(s.fields, 'H')).toEqual(['a', 'b']);
    expect(backend.fieldEnum(s.fields, 'Legacy', s.enums)).toEqual(['x', 'y']);
  });

  test('percentage strips units; duration → minutes; object-form coerce', () => {
    expect(backend.coerceValue('44.27 %', 'percentage')).toBe(44.27);
    expect(backend.coerceValue('127 Days, 3 Hours, 42 Minutes', 'duration')).toBe(183102);
    expect(backend.coerceValue('2d 3h', 'duration')).toBe(3060);
    expect(backend.coerceValue('2:30 PM', 'time')).toBe('14:30:00');
    expect(backend.coerceValue('enabled', 'binary')).toBe(true);
    expect(backend.coerceValue('disabled', 'binary')).toBe(false);
    expect(backend.coerceValue('0/1-ish', 'binary')).toBe('0/1-ish');
    expect(backend.coerceResult(
      { P: 'percentage', U: 'duration' }, { P: '57.2 %', U: '1h', Z: 1 }
    )).toEqual({ P: 57.2, U: 60, Z: 1 });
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
    const out = {
      coerce: matrix.map(([t, v]) => String(fe.coerceValue(v, t))),
      coerceResult: results.map(rc => JSON.stringify(fe.coerceResult(rc.fields, rc.obj)))
    };
    process.stdout.write(JSON.stringify(out));
  `;
  const raw = execFileSync(process.execPath, ['--input-type=module', '-e', script,
    JSON.stringify(MATRIX), JSON.stringify(RESULT_CASES)],
    { cwd: path.join(__dirname, '..'), encoding: 'utf8' });
  const fe = JSON.parse(raw);

  const beCoerce = MATRIX.map(([t, v]) => String(backend.coerceValue(v, t)));
  const beResults = RESULT_CASES.map(rc => JSON.stringify(backend.coerceResult(rc.fields, rc.obj)));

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
});