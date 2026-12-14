/**
 * Tests for G's validate.js API.
 * All functions are stateless and safe to require as a module.
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const validate = require('../validate.js');

describe('inferFieldType', () => {
  test('maps JS values to schema type names', () => {
    expect(validate.inferFieldType(1.5)).toBe('number');
    expect(validate.inferFieldType('abc')).toBe('string');
    expect(validate.inferFieldType(true)).toBe('boolean');
    expect(validate.inferFieldType([1])).toBe('array');
    expect(validate.inferFieldType({})).toBe('object');
    expect(validate.inferFieldType(null)).toBe('string');
  });
});

describe('updateCommandsConfig', () => {
  let tmpDir, cfgPath;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmds-cfg-'));
    cfgPath = path.join(tmpDir, 'commands.json');
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('creates object-form entries with inferred types and explicit chart_type (R4-a)', () => {
    fs.writeFileSync(cfgPath, JSON.stringify({ commands: [], command_settings: {} }), 'utf8');
    const out = validate.updateCommandsConfig('new_cmd', {
      'CPU Usage (%)': '12 %', 'RAM Total (GB)': 8, Flag: true
    }, cfgPath);
    expect(out.commands).toContain('new_cmd');
    const cs = out.command_settings.new_cmd;
    expect(cs).not.toHaveProperty('chart_type'); // R4-a: no command-level key
    expect(cs.fields).toEqual({
      'CPU Usage (%)': { type: 'string', chart_type: 'barplot' },
      'RAM Total (GB)': { type: 'number', chart_type: 'barplot' },
      Flag: { type: 'boolean', chart_type: 'barplot' }
    });
  });

  test('migrates legacy command-level chart_type into fields and deletes the key (R4-a)', () => {
    fs.writeFileSync(cfgPath, JSON.stringify({
      commands: ['c'],
      command_settings: { c: { chart_type: 'pie', fields: { A: 'number', B: '' } } }
    }), 'utf8');
    const out = validate.updateCommandsConfig('c', { A: '1', B: 'x', New: 2 }, cfgPath);
    const cs = out.command_settings.c;
    expect(cs).not.toHaveProperty('chart_type'); // migrated + deleted
    expect(cs.fields.A).toEqual({ type: 'number', chart_type: 'pie' });  // string upgraded with migration value
    expect(cs.fields.B).toEqual({ type: 'string', chart_type: 'pie' });  // empty filled from output
    expect(cs.fields.New).toEqual({ type: 'number', chart_type: 'pie' }); // new field inherits migration value
  });

  test('preserves user-set chart_type and explicit field types; fills empty ones', () => {
    fs.writeFileSync(cfgPath, JSON.stringify({
      commands: ['c'],
      command_settings: { c: { fields: { A: 'number', B: '', C: { type: 'categorical', enum: ['a'], chart_type: 'pie', hidden: true, grouping_var: 'site' } } } }
    }), 'utf8');
    const out = validate.updateCommandsConfig('c', { A: '1', B: 'x', C: 'a', New: 2 }, cfgPath);
    const cs = out.command_settings.c;
    expect(cs.fields.A).toBe('number');        // explicit user string kept (silent barplot default at resolution)
    expect(cs.fields.B).toEqual({ type: 'string', chart_type: 'barplot' }); // empty filled, object-form
    expect(cs.fields.C).toEqual({ type: 'categorical', enum: ['a'], chart_type: 'pie', hidden: true, grouping_var: 'site' }); // user keys verbatim
    expect(cs.fields.New).toEqual({ type: 'number', chart_type: 'barplot' });
  });

  test('invalid legacy command-level chart_type is removed without migrating', () => {
    fs.writeFileSync(cfgPath, JSON.stringify({
      commands: ['c'],
      command_settings: { c: { chart_type: 'donut', fields: { A: 'number' } } }
    }), 'utf8');
    const out = validate.updateCommandsConfig('c', { A: '1' }, cfgPath);
    expect(out.command_settings.c).not.toHaveProperty('chart_type');
    expect(out.command_settings.c.fields.A).toBe('number'); // untouched user string
  });

  test('does not drop fields absent from the latest output', () => {
    fs.writeFileSync(cfgPath, JSON.stringify({
      commands: ['c'], command_settings: { c: { fields: { Old: 'string' } } }
    }), 'utf8');
    const out = validate.updateCommandsConfig('c', { Fresh: 'y' }, cfgPath);
    // 'Old' (user string) untouched; 'Fresh' (new) is object-form per R4-a
    expect(out.command_settings.c.fields).toEqual({ Old: 'string', Fresh: { type: 'string', chart_type: 'barplot' } });
  });

  test('handles missing/corrupt config file gracefully', () => {
    const out = validate.updateCommandsConfig('solo', { X: 1 }, cfgPath); // file absent
    expect(out.commands).toEqual(['solo']);
    expect(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).command_settings.solo.fields.X).toEqual({ type: 'number', chart_type: 'barplot' });
  });
});

describe('scanMockCoverage (real tree)', () => {
  test('scanMockCoverage returns an array with at least one entry', () => {
    const cov = validate.scanMockCoverage();
    expect(Array.isArray(cov)).toBe(true);
    expect(cov.length).toBeGreaterThan(0);
  });

  test('get_server_stats alias has entries for existing platform variants', () => {
    const cov = validate.scanMockCoverage();
    const gssEntries = cov.filter(e => e.alias === 'get_server_stats');
    expect(gssEntries.length).toBeGreaterThan(0);

    // Check both platform variants that exist under scripts/
    const scriptsBase = path.join(__dirname, '..', 'scripts');
    const existingPlatforms = [];
    if (fs.existsSync(path.join(scriptsBase, 'ps1'))) {
      existingPlatforms.push('ps1');
    }
    if (fs.existsSync(path.join(scriptsBase, 'bash'))) {
      existingPlatforms.push('bash');
    }

    gssEntries.forEach(entry => {
      expect(existingPlatforms).toContain(entry.platform);
    });

    // Every entry should have the required fields
    gssEntries.forEach(entry => {
      expect(entry).toHaveProperty('alias');
      expect(entry).toHaveProperty('base');
      expect(entry).toHaveProperty('platform');
      expect(entry).toHaveProperty('scriptPath');
      expect(entry).toHaveProperty('mockFile');
      expect(entry).toHaveProperty('mockValid');
    });
  });

  test('each entry has correct field types and scriptPath exists on disk', () => {
    const cov = validate.scanMockCoverage();

    const scriptsBase = path.join(__dirname, '..', 'scripts');

    cov.forEach(entry => {
      // platform must be 'ps1' or 'bash'
      expect(['ps1', 'bash']).toContain(entry.platform);

      // alias and base should be non-empty strings
      expect(typeof entry.alias).toBe('string');
      expect(entry.alias.length).toBeGreaterThan(0);
      expect(typeof entry.base).toBe('string');
      expect(entry.base.length).toBeGreaterThan(0);

      // scriptPath must exist on disk
      expect(fs.existsSync(entry.scriptPath)).toBe(true);

      // mockValid must be a boolean
      expect(typeof entry.mockValid).toBe('boolean');

      // mockFile must exist on disk if mockValid is true
      if (entry.mockValid === true) {
        expect(fs.existsSync(entry.mockFile)).toBe(true);
      }
    });
  });

  test('mockValid reflects actual mock file state (robust mid-flight)', () => {
    const cov = validate.scanMockCoverage();

    cov.forEach(entry => {
      const mockFile = entry.mockFile;
      const mockExists = fs.existsSync(mockFile);

      // mockValid should be true only if the mock file exists and parses to a non-null object/array
      let parsedOk = false;
      if (mockExists) {
        try {
          const content = fs.readFileSync(mockFile, 'utf8');
          const parsed = JSON.parse(content);
          parsedOk = parsed !== null && typeof parsed === 'object';
        } catch {
          parsedOk = false;
        }
      }

      expect(entry.mockValid).toBe(mockExists && parsedOk);
    });
  });
});

describe('planValidations (synthetic)', () => {
  test('testServer platform windows: toRun=[a], notValidatable=[b], skippedValid=[c,d]', () => {
    const coverage = [
      { alias: 'a', base: 'a', platform: 'ps1', mockValid: false },
      { alias: 'b', base: 'b', platform: 'bash', mockValid: false },
      { alias: 'c', base: 'c', platform: 'ps1', mockValid: true },
      { alias: 'd', base: 'd', platform: 'bash', mockValid: true },
    ];
    const testServer = { platform: 'windows' };
    const plan = validate.planValidations(coverage, testServer);

    expect(plan).toHaveProperty('toRun');
    expect(plan).toHaveProperty('notValidatable');
    expect(plan).toHaveProperty('skippedValid');

    expect(plan.toRun.map(e => e.alias)).toEqual(['a']);
    expect(plan.notValidatable.map(e => e.alias)).toEqual(['b']);
    expect(plan.skippedValid.map(e => e.alias)).toEqual(['c', 'd']);
  });

  test('testServer platform linux: toRun=[b], notValidatable=[a], skippedValid=[c,d]', () => {
    const coverage = [
      { alias: 'a', base: 'a', platform: 'ps1', mockValid: false },
      { alias: 'b', base: 'b', platform: 'bash', mockValid: false },
      { alias: 'c', base: 'c', platform: 'ps1', mockValid: true },
      { alias: 'd', base: 'd', platform: 'bash', mockValid: true },
    ];
    const testServer = { platform: 'linux' };
    const plan = validate.planValidations(coverage, testServer);

    expect(plan.toRun.map(e => e.alias)).toEqual(['b']);
    expect(plan.notValidatable.map(e => e.alias)).toEqual(['a']);
    expect(plan.skippedValid.map(e => e.alias)).toEqual(['c', 'd']);
  });

  test('mockValid entries always go to skippedValid regardless of platform', () => {
    const coverage = [
      { alias: 'x', base: 'x', platform: 'ps1', mockValid: true },
      { alias: 'y', base: 'y', platform: 'bash', mockValid: true },
    ];

    ['windows', 'linux'].forEach(platform => {
      const plan = validate.planValidations(coverage, { platform });
      expect(plan.skippedValid.map(e => e.alias).sort()).toEqual(['x', 'y']);
      expect(plan.toRun).toHaveLength(0);
      expect(plan.notValidatable).toHaveLength(0);
    });
  });
});

describe('saveMockResponse', () => {
  test('saveMockResponse writes and returns the correct path', () => {
    const unique = 'validate_tmp_' + process.pid + '_' + Date.now();
    const filePath = validate.saveMockResponse('linux', unique, '{"x":1}');

    expect(typeof filePath).toBe('string');
    expect(filePath).toMatch(/mock_data\/bash\/validate_tmp_\d+_\d+\.json$/);
    expect(fs.existsSync(filePath)).toBe(true);

    const content = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    expect(content).toEqual({ x: 1 });

    // Clean up immediately
    fs.unlinkSync(filePath);
    expect(fs.existsSync(filePath)).toBe(false);
  });

  test('saveMockResponse with platform "windows" writes to ps1 dir', () => {
    const unique = 'validate_tmp2_' + process.pid + '_' + Date.now();
    const filePath = validate.saveMockResponse('windows', unique, '{"y":2}');

    expect(fs.existsSync(filePath)).toBe(true);
    expect(filePath).toMatch(/mock_data\/ps1\/validate_tmp2_\d+_\d+\.json$/);

    const content = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    expect(content).toEqual({ y: 2 });

    // Clean up
    fs.unlinkSync(filePath);
  });
});

describe('loadTestServer', () => {
  test('loadTestServer returns null when file does not exist', () => {
    // testserver.js does not exist in the worktree
    if (!fs.existsSync(validate.TESTSERVER_PATH)) {
      const result = validate.loadTestServer();
      expect(result).toBeNull();
    }
  });

  test('loadTestServer returns null when file exists but is invalid', () => {
    // Create a temp invalid file at TESTSERVER_PATH if it doesn't exist
    const testPath = validate.TESTSERVER_PATH;
    if (fs.existsSync(testPath)) {
      // Save original
      const original = fs.readFileSync(testPath, 'utf8');
      // Write invalid content
      fs.writeFileSync(testPath, 'not valid js', 'utf8');
      jest.resetModules();
      const v2 = require('../validate.js');
      const result = v2.loadTestServer();
      expect(result).toBeNull();
      // Restore
      fs.writeFileSync(testPath, original, 'utf8');
      jest.resetModules();
    }
  });

  test('loadTestServer returns normalized object when file is valid', () => {
    const testPath = validate.TESTSERVER_PATH;
    if (fs.existsSync(testPath)) {
      jest.resetModules();
      const v2 = require('../validate.js');
      const result = v2.loadTestServer();

      expect(result).not.toBeNull();
      expect(typeof result).toBe('object');
      expect(typeof result.host).toBe('string');
      expect(result.host.length).toBeGreaterThan(0);
      expect(typeof result.user).toBe('string');
      expect(result.user.length).toBeGreaterThan(0);
      expect(typeof result.password).toBe('string');
      expect(result.password.length).toBeGreaterThan(0);
      expect(typeof result.port).toBe('number');
      expect(['windows', 'linux']).toContain(result.platform);
    }
  });
});

describe('real validation run (integration — auto-skip)', () => {
  test('runValidations / main auto-skips when testserver.js is absent', (done) => {
    if (!fs.existsSync(validate.TESTSERVER_PATH)) {
      console.log(`Skipping: testserver.js not present at ${validate.TESTSERVER_PATH}`);
      return done();
    }

    // If present, run the real validation
    jest.setTimeout(60000);

    (async () => {
      // Save original env
      const savedMockMode = process.env.MOCK_MODE;
      const savedMockLatency = process.env.MOCK_LATENCY_MS;
      process.env.MOCK_MODE = '1';
      process.env.MOCK_LATENCY_MS = '0';

      jest.resetModules();
      const v = require('../validate.js');
      const exitCode = await v.main();

      // Restore env
      if (savedMockMode === undefined) delete process.env.MOCK_MODE;
      else process.env.MOCK_MODE = savedMockMode;
      if (savedMockLatency === undefined) delete process.env.MOCK_LATENCY_MS;
      else process.env.MOCK_LATENCY_MS = savedMockLatency;

      expect(typeof exitCode).toBe('number');
      expect([0, 1]).toContain(exitCode);

      // After a successful run, coverage entries that were toRun should now have mock files
      const coverage = v.scanMockCoverage();
      coverage.forEach(entry => {
        if (entry.mockValid === false) {
          // The file should now exist after the run
          expect(fs.existsSync(entry.mockFile)).toBe(true);
        }
      });
    })().then(done).catch(done);
  });
});

afterAll(() => {
  // Safety sweep: remove any validate_tmp_* files that may have been left behind
  const mockDataBash = path.join(__dirname, '..', 'mock_data', 'bash');
  const mockDataPs1 = path.join(__dirname, '..', 'mock_data', 'ps1');

  [mockDataBash, mockDataPs1].forEach(dir => {
    if (fs.existsSync(dir)) {
      try {
        const files = fs.readdirSync(dir);
        files.forEach(f => {
          if (f.startsWith('validate_tmp_') && f.endsWith('.json')) {
            fs.unlinkSync(path.join(dir, f));
          }
        });
      } catch { /* ignore cleanup errors */ }
    }
  });
});
