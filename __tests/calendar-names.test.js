'use strict';

/**
 * R6 — frontend/src/lib/calendar-names.js (pure ESM; exercised via a node
 * child process, same pattern as summary-pie.test.js): accent-folded name
 * grouping for the results calendar navigator. Spellings that match exactly
 * except for diacritics ("José Silva" / "Jose Silva", "Ó Briain" / "O Briain")
 * group together; case is preserved (accent-insensitive only).
 */
const path = require('path');
const { execFileSync } = require('child_process');

const PROJECT_ROOT = path.join(__dirname, '..');

const ESM_PROBE = `
import { foldNameKey, sameName } from './frontend/src/lib/calendar-names.js';

const out = {};
out.foldsBasic = foldNameKey('José Silva');
out.foldsCedilla = foldNameKey('Ça affecte');
out.foldsCombining = foldNameKey('Ó Briain');       // precomposed O-acute
out.foldsPreservesCase = foldNameKey('JOSE');
out.same1 = sameName('José Silva', 'Jose Silva');
out.same2 = sameName('Ó Briain', 'O Briain');
out.same3 = sameName('José Silva', 'Jose Silva '); // trailing space differs → NOT same
out.sameCaseDistinct = sameName('JOSE', 'Jose');   // case NOT folded → distinct
out.sameEmpty = sameName('', 'Jose');
out.sameNull = sameName(null, 'Jose');
out.foldsNonString = foldNameKey(42);
out.foldsIdentity = foldNameKey('plain name');
process.stdout.write(JSON.stringify(out));
`;

describe('calendar-names.foldNameKey / sameName (R6 accent grouping)', () => {
  let out;
  beforeAll(() => {
    const stdout = execFileSync(
      process.execPath,
      ['--input-type=module', '-e', ESM_PROBE],
      { cwd: PROJECT_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
    out = JSON.parse(stdout);
  }, 30000);

  test('diacritics are stripped (precomposed forms fold to ASCII)', () => {
    expect(out.foldsBasic).toBe('Jose Silva');
    expect(out.foldsCedilla).toBe('Ca affecte');
    expect(out.foldsCombining).toBe('O Briain');
  });

  test('case is preserved (R6: accents only, not case-folding)', () => {
    expect(out.foldsPreservesCase).toBe('JOSE');
  });

  test('sameName groups accent variants', () => {
    expect(out.same1).toBe(true);
    expect(out.same2).toBe(true);
  });

  test('sameName does not over-group: whitespace, case, empty, null', () => {
    expect(out.same3).toBe(false);
    expect(out.sameCaseDistinct).toBe(false);
    expect(out.sameEmpty).toBe(false);
    expect(out.sameNull).toBe(false);
  });

  test('foldNameKey is total (numbers, plain strings, null-ish)', () => {
    expect(out.foldsNonString).toBe('42');
    expect(out.foldsIdentity).toBe('plain name');
  });
});