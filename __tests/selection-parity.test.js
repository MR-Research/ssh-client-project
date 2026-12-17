'use strict';

/**
 * Round-4 selection-parity gate: backend lib/selection.js (CommonJS) and the
 * frontend ESM mirror frontend/src/lib/selection.js must produce IDENTICAL
 * results for every selection fixture (same discipline as schema-parity).
 * The ESM module is exercised via a node child process.
 */
const { execFileSync } = require('child_process');
const path = require('path');

const backend = require('../lib/selection.js');
const PROJECT_ROOT = path.join(__dirname, '..');

// Shared fleet-context fixture (identical literal in both realms).
const CTX_SRC = `
const ctx = {
  knownSites: [{ id: 'S1', name: 'Site One' }, { id: 'S2', name: 'Site Two' }],
  knownCommands: ['get_server_stats', 'multi_cmd_demo', 'get_pw_expiry_dates'],
  servers: [
    { name: 'WIN-A', siteId: 'S1', siteName: 'Site One', platform: 'windows' },
    { name: 'LIN-A', siteId: 'S1', siteName: 'Site One', platform: 'linux' },
    { name: 'WIN-B', siteId: 'S2', siteName: 'Site Two', platform: 'windows' },
    { name: 'DUP',   siteId: 'S1', siteName: 'Site One', platform: 'linux' },
    { name: 'DUP',   siteId: 'S2', siteName: 'Site Two', platform: 'windows' }
  ],
  isAllowed: (sc, cmd) => !(cmd === 'get_pw_expiry_dates' && sc.platform === 'linux')
};
`;

const SCRIPT_SRC = `
import { parseList, togglePicker, selectionQuery, selectionLabel, validateSelectionSyntax, planSelection, envelopeForSkip } from './frontend/src/lib/selection.js';
${CTX_SRC}
const input = JSON.parse(process.argv[1]);
const out = input.map(f => {
  switch (f.op) {
    case 'parseList': return { op: f.op, arg: f.arg, value: parseList(f.arg) };
    case 'toggle': return { op: f.op, sel: f.sel, facet: f.facet, value: f.value, next: togglePicker(f.sel, f.facet, f.value) };
    case 'query': return { op: f.op, sel: f.sel, query: selectionQuery(f.sel), label: selectionLabel(f.sel) };
    case 'syntax': return { op: f.op, sel: f.sel, res: validateSelectionSyntax(f.sel) };
    case 'plan': return { op: f.op, sel: f.sel, plan: planSelection(f.sel, ctx) };
    case 'skip': return { op: f.op, env: envelopeForSkip(f.server, f.command, { command_list: [f.command], commandName: f.command }) };
    default: return { op: f.op, unknown: true };
  }
});
process.stdout.write(JSON.stringify(out));
`;

const FIXTURES = [
  // parseList
  { op: 'parseList', arg: undefined },
  { op: 'parseList', arg: '' },
  { op: 'parseList', arg: '  a , b ,,a, c ' },
  { op: 'parseList', arg: ['x', 'x', 'y'] },
  { op: 'parseList', arg: ['ok', 42] },
  // togglePicker: pure per-facet toggles (R4-b-2 — facets coexist, no cross-clear;
  // containment is a plan-time check, so these fixtures still parity-check the reducer)
  { op: 'toggle', sel: { commands: [], sites: [], servers: [] }, facet: 'sites', value: 'S1' },
  { op: 'toggle', sel: { commands: [], sites: ['S1'], servers: [] }, facet: 'servers', value: 'WIN-A' },
  { op: 'toggle', sel: { commands: [], sites: ['S1'], servers: ['WIN-A'] }, facet: 'sites', value: 'S2' },
  { op: 'toggle', sel: { commands: ['get_server_stats'], sites: ['S1'], servers: ['WIN-A'] }, facet: 'sites', value: 'S1' },
  { op: 'toggle', sel: { commands: ['get_server_stats'], sites: [], servers: ['WIN-A'] }, facet: 'servers', value: 'WIN-B' },
  // selectionQuery / selectionLabel
  { op: 'query', sel: { commands: [], sites: [], servers: [] } },
  { op: 'query', sel: { commands: ['get_server_stats', 'multi_cmd_demo'], sites: ['S1'], servers: [] } },
  { op: 'query', sel: { commands: [], sites: [], servers: ['WIN-A', 'S2/WIN-B'] } },
  // validateSelectionSyntax (R4-b-2: combined sites+servers passes syntax; containment is plan-stage)
  { op: 'syntax', sel: { commands: [], sites: ['S1'], servers: ['WIN-A'] } },
  { op: 'syntax', sel: { commands: ['get_server_stats'], sites: [], servers: [] } },
  { op: 'syntax', sel: { commands: [], sites: [], servers: ['WIN,A'] } },
  { op: 'syntax', sel: { commands: [], sites: [], servers: ['a/b/c'] } },
  { op: 'syntax', sel: { commands: Array.from({ length: 60 }, (_, i) => 'c' + i), sites: [], servers: [] } },
  // planSelection (fleet ctx identical in both realms)
  { op: 'plan', sel: { commands: [], sites: [], servers: [] } },
  { op: 'plan', sel: { commands: ['get_server_stats'], sites: [], servers: [] } },
  { op: 'plan', sel: { commands: [], sites: ['S1'], servers: [] } },
  { op: 'plan', sel: { commands: ['get_pw_expiry_dates'], sites: ['S1'], servers: [] } }, // linux skips
  { op: 'plan', sel: { commands: [], sites: [], servers: ['WIN-A'] } },
  { op: 'plan', sel: { commands: [], sites: ['S1'], servers: ['WIN-A'] } },                 // R4-b-2: contained → ok:true
  { op: 'plan', sel: { commands: [], sites: ['S2'], servers: ['WIN-A'] } },                 // R4-b-2: sites_not_covering
  { op: 'plan', sel: { commands: [], sites: ['S1'], servers: ['WIN-A', 'S2/WIN-B'] } },     // R4-b-2: mixed — covered + offender
  { op: 'plan', sel: { commands: [], sites: ['S1'], servers: ['DUP'] } },                   // R4-b-2: ambiguous_server beats sites_not_covering
  { op: 'plan', sel: { commands: [], sites: [], servers: ['DUP'] } },                      // ambiguous
  { op: 'plan', sel: { commands: [], sites: [], servers: ['S2/DUP'] } },                   // qualified
  { op: 'plan', sel: { commands: [], sites: ['NOPE'], servers: [] } },                     // unknown_site
  { op: 'plan', sel: { commands: [], sites: [], servers: ['GHOST'] } },                    // unknown_server
  { op: 'plan', sel: { commands: ['nope'], sites: [], servers: [] } },                     // unknown_command
  // envelopeForSkip shape
  { op: 'skip', server: { name: 'LIN-A', siteId: 'S1', siteName: 'Site One', platform: 'linux', host: '10.0.0.40', port: 22, user: 'u' }, command: 'get_pw_expiry_dates' }
];

