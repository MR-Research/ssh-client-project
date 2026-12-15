/**
 * lib/results.js — Run persistence for the SSH batch-execution API.
 *
 * Every execution run (any client, any endpoint) is recorded server-side in a
 * shared directory so any dashboard client can list and view past runs.
 *
 * Layout:
 *   results/<runId>/run-manifest.json   run metadata + counters
 *   results/<runId>/results.ndjson      one NDJSON envelope per line
 *                                       (identical schema to the stream wire format)
 *
 * runId: `<ISO-compact>-<rand4>` e.g. 2025-06-11T14-30-05-123Z-a3f2
 *        (colons sanitized to dashes — safe for Windows paths and zips).
 *
 * Env:
 *   RESULTS_DIR            override storage dir (default: <repoRoot>/results)
 *   RESULTS_MAX_RUNS       keep at most N newest runs   (default 200)
 *   RESULTS_RETENTION_DAYS delete runs older than N days (default 7)
 *   RESULTS_ENABLED        '0' disables recording (default enabled)
 *
 * Notes:
 *   - Synchronous append is intentional and safe for the single-process backend
 *     (documented assumption; not safe for a clustered/multi-instance backend).
 *   - The /results* read endpoints are exempt from the ?format=json gate
 *     (consistent with the root endpoint) — they only read stored data.
 */

const fs = require('fs');
const path = require('path');

const RESULTS_DIR = process.env.RESULTS_DIR
  ? path.resolve(process.env.RESULTS_DIR)
  : path.join(__dirname, '..', 'results');
const MAX_RUNS = parseInt(process.env.RESULTS_MAX_RUNS, 10) || 200;
const RETENTION_DAYS = parseInt(process.env.RESULTS_RETENTION_DAYS, 10) || 7;
const ENABLED = process.env.RESULTS_ENABLED !== '0';

// Path-traversal-safe run id validation: <ISO-compact with '-' for ':'>-<rand4>
const RUN_ID_RE = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[a-z0-9]{4}$/;

function ensureDir(dir) {
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { /* best effort */ }
}

function generateRunId() {
  // 2025-06-11T14:30:05.123Z -> 2025-06-11T14-30-05-123Z (colons AND dots sanitized)
  const iso = new Date().toISOString().replace(/[:.]/g, '-');
  const rand = Math.random().toString(36).slice(2, 6);
  return `${iso}-${rand}`;
}

function manifestPath(dir) { return path.join(dir, 'run-manifest.json'); }

function writeManifest(dir, manifest) {
  try {
    fs.writeFileSync(manifestPath(dir), JSON.stringify(manifest, null, 2), 'utf8');
  } catch (e) {
    console.warn(`results: could not write manifest: ${e.message}`);
  }
}

/**
 * Cap on how many skipped pairs are recorded verbatim in the manifest
 * (mirrors SELECTION_LIMITS.maxSkippedPairsRecorded in lib/selection.js).
 */
const SKIPPED_PAIRS_CAP = 50;

/**
 * Start a new run. Returns a recorder object:
 *   rec.record(result)   append one stream envelope and update counters
 *   rec.setExpected(n)   update the expected result count
 *   rec.addSkipped(e)    bump manifest.skipped + record the pair (capped)
 *   rec.finish({status}) finalize manifest ('completed' | 'aborted')
 *
 * Optional meta (R4-b /run): { selection, commandNames, commandName }
 *   - selection merged as manifest.selection (additive)
 *   - commandNames[] / commandName merged into manifest.query (existing
 *     readers of query.commandName stay unaffected: it is 'all' or the
 *     single command name, exactly as before).
 */
function startRun({ endpoint, query, meta } = {}) {
  const id = generateRunId();
  const dir = path.join(RESULTS_DIR, id);
  const resultsPath = path.join(dir, 'results.ndjson');

  const q = query && typeof query === 'object' ? query : {};
  if (meta) {
    if (Array.isArray(meta.commandNames)) q.commandNames = meta.commandNames;
    if (meta.commandName !== undefined) q.commandName = meta.commandName;
  }

  const manifest = {
    id,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    status: 'running',
    endpoint: endpoint || '',
    query: q,
    ...(meta && meta.selection ? { selection: meta.selection } : {}),
    expected: null,
    received: 0,
    succeeded: 0,
    failed: 0,
    skipped: 0,
    skippedPairs: [],
    skippedPairsTruncated: false
  };

  const recorder = {
    id,
    record(result) {
      if (!ENABLED) return;
      try {
        ensureDir(dir);
        fs.appendFileSync(resultsPath, JSON.stringify(result) + '\n', 'utf8');
        manifest.received++;
        if (result && result._ssh_status === true) manifest.succeeded++;
        else manifest.failed++;
        writeManifest(dir, manifest);
      } catch (e) {
        console.warn(`results: record failed for run ${id}: ${e.message}`);
      }
    },
    /**
     * Record one skipped (command-not-allowed) pair. The skip envelope is
     * ALSO recorded via rec.record() and counts as `failed` there (KPI
     * compat); the skipped counter here surfaces it as its own metric.
     */
    addSkipped(entry) {
      if (!ENABLED) return;
      try {
        ensureDir(dir);
        manifest.skipped++;
        if (manifest.skippedPairs.length < SKIPPED_PAIRS_CAP) {
          manifest.skippedPairs.push(entry);
        } else {
          manifest.skippedPairsTruncated = true;
        }
        writeManifest(dir, manifest);
      } catch (e) {
        console.warn(`results: addSkipped failed for run ${id}: ${e.message}`);
      }
    },
    setExpected(n) {
      if (typeof n === 'number' && !isNaN(n)) {
        manifest.expected = n;
        if (ENABLED) writeManifest(dir, manifest);
      }
    },
    finish({ status } = {}) {
      manifest.finishedAt = new Date().toISOString();
      manifest.status = status || 'completed';
      if (ENABLED) {
        writeManifest(dir, manifest);
        pruneRuns();
      }
    }
  };

  if (ENABLED) {
    ensureDir(dir);
    writeManifest(dir, manifest);
  }
  return recorder;
}

