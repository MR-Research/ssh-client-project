/**
 * lib/schema.js unit tests — schema lookup, value coercion, result coercion.
 */
const schemaLib = require('../lib/schema');

describe('getSchema / buildSchemas (R4-a: no command-level chart_type)', () => {
  const config = {
    commands: ['cmd_a', 'cmd_b'],
    command_settings: {
      cmd_a: { chart_type: 'pie', fields: { 'Size (MB)': 'number', Name: 'string' } },
      cmd_b: { chart_type: 'NOT_A_TYPE', fields: 'wrong-type' }
    }
  };

  test('valid fields are returned; legacy command-level chart_type warns ONCE per command and is stripped (never echoed)', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const s = schemaLib.getSchema(config, 'cmd_a');
    schemaLib.getSchema(config, 'cmd_a'); // repeat lookup: warn must NOT repeat
    expect(s).not.toHaveProperty('chart_type'); // top-level key REMOVED (R4-a item 2)
    expect(s.fields).toEqual({ 'Size (MB)': 'number', Name: 'string' });
    expect(warn.mock.calls.length).toBe(1); // deprecated command-level key warned ONCE
    expect(warn.mock.calls[0][0]).toBe(
      'command_settings.cmd_a.chart_type is deprecated (R4-a) — declare chart_type per field; value ignored');
    warn.mockRestore();
  });

  test('invalid legacy chart_type value also warns (key present) but is ignored; bad fields default to {}', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const s2 = schemaLib.getSchema(config, 'cmd_b');
    expect(s2).not.toHaveProperty('chart_type');
    expect(s2.fields).toEqual({});
    expect(s2.fieldsDetailed).toEqual({});
    expect(warn.mock.calls.length).toBe(1); // cmd_a already warned in the previous test (warn-once)
    expect(warn.mock.calls[0][0]).toContain('cmd_b.chart_type is deprecated');
    warn.mockRestore();
  });

  test('unset command-level chart_type is silent; unknown command yields empty defaults', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const s = schemaLib.getSchema(config, 'nope');
    expect(s).not.toHaveProperty('chart_type');
    expect(s.fields).toEqual({});
    expect(s.fieldsDetailed).toEqual({});
    expect(warn).not.toHaveBeenCalled(); // only the presence of the key warns
    warn.mockRestore();
  });

  test('per-field resolution: field.chart_type ?? barplot (silent default for legacy files)', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const s = schemaLib.getSchema(config, 'cmd_a'); // legacy command-level 'pie' ignored
    expect(s.fieldsDetailed['Size (MB)']).toEqual({ type: 'number', chart_type: 'barplot' });
    expect(s.fieldsDetailed.Name).toEqual({ type: 'string', chart_type: 'barplot' });
    const mixed = schemaLib.getSchema({
      command_settings: { c: { fields: { A: { type: 'number', chart_type: 'scatter' }, B: 'number' } } }
    }, 'c');
    expect(mixed.fieldsDetailed.A).toEqual({ type: 'number', chart_type: 'scatter' }); // field wins
    expect(mixed.fieldsDetailed.B).toEqual({ type: 'number', chart_type: 'barplot' }); // silent default
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  test('buildSchemas covers every command name with the R4-a shape', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const map = schemaLib.buildSchemas(config, config.commands);
    expect(Object.keys(map)).toEqual(['cmd_a', 'cmd_b']);
    expect(map.cmd_a).not.toHaveProperty('chart_type');
    expect(map.cmd_b).not.toHaveProperty('chart_type');
    warn.mockRestore();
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
    expect(typeof out['System Uptime']).toBe('number'); // duration → seconds
    expect(out['System Uptime']).toBe(3654900);         // 42d 7h 15m
    expect(typeof out['RAM Total (GB)']).toBe('number');
    expect(out['CPU Usage (%)']).toBe(8.42);            // percentage strips the unit
    expect(out['RAM Usage (%)']).toBe(44.27);
  });
});