// src/lib/use-hash-route.js — hash routing for the static /runs output.
// Two routes (R4-c extends the single #run/<id> route):
//   #run/<id>   → stored-run detail: RunList hides, RunDetail loads
//                 GET /api/results/:id (mode 'run').
//   #<token>    → PUBLIC share view: the 32-hex token rides in the URL hash
//   #/<token>      (backend sharePath is '/runs#<token>'; both hash shapes —
//                 with and without the slash — are accepted) and never reach
//                 the server or access logs (mode 'share'). RunDetail renders
//                 the token's run from GET /api/public/results/:token.
// The initial state never reads window (SSR-safe); state syncs in an effect.
import { useEffect, useState } from 'react';

const RUN_RE = /^#run\/([\w.-]+)/;
// R4-c share tokens: 16 random bytes as 32 lowercase hex chars (lib/share.js).
const SHARE_RE = /^#\/?([a-f0-9]{32})$/;

const parseHash = () => {
  try {
    const h = window.location.hash;
    const run = h.match(RUN_RE);
    if (run) return { runId: run[1], shareToken: null };
    const share = h.match(SHARE_RE);
    if (share) return { runId: null, shareToken: share[1] };
    return { runId: null, shareToken: null };
  } catch (e) {
    return { runId: null, shareToken: null };
  }
};

/**
 * R4-c — browser-only share-hash probe (exported for the islands' FIRST
 * mount effect): the hook's state is SSR-safe (null until the effect runs),
 * but an island's mount effect fires BEFORE that state syncs — a cookie-gated
 * fetch started in that window would 401 (and log a console error) on a
 * public share page. Components gate their guarded fetchers on
 * `shareToken || parseShareToken()` so a share URL never triggers an
 * authenticated request. Never called during prerender (effects only).
 */
export function parseShareToken() {
  try {
    const m = window.location.hash.match(SHARE_RE);
    return m ? m[1] : null;
  } catch (e) {
    return null;
  }
}

export function useRunHash() {
  const [route, setRoute] = useState({ runId: null, shareToken: null });
  useEffect(() => {
    const update = () => setRoute(parseHash());
    update();
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);

  const openRun = (id) => {
    window.location.hash = `#run/${id}`;
  };

  const closeRun = () => {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    // NOTE: plain Event, not HashChangeEvent — the HashChangeEvent constructor
    // is not universally available (Firefox), and addEventListener listeners
    // do not care about the event klass.
    window.dispatchEvent(new Event('hashchange'));
  };

  // Shape consumed by the islands: `runId` (stored-run route) or
  // `shareToken` (public share route) — never both at once.
  return { runId: route.runId, shareToken: route.shareToken, openRun, closeRun };
}