/**
 * Wrap a streaming writer with a run recorder. Installs req/res lifecycle
 * hooks that finalize the run. Returns the (record-then-forward) writer.
 *
 * @param {object} req  Express request (provides path + query metadata)
 * @param {object} res  Express response (lifecycle: finish=completed, close-without-finish=aborted)
 * @param {function} baseWriter  the original NDJSON/summarize writer
 * @param {number} [expected]  expected result count, if known up front
 * @param {object} [meta]  R4-b additive run metadata
 *   { selection?: {sites, servers, commands, commandsAreExplicit},
 *     commandNames?: string[], commandName?: string }
 * The returned writer additionally exposes `.addSkipped(entry)` (delegating to
 * the recorder) and `.recorder` for direct access.
 */
function trackRun(req, res, baseWriter, expected, meta) {
  const rec = startRun({
    endpoint: req && req.path ? req.path : '',
    query: req && req.query ? req.query : {},
    meta
  });
  rec.setExpected(expected);

  if (res && typeof res.on === 'function') {
    res.on('finish', () => rec.finish({ status: 'completed' }));
    res.on('close', () => {
      // 'close' also fires after a normal finish; only mark aborted if the
      // response was not properly finished.
      if (!res.writableFinished) rec.finish({ status: 'aborted' });
    });
  }

  const recordedWriter = function (result) {
    rec.record(result);
    baseWriter(result);
  };
  recordedWriter.addSkipped = (entry) => rec.addSkipped(entry);
  recordedWriter.recorder = rec;
  return recordedWriter;
}

/** List run manifests, newest first. Skips malformed entries. */
function listRuns(limit) {
  const max = Math.max(1, parseInt(limit, 10) || 50);
  let dirs = [];
  try { dirs = fs.readdirSync(RESULTS_DIR); } catch (e) { return []; }
  const runs = [];
  dirs.forEach(name => {
    if (!RUN_ID_RE.test(name)) return;
    try {
      const m = JSON.parse(fs.readFileSync(manifestPath(path.join(RESULTS_DIR, name)), 'utf8'));
      runs.push(m);
    } catch (e) { /* missing/corrupt manifest — skip */ }
  });
  runs.sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
  return runs.slice(0, max);
}

/** Load one run: manifest + parsed NDJSON envelopes. null when not found / bad id. */
function loadRun(id) {
  if (typeof id !== 'string' || !RUN_ID_RE.test(id)) return null;
  const dir = path.join(RESULTS_DIR, id);
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath(dir), 'utf8'));
  } catch (e) { return null; }
  let results = [];
  try {
    const raw = fs.readFileSync(path.join(dir, 'results.ndjson'), 'utf8');
    results = raw.split('\n').filter(l => l.trim()).map(l => {
      try { return JSON.parse(l); } catch (e) { return null; }
    }).filter(Boolean);
  } catch (e) { /* run with no recorded results (e.g. aborted early) */ }
  return { manifest, results };
}

/** Delete folders beyond RESULTS_MAX_RUNS (newest kept) and older than retention window. */
function pruneRuns() {
  let dirs = [];
  try { dirs = fs.readdirSync(RESULTS_DIR); } catch (e) { return; }
  const runs = [];
  dirs.forEach(name => {
    if (!RUN_ID_RE.test(name)) return;
    try {
      const m = JSON.parse(fs.readFileSync(manifestPath(path.join(RESULTS_DIR, name)), 'utf8'));
      runs.push({ name, startedAt: String(m.startedAt || '') });
    } catch (e) { runs.push({ name, startedAt: '' }); }
  });
  runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const cutoff = Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000;
  runs.forEach((r, idx) => {
    const tooOld = r.startedAt && Date.parse(r.startedAt) < cutoff;
    const tooMany = idx >= MAX_RUNS;
    if (tooOld || tooMany) {
      try { fs.rmSync(path.join(RESULTS_DIR, r.name), { recursive: true, force: true }); }
      catch (e) { console.warn(`results: prune failed for ${r.name}: ${e.message}`); }
    }
  });
}

module.exports = {
  RESULTS_DIR,
  RUN_ID_RE,
  SKIPPED_PAIRS_CAP,
  startRun,
  trackRun,
  listRuns,
  loadRun,
  pruneRuns,
  _set: (opts = {}) => {
    if ('MAX_RUNS' in opts) Object.defineProperty(module.exports, '_MAX', { value: opts.MAX_RUNS });
  }
};