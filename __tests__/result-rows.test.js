'use strict';

/**
 * R4 item 8 — metrics.filterRowsByCommand (frontend ESM lib, exercised via a
 * node child process, same pattern as envelope-rows.test.js):
 *   - falsy `pinned` (undefined / null / '') → rows returned unchanged;
 *   - pinned → only rows whose `command === String(pinned)`, original order
 *     preserved; rows whose command is ''/missing are dropped.
 */
const path = require('path');
const { execFileSync } = require('child_process');

const PROJECT_ROOT = path.join(__dirname, '..');

const ESM_PROBE = `
import { filterRowsByCommand } from './frontend/src/lib/metrics.js';

const rows = [
  { command: 'get_server_stats', host: 'a' },
  { command: 'multi_cmd_demo', host: 'b' },
  { command: 'get_server_stats', host: 'c' },
  { command: '', host: 'd' },
  { command: 'get_server_stats', host: 'e' },
  { command: 'multi_cmd_demo', host: 'f' }
];

const out = {};

// Falsy pin → the SAME rows array is returned (no copy, no reordering).
out.passthrough = {
  emptyString: filterRowsByCommand(rows, '') === rows,
  null: filterRowsByCommand(rows, null) === rows,
  undefined: filterRowsByCommand(rows, undefined) === rows
};

// Exact filtering: only matching commands, original order preserved.
const pinned = filterRowsByCommand(rows, 'get_server_stats');
out.pinned = {
  hosts: pinned.map(r => r.host),
  commands: [...new Set(pinned.map(r => r.command))],
  // The ''-command row is dropped (it never matches a pinned command).
  hasEmptyCommand: pinned.some(r => r.command === '')
};

// Pinning a command with no matching rows → empty array (not the input).
out.noMatches = {
  count: filterRowsByCommand(rows, 'no_such_command').length,
  isInput: filterRowsByCommand(rows, 'no_such_command') === rows
};

// String(pinned): non-string pins coerce to the same match.
out.coerced = filterRowsByCommand(rows, 42).length;

process.stdout.write(JSON.stringify(out));
`;

describe('metrics.filterRowsByCommand (R4 item 8)', () => {
  let out;
  beforeAll(() => {
    const stdout = execFileSync(
      process.execPath,
      ['--input-type=module', '-e', ESM_PROBE],
      { cwd: PROJECT_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
    out = JSON.parse(stdout);
  }, 30000);

  test('falsy pin returns the rows unchanged (same array identity)', () => {
    expect(out.passthrough.emptyString).toBe(true);
    expect(out.passthrough.null).toBe(true);
    expect(out.passthrough.undefined).toBe(true);
  });

  test('pinned filter keeps only matching commands, in original order', () => {
    expect(out.pinned.hosts).toEqual(['a', 'c', 'e']);
    expect(out.pinned.commands).toEqual(['get_server_stats']);
  });

  test("''-command rows are dropped when pinned", () => {
    expect(out.pinned.hasEmptyCommand).toBe(false);
  });

  test('a pin with no matches yields an empty (new) array', () => {
    expect(out.noMatches.count).toBe(0);
    expect(out.noMatches.isInput).toBe(false);
  });

  test('non-string pins are String()-coerced (no match for 42)', () => {
    expect(out.coerced).toBe(0);
  });
});
