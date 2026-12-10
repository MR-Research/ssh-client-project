// src/lib/use-hash-route.js — hash routing for /runs#run/<id> (static output).
// The initial state never reads window (SSR-safe); state syncs in an effect.
import { useEffect, useState } from 'react';

const HASH_RE = /^#run\/([\w.-]+)/;

const parseRunId = () => {
  try {
    const m = window.location.hash.match(HASH_RE);
    return m ? m[1] : null;
  } catch (e) {
    return null;
  }
};

export function useRunHash() {
  const [runId, setRunId] = useState(null);
  useEffect(() => {
    const update = () => setRunId(parseRunId());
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

  return { runId, openRun, closeRun };
}
