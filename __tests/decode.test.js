'use strict';

/**
 * Round-4 item 1: UTF-8 decode fix.
 *
 *   - lib/decode.js: stripBom / decodeSshBytes (strict UTF-8 first, then
 *     windows-1252 → cp850 → latin1 fallback chain, BOM byte + char stripping)
 *   - server.js: raw Buffer accumulation (no per-chunk toString concat),
 *     stream.stderr stream subscription, BOM strip in finalizeOutput,
 *     '; charset=utf-8' on every streaming writeHead.
 *
 * All fixtures are in-memory Buffers — no hosts, no SSH, no servers.json.
 */

const fs = require('fs');
const path = require('path');

const decodeLib = require('../lib/decode');
const { decodeSshBytes, stripBom } = decodeLib;

describe('decodeSshBytes — strict UTF-8 path', () => {
  test('round trip keeps "David Cantú" intact', () => {
    const input = Buffer.from('{"DisplayName":"David Cantú"}', 'utf8');
    expect(decodeSshBytes(input)).toBe('{"DisplayName":"David Cantú"}');
  });

  test('multibyte sequence split across chunk boundaries decodes to ú', () => {
    // C3 BA is 'ú' in UTF-8; the old per-chunk `output += data.toString()`
    // path saw a lone 0xC3 in chunk 1 and a lone 0xBA in chunk 2.
    const buf = Buffer.concat([
      Buffer.from('{"DisplayName":"Cant', 'utf8'),
      Buffer.from('C3', 'hex'),
      Buffer.from('BA', 'hex'),
      Buffer.from('"}', 'utf8')
    ]);
    expect(decodeSshBytes(buf)).toBe('{"DisplayName":"Cantú"}');

    // Pin the old path as broken: per-chunk utf8 decoding of the split pieces
    // produces U+FFFD on both halves.
    const oldPath = Buffer.from('C3', 'hex').toString('utf8') + Buffer.from('BA').toString('utf8');
    expect(oldPath).toContain('\uFFFD');
  });
});

describe('decodeSshBytes — non-UTF-8 fallback chain', () => {
  test('cp1252 wire byte 0xFA decodes to ú (not U+FFFD)', () => {
    const buf = Buffer.from('{"DisplayName":"Cant\xfa"}', 'binary');
    // Pin the old path as broken: plain utf8 decode replaces 0xFA with U+FFFD.
    expect(buf.toString('utf8')).toContain('\uFFFD');
    // New path: strict UTF-8 fails, windows-1252 wins, 0xFA → 'ú'.
    const out = decodeSshBytes(buf);
    expect(out).toBe('{"DisplayName":"Cantú"}');
    expect(out).not.toContain('\uFFFD');
  });

  test('latin1 backstop maps 0xFA to ú (small-icu safe)', () => {
    const buf = Buffer.from('A\xfa', 'binary');
    const out = decodeSshBytes(buf);
    expect(out).toHaveLength(2);
    expect(out[0]).toBe('A');
    expect(out[1]).toBe('ú'); // windows-1252 and latin1 both map 0xFA → ú
  });

  test('warns exactly once per process when a non-UTF-8 fallback wins, naming the decoder', () => {
    decodeLib._resetFallbackWarn();
    const spy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    decodeSshBytes(Buffer.from([0xfa]));
    decodeSshBytes(Buffer.from([0xfb]));
    decodeSshBytes(Buffer.from('plain utf8', 'utf8')); // strict path: no warn
    const fallbackWarns = spy.mock.calls.filter(c => String(c[0]).includes('fallback'));
    expect(fallbackWarns.length).toBe(1);
    expect(String(fallbackWarns[0][0])).toMatch(/(windows-1252|cp850|latin1)/);
    spy.mockRestore();
  });
});

describe('stripBom', () => {
  test('strips a leading U+FEFF, leaves other strings untouched', () => {
    expect(stripBom('\uFEFF{"a":1}')).toBe('{"a":1}');
    expect(stripBom('{"a":1}')).toBe('{"a":1}');
    expect(stripBom('')).toBe('');
    expect(stripBom(null)).toBe(null);
  });

  test('decodeSshBytes strips the EF BB BF byte sequence before JSON.parse', () => {
    const buf = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from('{"DisplayName":"David Cantú"}', 'utf8')
    ]);
    const text = decodeSshBytes(buf);
    expect(text.startsWith('\uFEFF')).toBe(false);
    expect(JSON.parse(text)).toEqual({ DisplayName: 'David Cantú' });
  });
});

describe('finalizeOutput (exported from server.js)', () => {
  test('BOM-prefixed JSON parses → _ssh_status true', () => {
    const { finalizeOutput } = require('../server.js');
    // same pre-initialized shape connectAndExecute uses
    const response = { _ssh_status: false, _ssh_error: null, json_response: null };
    finalizeOutput(response, '\uFEFF{"ok":true}', '', 0);
    expect(response._ssh_status).toBe(true);
    expect(response.json_response).toEqual({ ok: true });
    expect(response._ssh_error).toBeNull();
  });

  test('stderr text feeds _ssh_error when stdout is not valid JSON (unchanged behavior)', () => {
    const { finalizeOutput } = require('../server.js');
    const response = {};
    finalizeOutput(response, 'not json at all', 'Get-ADUser : access denied', 1);
    expect(response._ssh_status).toBe(false);
    expect(response.json_response).toBeNull();
    expect(response._ssh_error).toBe('Get-ADUser : access denied');
  });

  test('clean stdout without stderr falls back to the generic message', () => {
    const { finalizeOutput } = require('../server.js');
    const response = {};
    finalizeOutput(response, 'hello', '', 0);
    expect(response._ssh_status).toBe(false);
    expect(response._ssh_error).toBe('Output is not valid JSON');
  });
});

describe('server.js static pins (item 1)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');

  test('long per-chunk `output +=` / `stderr +=` string-concat patterns are gone', () => {
    expect(src).not.toMatch(/output\s*\+=/);
    expect(src).not.toMatch(/stderr\s*\+=/);
    expect(src).toContain('decodeLib.decodeSshBytes');
  });

  test('stderr is subscribed via the stream.stderr STREAM (ssh2 ClientStderr), not a dead "stderr" event', () => {
    expect(src).toContain("stream.stderr.on('data'");
    expect(src).not.toMatch(/stream\.on\('stderr'/);
  });

  test('every streaming writeHead(200) advertises charset=utf-8', () => {
    const heads = (src.match(/writeHead\(200/g) || []).length;
    const charsets = (src.match(/charset=utf-8/g) || []).length;
    expect(heads).toBeGreaterThan(0);
    expect(charsets).toBe(heads);
  });
});
