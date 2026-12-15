/**
 * src/lib/ndjson-stream.js — incremental NDJSON line parser + fetch-stream reader.
 *
 * The backend streams one LF-terminated JSON object per line (HTTP chunked
 * transfer is decoded transparently by the browser). This module buffers
 * partial lines, yields complete ones, and exposes streamNdjson() for the
 * live-run islands. Pure — no React imports, unit-testable.
 */

/**
 * Create a line parser.
 * @param {(obj: object) => void} onMessage called per complete JSON line
 * @returns {{ feed(chunk: string): void, flush(): void }}
 */
export function createNdjsonParser(onMessage) {
  let buffer = '';
  function emitLine(line) {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      onMessage(JSON.parse(trimmed));
    } catch (e) {
      // malformed line — skip defensively (never break the stream)
      console.warn('ndjson: skipped unparseable line', e);
    }
  }
  return {
    feed(chunk) {
      buffer += chunk;
      let idx;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        emitLine(buffer.slice(0, idx));
        buffer = buffer.slice(idx + 1);
      }
      // safety: cap runaway buffers (defensive against a stuck server)
      if (buffer.length > 32 * 1024 * 1024) {
        console.warn('ndjson: buffer cap hit, discarding partial line');
        buffer = '';
      }
    },
    flush() {
      if (buffer.trim()) emitLine(buffer);
      buffer = '';
    }
  };
}

/**
 * Fetch a URL and stream its NDJSON body.
 * @param {string} url
 * @param {{ onMessage: (obj: object) => void, signal?: AbortSignal,
 *           onError?: (res: Response, body?: object|null) => void }} opts
 * @param {RequestInit} [init] optional extra fetch init (R4: e.g. the POST
 *           /run JSON-body alias) — spread under `signal`; back-compatible.
 * @returns {Promise<{ status: number, received: number }>}
 */
export async function streamNdjson(url, { onMessage, signal, onError } = {}, init = {}) {
  const res = await fetch(url, { ...init, signal });
  if (!res.ok) {
    // non-200 bodies are single JSON objects (validation/format errors), not a stream
    let errBody = null;
    try { errBody = await res.json(); } catch (e) { /* ignore */ }
    if (onError) onError(res, errBody);
    return { status: res.status, received: 0 };
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  const feedParser = createNdjsonParser((obj) => { received++; onMessage(obj); });
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    feedParser.feed(decoder.decode(value, { stream: true }));
  }
  feedParser.feed(decoder.decode()); // flush decoder tail
  feedParser.flush();                // flush any trailing line without \n
  return { status: res.status, received };
}

/**
 * Parse a FULL stored results body (e.g. GET /results/:id .ndjson text) into
 * an array of envelopes. Convenience for the past-runs views.
 */
export function parseNdjsonText(text) {
  const out = [];
  String(text || '').split('\n').forEach(line => {
    const t = line.trim();
    if (!t) return;
    try { out.push(JSON.parse(t)); } catch (e) { /* skip */ }
  });
  return out;
}