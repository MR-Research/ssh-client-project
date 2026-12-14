/**
 * Test-safety regression suite — pins the ABSOLUTE RESTRICTION:
 * tests may never connect to real fleet hosts (servers.json); they only ever
 * target the sanctioned 10.0.0.x test lab (servers.test.json) or loopback.
 *
 * These are static/structural checks so the guard survives refactors.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

describe('sanctioned test fleet (servers.test.json)', () => {
  let cfg;
  beforeAll(() => {
    const p = path.join(ROOT, 'servers.test.json');
    if (!fs.existsSync(p)) return pending('servers.test.json not present on this checkout');
    cfg = JSON.parse(read('servers.test.json'));
  });

  const hosts = () => {
    const out = [];
    const walk = x => {
      if (Array.isArray(x)) return x.forEach(walk);
      if (x && typeof x === 'object') {
        if (x.host) out.push(x);
        Object.values(x).forEach(walk);
      }
    };
    walk(cfg);
    return out;
  };

  test('every host is on the sanctioned 10.0.0.x test subnet', () => {
    hosts().forEach(s => {
      expect(s.host).toMatch(/^10\.0\.0\.\d{1,3}$/);
    });
  });

  test('provides both a linux and a windows test server', () => {
    const platforms = hosts().map(s => s.platform);
    expect(platforms).toContain('linux');
    expect(platforms).toContain('windows');
  });

  test('file is gitignored (it embeds credentials)', () => {
    expect(read('.gitignore')).toMatch(/^servers\.test\.json$/m);
  });
});

describe('real-SSH integration guard (ssh-integration.test.js)', () => {
  const src = () => read('__tests/ssh-integration.test.js');

  test('declares a host allowlist regex limited to 10.0.0.x and loopback', () => {
    expect(src()).toMatch(/ALLOWED_HOST_RE\s*=\s*\/\^\(10\\\.0\\\.0\\\./);
    expect(src()).toMatch(/127\\\.|localhost/);
  });

  test('enforces the allowlist inside beforeAll (hard-fail before any connect)', () => {
    const s = src();
    const have = s.indexOf('assertHostAllowed(TEST_CONFIG.host)');
    expect(have).toBeGreaterThan(-1);
    // guard must run before the first connection helper is usable
    expect(s.indexOf('beforeAll')).toBeLessThan(have);
  });

  test('guard rejects a real-fleet-looking host and accepts sanctioned ones', () => {
    const RE = /^(10\.0\.0\.\d{1,3}|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|localhost)$/;
    ['10.0.0.40', '10.0.0.215', '127.0.0.1', 'localhost'].forEach(h => expect(RE.test(h)).toBe(true));
    ['11.18.20.122', '192.168.1.10', '10.1.0.40', 'example.com'].forEach(h => expect(RE.test(h)).toBe(false));
  });
});

describe('runtime override plumbing', () => {
  test('server.js honours the SERVERS_FILE environment override', () => {
    expect(read('server.js')).toMatch(/process\.env\.SERVERS_FILE/);
  });

  test('"mock:test" script runs the mock backend against servers.test.json', () => {
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.scripts['mock:test']).toContain('SERVERS_FILE=servers.test.json');
  });
});

/**
 * Static host scan across ALL jest suites: every IPv4 literal any test file
 * carries must be on the sanctioned allow-list (10.0.0.x test lab, 127.0.0.0/8
 * loopback, or localhost). This keeps new test fixtures (Round-4 /run,
 * selection, decode, results suites) from drifting toward real fleet hosts.
 * test-safety.test.js itself is exempt — it embeds the violating hosts as
 * negative test literals.
 */
describe('test fixture host allow-list (static scan of __tests/)', () => {
  const ALLOWED = /^(10\.0\.0\.\d{1,3}|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|localhost)$/;
  const IP_LITERALS = /\b(\d{1,3}(?:\.\d{1,3}){3})\b/g;

  test('every IPv4 literal in every jest suite is sanctioned', () => {
    const testDir = path.join(ROOT, '__tests');
    const files = fs.readdirSync(testDir).filter(f =>
      f.endsWith('.test.js') && f !== 'test-safety.test.js'
    );
    expect(files.length).toBeGreaterThan(0);
    const violations = [];
    for (const f of files) {
      const src = fs.readFileSync(path.join(testDir, f), 'utf8');
      for (const m of src.matchAll(IP_LITERALS)) {
        if (!ALLOWED.test(m[1])) violations.push(`${f}: ${m[1]}`);
      }
    }
    expect(violations).toEqual([]);
  });

  test('the allow-list itself rejects real-fleet and private-LAN hosts', () => {
    const ALLOWED = /^(10\.0\.0\.\d{1,3}|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|localhost)$/;
    ['10.0.0.40', '127.0.0.1', 'localhost'].forEach(h => expect(ALLOWED.test(h)).toBe(true));
    ['11.18.20.122', '192.168.1.10', '10.1.0.40', '10.7.7.1'].forEach(h => expect(ALLOWED.test(h)).toBe(false));
  });
});