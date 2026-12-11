/**
 * lib/schema.js unit tests — schema lookup, value coercion, result coercion.
 */
const schemaLib = require('../lib/schema');

describe('getSchema / buildSchemas', () => {
  const config = {
    commands: ['cmd_a', 'cmd_b'],
    command_settings: {
      cmd_a: { chart_type: 'pie', fields: { 'Size (MB)': 'number', Name: 'string' } },
      cmd_b: { chart_type: 'NOT_A_TYPE', fields: 'wrong-type' }
    }
  };

  test('valid chart_type and fields are returned', () => {
    const s = schemaLib.getSchema(config, 'cmd_a');
    expect(s.chart_type).toBe('pie');
    expect(s.fields).toEqual({ 'Size (MB)': 'number', Name: 'string' });
  });

  test('invalid chart_type falls back to empty string; bad fields default to {}', () => {
    const s = schemaLib.getSchema(config, 'cmd_b');
    expect(s.chart_type).toBe('');
    expect(s.fields).toEqual({});
  });

  test('unknown command yields empty defaults', () => {
    const s = schemaLib.getSchema(config, 'nope');
    expect(s.chart_type).toBe('');
    expect(s.fields).toEqual({});
  });

  test('buildSchemas covers every command name', () => {
    const map = schemaLib.buildSchemas(config, config.commands);
    expect(Object.keys(map)).toEqual(['cmd_a', 'cmd_b']);
    expect(map.cmd_a.chart_type).toBe('pie');
  });
});

describe('coerceValue', () => {
  test('numeric string with unit is coerced to number, unit stripped', () => {
    expect(schemaLib.coerceValue('8.42 %', 'number')).toBe(8.42);
    expect(schemaLib.coerceValue('1,234.5 GB', 'number')).toBe(1234.5);
    expect(schemaLib.coerceValue('-3.5', 'number')).toBe(-3.5);
  });

  test('true number passes through; unconvertible stays original', () => {
    expect(schemaLib.coerceValue(63.95, 'number')).toBe(63.95);
    expect(schemaLib.coerceValue('n/a', 'number')).toBe('n/a');
    expect(schemaLib.coerceValue(null, 'number')).toBe(null);
  });

  test('boolean coercion accepts textual and numeric forms', () => {
    expect(schemaLib.coerceValue('true', 'boolean')).toBe(true);
    expect(schemaLib.coerceValue('FALSE', 'boolean')).toBe(false);
    expect(schemaLib.coerceValue('1', 'boolean')).toBe(true);
    expect(schemaLib.coerceValue(0, 'boolean')).toBe(false);
    expect(schemaLib.coerceValue('maybe', 'boolean')).toBe('maybe');
  });

  test('string coercion stringifies non-strings but keeps nullish', () => {
    expect(schemaLib.coerceValue(42, 'string')).toBe('42');
    expect(schemaLib.coerceValue(null, 'string')).toBe(null);
    expect(schemaLib.coerceValue(undefined, 'string')).toBe(undefined);
  });

  test('unspecified/unknown types pass values through unchanged', () => {
    expect(schemaLib.coerceValue('x', '')).toBe('x');
    expect(schemaLib.coerceValue('x')).toBe('x');
  });
});

describe('coerceResult', () => {
  const fields = {
    'CPU Usage (%)': 'number',
    'RAM Total (GB)': 'number',
    'System Uptime': 'string'
  };

  test('declared fields are coerced; undeclared fields untouched', () => {
    const out = schemaLib.coerceResult(fields, {
      'CPU Usage (%)': '14.73 %',
      'RAM Total (GB)': '126.56',
      'System Uptime': '127 Days, 3 Hours',
      Extra: { nested: true }
    });
    expect(out['CPU Usage (%)']).toBe(14.73);
    expect(out['RAM Total (GB)']).toBe(126.56);
    expect(out['System Uptime']).toBe('127 Days, 3 Hours');
    expect(out.Extra).toEqual({ nested: true });
  });

  test('input is not mutated; null/undefined pass through', () => {
    const input = { 'CPU Usage (%)': '6.9 %' };
    const out = schemaLib.coerceResult(fields, input);
    expect(input['CPU Usage (%)']).toBe('6.9 %');
    expect(out).not.toBe(input);
    expect(schemaLib.coerceResult(fields, null)).toBe(null);
  });

  test('arrays of objects are coerced element-wise', () => {
    const out = schemaLib.coerceResult(fields, [{ 'CPU Usage (%)': '1 %' }, 'raw']);
    expect(out[0]['CPU Usage (%)']).toBe(1);
    expect(out[1]).toBe('raw');
  });

  test('real mock fixture coerces end-to-end (percentage + duration types)', () => {
    const mock = require('../mock_data/ps1/get_server_stats.json');
    const { fields: f } = schemaLib.getSchema(require('../commands.json'), 'get_server_stats');
    const out = schemaLib.coerceResult(f, mock);
    expect(typeof out['System Uptime']).toBe('number'); // duration → minutes
    expect(out['System Uptime']).toBe(60915);           // 42d 7h 15m
    expect(typeof out['RAM Total (GB)']).toBe('number');
    expect(out['CPU Usage (%)']).toBe(8.42);            // percentage strips the unit
    expect(out['RAM Usage (%)']).toBe(44.27);
  });
});