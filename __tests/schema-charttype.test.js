/**
 * Round-3 item 6a: per-field chart_type in lib/schema.js (declaration forms,
 * C2 resolution order, GET / exposure) + item 1a (availableServersDetailed)
 * + validate.js preservation of explicit per-field chart_type.
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');

const schemaLib = require('../lib/schema');
const validate = require('../validate.js');

const PROJECT_ROOT = path.join(__dirname, '..');

describe('fieldSpec — the three declaration forms (+ { chart_type } alone)', () => {
  test('plain string form: type set, chart_type unset', () => {
    expect(schemaLib.fieldSpec('number')).toEqual({ type: 'number', enum: undefined, chart_type: undefined });
  });

  test('{ type, enum } form: chart_type unset', () => {
    expect(schemaLib.fieldSpec({ type: 'categorical', enum: ['a', 'b'] }))
      .toEqual({ type: 'categorical', enum: ['a', 'b'], chart_type: undefined });
  });

  test('{ type, enum, chart_type } form: all extracted', () => {
    expect(schemaLib.fieldSpec({ type: 'categorical', enum: ['a'], chart_type: 'pie' }))
      .toEqual({ type: 'categorical', enum: ['a'], chart_type: 'pie' });
  });

  test("{ chart_type } alone: type '' → unpinned passthrough, chart_type kept", () => {
    const spec = schemaLib.fieldSpec({ chart_type: 'scatter' });
    expect(spec.type).toBe('');
    expect(spec.chart_type).toBe('scatter');
  });

  test('invalid chart_type warns once and falls back to unset', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const spec = schemaLib.fieldSpec({ type: 'number', chart_type: 'donut' });
    expect(spec.chart_type).toBeUndefined();
    expect(warn).toHaveBeenCalled();
    expect(warn.mock.calls[0][0]).toContain('donut');
    warn.mockRestore();
  });

  test("empty-string chart_type is silently unset (mirrors '' = unspecified style)", () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    expect(schemaLib.fieldSpec({ type: 'number', chart_type: '' }).chart_type).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('chartTypeFor — C2 resolution order (field → command → barplot)', () => {
  const config = {
    commands: ['cmd_layered', 'cmd_default', 'cmd_missing'],
    command_settings: {
      cmd_layered: {
        chart_type: 'pie',
        fields: {
          A: { type: 'number', chart_type: 'scatter' },   // field beats command
          B: 'number',                                    // command fallback
          C: { chart_type: 'barplot' },                   // chart-only form
          D: { type: 'categorical', chart_type: 'donut' } // invalid → command fallback
        }
      },
      cmd_default: {
        // no command-level chart_type
        fields: { X: 'string', Y: { type: 'number', chart_type: 'scatter' } }
      },
      cmd_missing: {}
    }
  };
  const map = schemaLib.buildSchemas(config, config.commands);

  test('field chart_type wins over command-level', () => {
    expect(schemaLib.chartTypeFor(map, 'cmd_layered', 'A')).toBe('scatter');
  });

  test('unset field falls back to command-level chart_type', () => {
    expect(schemaLib.chartTypeFor(map, 'cmd_layered', 'B')).toBe('pie');
    expect(schemaLib.chartTypeFor(map, 'cmd_layered', 'C')).toBe('barplot');
  });

  test('invalid field chart_type falls back to command-level (with warn)', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    expect(schemaLib.chartTypeFor(map, 'cmd_layered', 'D')).toBe('pie');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  test('no command-level value → barplot default; field still wins', () => {
    expect(schemaLib.chartTypeFor(map, 'cmd_default', 'X')).toBe('barplot');
    expect(schemaLib.chartTypeFor(map, 'cmd_default', 'Y')).toBe('scatter');
  });

  test('unknown field falls back; commands without command-level value → barplot default', () => {
    expect(schemaLib.chartTypeFor(map, 'cmd_layered', 'nope')).toBe('pie');      // → command level
    expect(schemaLib.chartTypeFor(map, 'cmd_default', 'nope')).toBe('barplot');  // → default
    expect(schemaLib.chartTypeFor(map, 'cmd_missing', 'z')).toBe('barplot');
    expect(schemaLib.chartTypeFor(map, 'not_a_command', 'f')).toBe('barplot');
  });

  test('backward compatible: fieldName omitted returns command-level value as today', () => {
    expect(schemaLib.chartTypeFor(map, 'cmd_layered')).toBe('pie');
    expect(schemaLib.chartTypeFor(map, 'cmd_default')).toBe(''); // unset → '' (caller defaults)
    expect(schemaLib.chartTypeFor(map, 'not_a_command')).toBe('');
  });
});

describe('getSchema/buildSchemas — fieldsDetailed (resolved { type?, enum?, chart_type })', () => {
  const config = {
    command_settings: {
      c: {
        chart_type: 'pie',
        fields: {
          A: { type: 'number', chart_type: 'scatter' },
          B: 'number',
          C: { chart_type: 'barplot' },
          H: { type: 'categorical', chart_type: 'pie' }
        },
        enums: { H: ['healthy', 'degraded'] }
      }
    }
  };

  test('raw fields map is unchanged (back-compat); top-level chart_type stays legacy', () => {
    const s = schemaLib.getSchema(config, 'c');
    expect(s.chart_type).toBe('pie');
    expect(s.fields).toEqual(config.command_settings.c.fields);
    expect(s.enums).toEqual(config.command_settings.c.enums);
  });

  test('fieldsDetailed resolves every declared field per C2', () => {
    const { fieldsDetailed } = schemaLib.getSchema(config, 'c');
    expect(fieldsDetailed.A).toEqual({ type: 'number', chart_type: 'scatter' });
    expect(fieldsDetailed.B).toEqual({ type: 'number', chart_type: 'pie' });   // command fallback
    expect(fieldsDetailed.C).toEqual({ chart_type: 'barplot' });                // no type key when empty
    expect(fieldsDetailed.H).toEqual({ type: 'categorical', enum: ['healthy', 'degraded'], chart_type: 'pie' });
  });

  test('buildSchemas carries fieldsDetailed for every command', () => {
    const map = schemaLib.buildSchemas(config, ['c', 'other']);
    expect(map.c.fieldsDetailed.A.chart_type).toBe('scatter');
    expect(map.other.fieldsDetailed).toEqual({});
  });
});

describe('GET / — availableServersDetailed (C1) + per-field chart info (C2)', () => {
  let savedServersFile, savedMockMode, savedMockLatency;
  let tempServersPath;
  let server, baseUrl, serverMod;

  beforeAll(async () => {
    savedServersFile = process.env.SERVERS_FILE;
    savedMockMode = process.env.MOCK_MODE;
    savedMockLatency = process.env.MOCK_LATENCY_MS;

    // Dedicated temp topology file — the real servers.json is never touched.
    tempServersPath = path.join(os.tmpdir(), `schema-charttype-servers-${process.pid}.json`);
    fs.writeFileSync(tempServersPath, JSON.stringify({
      allowed_commands: ['get_server_stats', 'multi_cmd_demo'],
      sites: [{
        site: { name: 'C2 Site', id: 'C2SITE', timezone: 'UTC' },
        allowed_commands: ['get_server_stats', 'multi_cmd_demo'],
        servers: [
          { name: 'WIN-A', host: '127.0.0.1', port: 22, user: 'mock', password: 'mock', platform: 'windows', allowed_commands: ['get_server_stats', 'multi_cmd_demo'] },
          { name: 'LIN-B', host: '127.0.0.1', port: 22, user: 'mock', password: 'mock', platform: 'linux', allowed_commands: ['get_server_stats', 'multi_cmd_demo'] }
        ]
      }]
    }, null, 2), 'utf8');

    process.env.SERVERS_FILE = tempServersPath;
    process.env.MOCK_MODE = '1';           // belt-and-braces: no real SSH, ever
    process.env.MOCK_LATENCY_MS = '0';

    jest.resetModules();
    serverMod = require('../server.js');
    server = http.createServer(serverMod.app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  afterAll(async () => {
    if (server) { await new Promise(resolve => server.close(resolve)); server = null; }
    for (const [key, val] of [['SERVERS_FILE', savedServersFile], ['MOCK_MODE', savedMockMode], ['MOCK_LATENCY_MS', savedMockLatency]]) {
      if (val === undefined) delete process.env[key]; else process.env[key] = val;
    }
    if (fs.existsSync(tempServersPath)) fs.unlinkSync(tempServersPath);
  });

  let discovery;
  test('GET / returns 200 with discovery payload', async () => {
    const resp = await fetch(baseUrl + '/');
    expect(resp.status).toBe(200);
    discovery = await resp.json();
    expect(discovery.success).toBe(true);
  }, 20000);

  test('availableServersDetailed: [{ name, site, platform, allowedCommands }] with the REAL platform', () => {
    expect(discovery.availableServersDetailed).toEqual([
      { name: 'WIN-A', site: 'C2 Site', platform: 'windows', allowedCommands: ['get_server_stats', 'multi_cmd_demo'] },
      { name: 'LIN-B', site: 'C2 Site', platform: 'linux', allowedCommands: ['get_server_stats', 'multi_cmd_demo'] }
    ]);
  });

  test('flat availableServers is unchanged (back-compat)', () => {
    expect(discovery.availableServers).toEqual(['WIN-A', 'LIN-B']);
  });

  test('commandCharts keeps legacy top-level chart_type + raw fields', () => {
    expect(discovery.commandCharts.get_server_stats.chart_type).toBe('barplot');
    // raw form preserved (string entries for the legacy-fallback command)
    expect(discovery.commandCharts.get_server_stats.fields['CPU Usage (%)']).toBe('percentage');
    expect(discovery.commandCharts.multi_cmd_demo.chart_type).toBe('pie');
  });

  test('commandCharts.multi_cmd_demo.fieldsDetailed exposes the per-field C2 chart types', () => {
    const fd = discovery.commandCharts.multi_cmd_demo.fieldsDetailed;
    expect(fd).toEqual({
      'Disk Used (GB)': { type: 'number', chart_type: 'barplot' },
      'Disk Free (GB)': { type: 'number', chart_type: 'barplot' },
      'Disk Usage (%)': { type: 'percentage', chart_type: 'barplot' },
      'Health': { type: 'categorical', enum: ['healthy', 'degraded', 'critical'], chart_type: 'pie' },
      'Backup Enabled': { type: 'binary', chart_type: 'pie' },
      'Last Check': { type: 'datetime', chart_type: 'scatter' },
      'Report Date': { type: 'date', chart_type: 'scatter' },
      'Check Time': { type: 'time', chart_type: 'scatter' },
      'Uptime (s)': { type: 'duration', chart_type: 'barplot' }
    });
  });

  test('commandCharts.get_server_stats.fieldsDetailed uses the legacy command-level fallback', () => {
    const fd = discovery.commandCharts.get_server_stats.fieldsDetailed;
    const types = Object.values(fd);
    expect(types.length).toBe(6);
    types.forEach(spec => expect(spec.chart_type).toBe('barplot'));
    expect(fd['System Uptime']).toEqual({ type: 'duration', chart_type: 'barplot' });
  });
});

describe('validate.js — updateCommandsConfig preserves explicit per-field chart_type', () => {
  let tmpDir, cfgPath;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'schema-charttype-'));
    cfgPath = path.join(tmpDir, 'commands.json');
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('fills empty type on a chart_type-only entry without dropping the chart_type', () => {
    fs.writeFileSync(cfgPath, JSON.stringify({
      commands: ['c'],
      command_settings: { c: { chart_type: 'barplot', fields: { A: { chart_type: 'pie' } } } }
    }), 'utf8');
    const out = validate.updateCommandsConfig('c', { A: 5 }, cfgPath);
    expect(out.command_settings.c.fields.A).toEqual({ chart_type: 'pie', type: 'number' });
  });

  test('keeps explicit chart_type (+enum) on object entries; fills empty-string and new fields', () => {
    fs.writeFileSync(cfgPath, JSON.stringify({
      commands: ['c'],
      command_settings: {
        c: {
          chart_type: 'barplot',
          fields: {
            A: { type: '', chart_type: 'scatter' },
            B: { type: 'number', chart_type: 'scatter', enum: ['x'] },
            C: 'number',
            D: ''
          }
        }
      }
    }), 'utf8');
    const out = validate.updateCommandsConfig('c', { A: 1, B: 2, C: 'x', D: 3, E: true }, cfgPath);
    const cs = out.command_settings.c;
    expect(cs.fields.A).toEqual({ type: 'number', chart_type: 'scatter' }); // type filled, chart kept
    expect(cs.fields.B).toEqual({ type: 'number', chart_type: 'scatter', enum: ['x'] }); // untouched
    expect(cs.fields.C).toBe('number');   // explicit string type untouched
    expect(cs.fields.D).toBe('number');   // empty string → inferred, no chart_type invented
    expect(cs.fields.E).toBe('boolean');  // new field → plain inferred type
  });

  test('persisted file content matches the in-memory merge result', () => {
    fs.writeFileSync(cfgPath, JSON.stringify({
      commands: ['c'],
      command_settings: { c: { chart_type: 'barplot', fields: { A: { type: '', chart_type: 'pie' } } } }
    }), 'utf8');
    validate.updateCommandsConfig('c', { A: 'yes' }, cfgPath);
    const onDisk = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    // inferFieldType('yes') → 'string' (pre-existing inference rule); the explicit
    // per-field chart_type must survive the sync untouched.
    expect(onDisk.command_settings.c.fields.A).toEqual({ type: 'string', chart_type: 'pie' });
  });
});
