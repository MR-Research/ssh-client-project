/**
 * lib/decode.js — Robust decoding of raw SSH channel bytes (item 1, Round 4).
 *
 * Background: the old capture path did `output += data.toString()` (utf8,
 * non-fatal) per chunk. That is broken in two ways:
 *   1. A multibyte UTF-8 sequence split across two socket chunks becomes a
 *      lone invalid byte in the first chunk → U+FFFD replacement damage that
 *      is never repaired when the remaining bytes arrive.
 *   2. Windows PowerShell on the fleet emits cp1252-ish bytes (e.g. 0xFA = 'ú')
 *      that are not valid UTF-8 → the strict reading of the full buffer also
 *      fails and needs a fallback.
 *
 * Fix: accumulate raw Buffer chunks for the whole stream, then decode ONCE:
 *   - strip a UTF-8 BOM (EF BB BF) when present,
 *   - try `TextDecoder('utf-8', {fatal:true})` (strict; also handles the
 *     chunk-boundary case correctly because we decode the full buffer),
 *   - on failure fall back windows-1252 → cp850 → latin1 (each in try/catch —
 *     small-icu builds lack some single-byte encoders), console.warn ONCE per
 *     process when a non-UTF-8 fallback wins, naming the decoder that did.
 *   - strip the BOM character (U+FEFF) if one remains (e.g. latin1 view of EF BB BF).
 *
 * Pure module: no fs / express / ssh2 imports.
 */

'use strict';

const UTF8_BOM = [0xef, 0xbb, 0xbf];
// Fallback chain order matters: cp1252 first (PowerShell console default),
// then cp850, then latin1 (always available via Buffer.toString).
const FALLBACK_ENCODINGS = ['windows-1252', 'cp850'];

let fallbackWarned = false;

/** Strip a leading BOM character (U+FEFF) from a decoded string. */
function stripBom(s) {
  if (typeof s !== 'string') return s;
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

/**
 * Decode raw channel bytes into a string.
 * @param {Buffer} buf - accumulated stdout (or stderr) bytes for the whole stream
 * @returns {string}
 */
function decodeSshBytes(buf) {
  if (!Buffer.isBuffer(buf)) {
    buf = Buffer.from(buf === undefined || buf === null ? '' : String(buf), 'utf8');
  }
  // Strip the UTF-8 BOM byte sequence before any decoding attempt.
  if (buf.length >= 3 && buf[0] === UTF8_BOM[0] && buf[1] === UTF8_BOM[1] && buf[2] === UTF8_BOM[2]) {
    buf = buf.slice(3);
  }
  try {
    return stripBom(new TextDecoder('utf-8', { fatal: true }).decode(buf));
  } catch (e) {
    // Not valid UTF-8 → single-byte fallback chain (try/catch: small-icu
    // builds may not ship windows-1252 or cp850; latin1 is always available).
    for (const enc of FALLBACK_ENCODINGS) {
      try {
        const text = new TextDecoder(enc).decode(buf);
        if (!fallbackWarned) {
          fallbackWarned = true;
          console.warn(`decode: SSH output is not valid UTF-8 — decoded with '${enc}' (single-byte fallback)`);
        }
        return stripBom(text);
      } catch (e2) {
        /* encoder unavailable on this ICU build — try the next one */
      }
    }
    if (!fallbackWarned) {
      fallbackWarned = true;
      console.warn(`decode: SSH output is not valid UTF-8 — decoded with 'latin1' (single-byte fallback)`);
    }
    return stripBom(buf.toString('latin1'));
  }
}

module.exports = {
  decodeSshBytes,
  stripBom,
  // Test hook: re-arm the once-per-process fallback warning.
  _resetFallbackWarn: () => { fallbackWarned = false; }
};
