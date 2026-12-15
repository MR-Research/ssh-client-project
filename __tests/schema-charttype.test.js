/**
 * Round-3 item 6a: per-field chart_type in lib/schema.js (declaration forms,
 * C2 resolution order, GET / exposure) + item 1a (availableServersDetailed)
 * + validate.js preservation of explicit per-field chart_type.
 * Round 4 (R4-a): command-level chart_type REMOVED — the fieldSpec describe
 * extends to the new hidden/grouping_var/grouping_agg keys and the resolution
 * describe reworks the C2 order as field.chart_type ?? 'barplot' (no
 * command-level fallback; reserved-token/self-ref/unknown-target grouping
 * cross-validation at resolution time).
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

  // ── R4-a: hidden / grouping_var / grouping_agg on fieldSpec ──

  test('hidden: true is surfaced; false / absent → undefined (key omitted downstream)', () => {
    expect(schemaLib.fieldSpec({ type: 'number', hidden: true }).hidden).toBe(true);
    expect(schemaLib.fieldSpec({ type: 'number', hidden: false }).hidden).toBeUndefined();
    expect(schemaLib.fieldSpec({ type: 'number' }).hidden).toBeUndefined();
    expect(schemaLib.fieldSpec('number').hidden).toBeUndefined();
  });

  test('grouping_var: valid string trimmed; non-string/empty → warn + undefined', () => {
    expect(schemaLib.fieldSpec({ type: 'number', grouping_var: '  site ' }).grouping_var).toBe('site');
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    expect(schemaLib.fieldSpec({ type: 'number', grouping_var: 42 }).grouping_var).toBeUndefined();
    expect(schemaLib.fieldSpec({ type: 'number', grouping_var: '   ' }).grouping_var).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  test('grouping_var: absent/undeclared is silent', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    expect(schemaLib.fieldSpec({ type: 'number' }).grouping_var).toBeUndefined();
    expect(schemaLib.fieldSpec({ type: 'number', grouping_var: null }).grouping_var).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  test('grouping_agg: sum/mean kept; invalid → warn + undefined; absent silent', () => {
    expect(schemaLib.fieldSpec({ type: 'number', grouping_agg: 'mean' }).grouping_agg).toBe('mean');
    expect(schemaLib.fieldSpec({ type: 'number', grouping_agg: 'sum' }).grouping_agg).toBe('sum');
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    expect(schemaLib.fieldSpec({ type: 'number', grouping_agg: 'median' }).grouping_agg).toBeUndefined();
    expect(schemaLib.fieldSpec({ type: 'number', grouping_agg: 'sum' }).grouping_agg).toBe('sum');
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  test('fieldHidden export: true iff entry declares hidden: true', () => {
    const fields = {
      H1: { type: 'number', hidden: true },
      H2: { type: 'number', hidden: false },
      H3: 'number',
    };
    expect(schemaLib.fieldHidden(fields, 'H1')).toBe(true);
    expect(schemaLib.fieldHidden(fields, 'H2')).toBe(false);
    expect(schemaLib.fieldHidden(fields, 'H3')).toBe(false);
    expect(schemaLib.fieldHidden(fields, 'missing')).toBe(false);
    expect(schemaLib.fieldHidden(undefined, 'x')).toBe(false);
  });
});

describe('chartTypeFor — R4-a resolution (field.chart_type ?? barplot; no command-level fallback)', () => {
  const config = {
    commands: ['cmd_layered', 'cmd_default', 'cmd_missing'],
    command_settings: {
      cmd_layered: {
        chart_type: 'pie', // legacy command-level key: warns once, ignored (R4-a)
        fields: {
          A: { type: 'number', chart_type: 'scatter' },   // field declaration wins
          B: 'number',                                    // undeclared → 'barplot' (silent)
          C: { chart_type: 'barplot' },                   // chart-only form
          D: { type: 'categorical', chart_type: 'donut' } // invalid → warn + 'barplot'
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

  test('field chart_type wins (the only declaration site)', () => {
    expect(schemaLib.chartTypeFor(map, 'cmd_layered', 'A')).toBe('scatter');
  });

  test('undeclared field → barplot (silent legacy default); command-level value no longer consulted', () => {
    expect(schemaLib.chartTypeFor(map, 'cmd_layered', 'B')).toBe('barplot'); // was 'pie' under C2
    expect(schemaLib.chartTypeFor(map, 'cmd_layered', 'C')).toBe('barplot');
  });

  test('invalid field chart_type → warn + barplot (raw path; already-normalized values warn at build time)', () => {
    // Raw-only map (no served fieldsDetailed) so chartTypeFor re-resolves via
    // the raw fields path and the invalid declaration warns inside the spy.
    const rawMap = { cmd_layered: { fields: config.command_settings.cmd_layered.fields } };
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    expect(schemaLib.chartTypeFor(rawMap, 'cmd_layered', 'D')).toBe('barplot'); // was 'pie' under C2
    expect(warn).toHaveBeenCalled();
    expect(warn.mock.calls.some(c => c[0].includes('donut'))).toBe(true);
    warn.mockRestore();
  });

  test('no command-level value → barplot default; field still wins', () => {
    expect(schemaLib.chartTypeFor(map, 'cmd_default', 'X')).toBe('barplot');
    expect(schemaLib.chartTypeFor(map, 'cmd_default', 'Y')).toBe('scatter');
  });

  test('unknown field → barplot; unknown command → barplot', () => {
    expect(schemaLib.chartTypeFor(map, 'cmd_layered', 'nope')).toBe('barplot');  // was 'pie' under C2
    expect(schemaLib.chartTypeFor(map, 'cmd_default', 'nope')).toBe('barplot');
    expect(schemaLib.chartTypeFor(map, 'cmd_missing', 'z')).toBe('barplot');
    expect(schemaLib.chartTypeFor(map, 'not_a_command', 'f')).toBe('barplot');
  });

  test('2-arg legacy call → barplot (command-level value REMOVED from the wire)', () => {
    expect(schemaLib.chartTypeFor(map, 'cmd_layered')).toBe('barplot'); // was 'pie'
    expect(schemaLib.chartTypeFor(map, 'cmd_default')).toBe('barplot'); // was ''
    expect(schemaLib.chartTypeFor(map, 'not_a_command')).toBe('barplot'); // was ''
  });

  test('fieldsDetailed path is preferred over raw fields when served', () => {
    // Served map: raw fields declare nothing, but fieldsDetailed carries an
    // authoritative per-field chart_type → it wins.
    const cc = { c: { fields: { A: 'number' }, fieldsDetailed: { A: { type: 'number', chart_type: 'pie' } } } };
    expect(schemaLib.chartTypeFor(cc, 'c', 'A')).toBe('pie');
  });

  test('invalid served fieldsDetailed value → warn + barplot', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const cc = { c: { fields: { A: 'number' }, fieldsDetailed: { A: { type: 'number', chart_type: 'donut' } } } };
    expect(schemaLib.chartTypeFor(cc, 'c', 'A')).toBe('barplot');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('getSchema/buildSchemas — fieldsDetailed (R4-a wire invariants)', () => {
  const config = {
    command_settings: {
      c: {
        chart_type: 'pie', // legacy key: warned + stripped, never echoed
        fields: {
          A: { type: 'number', chart_type: 'scatter' },
          B: 'number',
          C: { chart_type: 'barplot' },
          H: { type: 'categorical', chart_type: 'pie' },
          // R4-a grouping keys (same-command fields map + reserved tokens):
          G1: { type: 'number', grouping_var: 'A', grouping_agg: 'mean' },  // sibling target
          G2: { type: 'number', grouping_var: 'site' },                     // reserved token, agg defaults
          G3: { type: 'number', grouping_var: 'G3' },                       // self-ref → drop
          G4: { type: 'number', grouping_var: 'nope' },                      // unknown → drop
          G5: { type: 'number', grouping_var: 'A', grouping_agg: 'median' }, // invalid agg → drop
          G6: { type: 'number', grouping_var: 42 },                          // non-string → drop
          XH: { type: 'number', hidden: true },
          XF: { type: 'number', hidden: false }
        },
        enums: { H: ['healthy', 'degraded'] }
      }
    }
  };

  test('top-level chart_type key REMOVED (R4-a); raw fields map unchanged (back-compat)', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const s = schemaLib.getSchema(config, 'c');
    expect(s).not.toHaveProperty('chart_type');
    // deprecated command-level key warns ONCE per command (module-level dedupe);
    // grouping warnings may fire repeatedly per lookup, so count only the deprecation warn
    expect(warn.mock.calls.filter(c => c[0] ===
      'command_settings.c.chart_type is deprecated (R4-a) — declare chart_type per field; value ignored').length).toBe(1);
    expect(s.fields).toEqual(config.command_settings.c.fields);
    expect(s.enums).toEqual(config.command_settings.c.enums);
    warn.mockRestore();
  });

  test('chart_type is always present + valid; field declaration wins, silent barplot default otherwise', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { fieldsDetailed } = schemaLib.getSchema(config, 'c');
    expect(fieldsDetailed.A).toEqual({ type: 'number', chart_type: 'scatter' });
    expect(fieldsDetailed.B).toEqual({ type: 'number', chart_type: 'barplot' }); // command-level gone → barplot
    expect(fieldsDetailed.C).toEqual({ chart_type: 'barplot' });                  // no type key when empty
    expect(fieldsDetailed.H).toEqual({ type: 'categorical', enum: ['healthy', 'degraded'], chart_type: 'pie' });
    warn.mockRestore();
  });

  test('grouping cross-validation at resolution: sibling/reserved kept, self-ref/unknown/invalid-agg dropped', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { fieldsDetailed } = schemaLib.getSchema(config, 'c');
    expect(fieldsDetailed.G1).toEqual({ type: 'number', chart_type: 'barplot', grouping_var: 'A', grouping_agg: 'mean' });
    expect(fieldsDetailed.G2).toEqual({ type: 'number', chart_type: 'barplot', grouping_var: 'site' }); // agg undeclared → key absent
    expect(fieldsDetailed.G3).toEqual({ type: 'number', chart_type: 'barplot' });  // self-ref → both keys dropped
    expect(fieldsDetailed.G4).toEqual({ type: 'number', chart_type: 'barplot' });  // unknown target → both dropped
    expect(fieldsDetailed.G5).toEqual({ type: 'number', chart_type: 'barplot', grouping_var: 'A' }); // invalid agg → agg dropped only
    expect(fieldsDetailed.G6).toEqual({ type: 'number', chart_type: 'barplot' });  // non-string → dropped
    // 4 distinct grouping warnings: G3 self-ref, G4 unknown target, G5 invalid
    // agg, G6 non-string gv (fieldSpec-level warnings may be emitted twice per
    // lookup — the existing fieldEnum→fieldSpec re-spec pattern — hence unique)
    const uniqueGroupingWarns = [...new Set(warn.mock.calls.filter(c => /grouping/.test(c[0])).map(c => c[0]))];
    expect(uniqueGroupingWarns).toHaveLength(4);
    expect(uniqueGroupingWarns.some(w => w.includes("'G3' grouping_var references itself"))).toBe(true);
    expect(uniqueGroupingWarns.some(w => w.includes("'G4' grouping_var 'nope' is not a sibling field"))).toBe(true);
    expect(uniqueGroupingWarns.some(w => w.includes("grouping_agg 'median' is invalid"))).toBe(true);
    expect(uniqueGroupingWarns.some(w => w.includes('grouping_var must be a non-empty string'))).toBe(true);
    warn.mockRestore();
  });

  test('hidden present iff true', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { fieldsDetailed } = schemaLib.getSchema(config, 'c');
    expect(fieldsDetailed.XH).toEqual({ type: 'number', chart_type: 'barplot', hidden: true });
    expect(fieldsDetailed.XF).toEqual({ type: 'number', chart_type: 'barplot' }); // hidden:false → key omitted
    warn.mockRestore();
  });

  test('buildSchemas carries fieldsDetailed for every command', () => {
    const map = schemaLib.buildSchemas(config, ['c', 'other']);
    expect(map.c).not.toHaveProperty('chart_type');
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

  test('availableServersDetailed: [{ name, site, siteId, platform, allowedCommands }] with the REAL platform (R4-b adds siteId)', () => {
    expect(discovery.availableServersDetailed).toEqual([
      { name: 'WIN-A', site: 'C2 Site', siteId: 'C2SITE', platform: 'windows', allowedCommands: ['get_server_stats', 'multi_cmd_demo'] },
      { name: 'LIN-B', site: 'C2 Site', siteId: 'C2SITE', platform: 'linux', allowedCommands: ['get_server_stats', 'multi_cmd_demo'] }
    ]);
  });

  test('flat availableServers is unchanged (back-compat)', () => {
    expect(discovery.availableServers).toEqual(['WIN-A', 'LIN-B']);
  });

  test('commandCharts: top-level chart_type key REMOVED (R4-a); raw fields preserved', () => {
    expect(discovery.commandCharts.get_server_stats).not.toHaveProperty('chart_type');
    // migrated commands.json: object-form per-field declarations (R4-a demo keys included)
    expect(discovery.commandCharts.get_server_stats.fields['CPU Usage (%)']).toEqual({ type: 'percentage', chart_type: 'barplot' });
    expect(discovery.commandCharts.multi_cmd_demo).not.toHaveProperty('chart_type');
    expect(discovery.commandCharts.get_pw_expiry_dates).not.toHaveProperty('chart_type');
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

  test('commandCharts.get_server_stats.fieldsDetailed: all barplot + R4-a demo keys (hidden / grouping_var)', () => {
    const fd = discovery.commandCharts.get_server_stats.fieldsDetailed;
    expect(fd).toEqual({
      'CPU Usage (%)': { type: 'percentage', chart_type: 'barplot' },
      'RAM Total (GB)': { type: 'number', chart_type: 'barplot', hidden: true },
      'RAM Used (GB)': { type: 'number', chart_type: 'barplot', grouping_var: 'site', grouping_agg: 'sum' },
      'RAM Free (GB)': { type: 'number', chart_type: 'barplot' },
      'RAM Usage (%)': { type: 'percentage', chart_type: 'barplot' },
      'System Uptime': { type: 'duration', chart_type: 'barplot' }
    });
    // grouping_var 'site' is a reserved row token — cross-validated at resolution time
    expect(fd['RAM Used (GB)'].grouping_var).toBe('site');
    expect(fd['RAM Used (GB)'].grouping_agg).toBe('sum');
  });

  test('commandCharts.get_pw_expiry_dates.fieldsDetailed: per-field calendar/pie declarations + migrated barplot fields', () => {
    const fd = discovery.commandCharts.get_pw_expiry_dates.fieldsDetailed;
    expect(fd['PasswordExpires']).toEqual({ type: 'datetime', chart_type: 'calendar' });
    expect(fd['PasswordLastSet'].chart_type).toBe('calendar');
    expect(fd['DaysUntilExpiry'].chart_type).toBe('barplot');
    expect(fd['Expired'].chart_type).toBe('pie');
    // UserName/DisplayName migrated from the removed command-level 'calendar' to explicit barplot
    expect(fd['UserName']).toEqual({ type: 'categorical', chart_type: 'barplot' });
    expect(fd['DisplayName']).toEqual({ type: 'categorical', chart_type: 'barplot' });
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
    // Legacy command-level 'barplot' migrates: legitimate strings upgrade to
    // object form with the migrated chart_type; empties/new fields are
    // object-form too (R4-a: validate's output is self-sufficient).
    expect(cs.fields).not.toHaveProperty('chart_type'); // migrated key deleted
    expect(cs.fields.C).toEqual({ type: 'number', chart_type: 'barplot' });
    expect(cs.fields.D).toEqual({ type: 'number', chart_type: 'barplot' });
    expect(cs.fields.E).toEqual({ type: 'boolean', chart_type: 'barplot' });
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