const strip = v => JSON.parse(JSON.stringify(v)); // undefined-key normalization

describe('selection mirror parity — backend CJS vs frontend ESM', () => {
  let feOut;
  beforeAll(() => {
    const stdout = execFileSync(
      process.execPath,
      ['--input-type=module', '-e', SCRIPT_SRC, JSON.stringify(FIXTURES), process.argv[1]],
      { cwd: PROJECT_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
    feOut = JSON.parse(stdout);
  }, 30000);

  test('every fixture produces identical results in both realms', () => {
    const diffs = [];
    FIXTURES.forEach((f, i) => {
      let be;
      switch (f.op) {
        case 'parseList': be = { op: f.op, arg: f.arg, value: backend.parseList(f.arg) }; break;
        case 'toggle': be = { op: f.op, sel: f.sel, facet: f.facet, value: f.value, next: backend.togglePicker(f.sel, f.facet, f.value) }; break;
        case 'query': be = { op: f.op, sel: f.sel, query: backend.selectionQuery(f.sel), label: backend.selectionLabel(f.sel) }; break;
        case 'syntax': be = { op: f.op, sel: f.sel, res: backend.validateSelectionSyntax(f.sel) }; break;
        case 'plan': be = { op: f.op, sel: f.sel, plan: backend.planSelection(f.sel, ctxForTest()) }; break;
        case 'skip': be = { op: f.op, env: backend.envelopeForSkip(f.server, f.command, { command_list: [f.command], commandName: f.command }) }; break;
      }
      const a = JSON.stringify(strip(be));
      const b = JSON.stringify(strip(feOut[i]));
      if (a !== b) diffs.push(`fixture ${i} (${f.op}): backend=${a.slice(0, 300)} frontend=${b.slice(0, 300)}`);
    });
    expect(diffs).toEqual([]);
  });

  test('export surface parity', () => {
    const fs = require('fs');
    const src = fs.readFileSync(path.join(PROJECT_ROOT, 'frontend/src/lib/selection.js'), 'utf8');
    const exportBlock = src.slice(src.lastIndexOf('export {'));
    for (const name of Object.keys(backend)) {
      if (name === 'default') continue;
      expect(exportBlock).toContain(name);
    }
    expect(src).toMatch(/MIRROR/i);
  });

  function ctxForTest() {
    // Mirror of CTX_SRC for the backend realm (isAllowed identical semantics).
    return {
      knownSites: [{ id: 'S1', name: 'Site One' }, { id: 'S2', name: 'Site Two' }],
      knownCommands: ['get_server_stats', 'multi_cmd_demo', 'get_pw_expiry_dates'],
      servers: [
        { name: 'WIN-A', siteId: 'S1', siteName: 'Site One', platform: 'windows' },
        { name: 'LIN-A', siteId: 'S1', siteName: 'Site One', platform: 'linux' },
        { name: 'WIN-B', siteId: 'S2', siteName: 'Site Two', platform: 'windows' },
        { name: 'DUP', siteId: 'S1', siteName: 'Site One', platform: 'linux' },
        { name: 'DUP', siteId: 'S2', siteName: 'Site Two', platform: 'windows' }
      ],
      isAllowed: (sc, cmd) => !(cmd === 'get_pw_expiry_dates' && sc.platform === 'linux')
    };
  }
});