// RunPicker (Round-4 item 11, contract R4-b → R4-b-2 containment) — the
// run-selection panel.
//
// Pure props/callbacks: the `selection` state lives in RunConsole (the
// frontend mirror of lib/selection.js — togglePicker is a pure per-facet
// toggle, no cross-clearing). R4-b-2: the Sites and Servers facets are
// CO-ENABLED — containment, not exclusion: the backend runs exactly the
// selected servers with the selected sites as guard + manifest.selection
// audit metadata, and a chosen server outside every selected site fails the
// plan as selection.sites_not_covering (frozen code/message/details in the
// mirror — the footer surfaces it; Start stays disabled while the plan
// fails). The coexistence invariant is enforced VISUALLY here:
//   • the Servers section lists only site groups for the selected sites ∪
//     the sites of the chosen server specs (qualified specs resolve by
//     prefix; bare names resolve via discovery when possible — an
//     ambiguous/multi-site name shows all matching sites defensively, and a
//     spec no discovery entry matches contributes no group); a
//     chosen-but-hidden server stays checked in the selection, removable via
//     the header chips;
//   • each Sites row carries a muted "(k selected)" annotation counting the
//     selected servers that live on it;
//   • the Servers "All" chip-link sets all VISIBLE (filtered) servers, not
//     the full list;
//   • while the plan fails sites_not_covering, the frozen uncovered hint —
//     "⚠ N selected server(s) are not on a selected site — remove or add
//     their site" (aria-live) — is shown in the Servers section.
// This component renders the fixed panel (#rc-picker) anchored above the
// bottom bar — Base.astro `.rc-picker` reuses the `.bottombar-drawer`
// geometry (bottom: var(--app-bottombar-h) — the MEASURED bar height since
// R5-2, ≤45vh internal scrolling, z-index 1030, same sidebar offsets,
// near-full-height <768px) — and three facet <fieldset> sections:
//   Commands — search filter + checkboxes from discovery.availableCommands.
//     A command not allowed on part of the currently selected servers gets
//     a muted "⚠ not allowed on N of M selected servers" suffix — it is NOT
//     disabled (R4-b: the pair is skipped with a warning, the run streams 200).
//   Sites — one checkbox per site (name + muted #id + server count), never
//     disabled; the muted "(k selected)" suffix counts selected servers on
//     the site while the servers facet is non-empty.
//   Servers — grouped under site headers, searchable, muted platform
//     suffix; duplicate-name servers are emitted as `siteId/name` (the
//     qualifying form the backend requires for ambiguous names); group list
//     filtered per R4-b-2 above.
// Sticky footer: expected server-command pair count + blocked-pair count
// (both from RunConsole's planSelection preview — the frontend mirror of the
// backend plan; plan errors — incl. sites_not_covering — surface verbatim)
// and a primary "Done" button (Start lives only in the strip).
//
// Esc closes the panel and returns focus to the strip trigger that opened it
// (`triggerId`). The picker is mutually exclusive with the details DRAWER —
// RunConsole's single `panel` state guarantees that (panel exclusivity
// only); this component accepts one panel.
import { useEffect, useMemo, useState } from 'react';

const normQ = s => String(s || '').toLowerCase();

export default function RunPicker({ discovery, selection, preview, triggerId, onToggle, onSetFacet, onClearAll, onClose }) {
  const [cmdQ, setCmdQ] = useState('');
  const [srvQ, setSrvQ] = useState('');

  // Esc closes; focus returns to the strip trigger that opened the panel.
  useEffect(() => {
    const h = e => {
      if (e.key !== 'Escape') return;
      const trigger = document.getElementById(triggerId);
      if (trigger) trigger.focus();
      onClose();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [triggerId, onClose]);

  const sites = discovery?.siteIdentifiers || [];
  const allCommands = discovery?.availableCommands || [];
  const detailed = discovery?.availableServersDetailed || [];
  const siteName = id => (sites.find(s => s.id === id) || {}).name || '';
  const siteKnown = id => sites.some(s => s.id === id);

  // R4-b-2 containment filter — which site groups the Servers section shows:
  // the selected sites ∪ the sites of the chosen server specs. Qualified
  // `siteId/name` specs resolve by prefix (known sites only); a bare name
  // resolves via discovery when possible — exactly one match contributes
  // that site, multiple matches (ambiguous) contribute ALL matching sites
  // defensively (the plan still fails selection.ambiguous_server first —
  // the footer surfaces it), and a spec no discovery entry matches
  // contributes nothing (plan fails unknown_server). An empty union (no
  // sites selected, no server specs resolvable to a site) → unfiltered,
  // all groups — including the "Other" bucket. A chosen server whose site
  // is not in the union stays checked (removable via the header chips) but
  // its row is hidden.
  const visibleServerSites = useMemo(() => {
    const u = new Set();
    (selection.sites || []).forEach(id => { if (siteKnown(id)) u.add(id); });
    (selection.servers || []).forEach(v => {
      if (typeof v !== 'string' || !v) return;
      if (v.includes('/')) {
        const sid = v.slice(0, v.indexOf('/'));
        if (siteKnown(sid)) u.add(sid);
        return;
      }
      detailed.filter(s => s?.name === v).forEach(s => { if (s?.siteId) u.add(s.siteId); });
    });
    return u;
  }, [selection.sites, selection.servers, sites, detailed]);

  // Per-site count of the SELECTED servers that resolve to that site — the
  // muted "(k selected)" annotation on Sites rows (same resolution rules as
  // the group filter above).
  const selectedPerSite = useMemo(() => {
    const m = new Map();
    const credit = sid => m.set(sid, (m.get(sid) || 0) + 1);
    (selection.servers || []).forEach(v => {
      if (typeof v !== 'string' || !v) return;
      if (v.includes('/')) {
        const sid = v.slice(0, v.indexOf('/'));
        if (siteKnown(sid)) credit(sid);
        return;
      }
      detailed.filter(s => s?.name === v).forEach(s => { if (s?.siteId) credit(s.siteId); });
    });
    return m;
  }, [selection.servers, sites, detailed]);

  // Frozen R4-b-2 uncovered-selection hint data: shown while the plan
  // preview fails with code 'sites_not_covering'; N = the uncovered specs
  // the mirror lists in details.servers (covered pairs ride details.covered).
  const uncoveredServers = (!preview?.ok && preview?.code === 'sites_not_covering')
    ? (preview?.details?.servers || []).length
    : 0;

  // Allowed-command sets straight from discovery — mirrors how RunConsole
  // derives them (serverCommands keyed by server name, with the detailed
  // entry's own allowedCommands as fallback).
  const serverCmds = discovery?.serverCommands || {};
  const allowedFor = s => serverCmds[s?.name] || s?.allowedCommands || [];

  // A server SUBSET is selected when either the sites or the servers facet
  // is non-empty; preview.servers is exactly the resolved selected servers.
  const serversChosen = selection.servers.length > 0;
  const sitesChosen = selection.sites.length > 0;
  const selectedServers = (serversChosen || sitesChosen) && preview?.ok ? (preview.servers || []) : null;
  const blockedCountFor = cmd =>
    selectedServers ? selectedServers.filter(s => !allowedFor(s).includes(cmd)).length : 0;

  const commands = allCommands.filter(c => !cmdQ || normQ(c).includes(normQ(cmdQ)));

  // Duplicate server names → the qualifying `siteId/name` form (the backend
  // fails ambiguous bare names with selection.ambiguous_server).
  const nameCounts = useMemo(() => {
    const m = {};
    detailed.forEach(s => { if (s?.name) m[s.name] = (m[s.name] || 0) + 1; });
    return m;
  }, [detailed]);
  const serverValue = s =>
    s?.name && (nameCounts[s.name] || 0) > 1 ? `${s.siteId}/${s.name}` : s?.name || '';

  // Servers grouped under site headers. R4-b-2: when the containment filter
  // is active (visibleServerSites non-empty) only those site groups are
  // listed — servers of other sites (incl. the "Other" bucket) are hidden,
  // checked-but-hidden picks included (they stay in the selection and the
  // header chips). With no active filter the legacy grouping stands: known
  // sites in discovery order, unknown-site servers under "Other".
  // The search filter applies to name, site and platform.
  const serverGroups = useMemo(() => {
    const known = (discovery?.siteIdentifiers || []).map(s => s.id);
    const groupIds = visibleServerSites.size ? known.filter(id => visibleServerSites.has(id)) : known;
    const groups = new Map(groupIds.map(id => [id, []]));
    (discovery?.availableServersDetailed || []).forEach(s => {
      if (srvQ && !(normQ(s?.name).includes(normQ(srvQ)) || normQ(s?.site).includes(normQ(srvQ)) || normQ(s?.platform).includes(normQ(srvQ)))) return;
      const key = groups.has(s?.siteId) ? s.siteId : '__other__';
      if (!groups.has(key)) return; // site outside the containment filter → hidden
      groups.get(key).push(s);
    });
    for (const [k, list] of groups) if (!list.length) groups.delete(k);
    return [...groups.entries()];
  }, [discovery, srvQ, visibleServerSites]);

  // R4-b-2: the Servers "All" chip-link sets all VISIBLE (filtered) servers
  // — not the full list (a hidden pick's site is not selected/derivable, so
  // "all" means everything the section can show).
  const visibleServerValues = useMemo(() => {
    const out = [];
    for (const [, list] of serverGroups) {
      list.forEach(s => { const v = serverValue(s); if (v && !out.includes(v)) out.push(v); });
    }
    return out;
  }, [serverGroups]);

  const anythingSelected = !!(selection.commands.length || selection.sites.length || selection.servers.length);

  const sectionHead = (title, selectedCount, total, facet, allValues) => (
    <legend className="mp-legend">
      <span className="fw-bold small">{title}</span>
      <span className="small text-secondary" aria-live="polite">
        {selectedCount ? `${selectedCount} of ${total} selected` : 'all'}
      </span>
      <span className="ms-auto d-inline-flex gap-2">
        {/* All selects the whole facet; when it is already fully selected the
            same control acts as None (toggle). */}
        <button type="button" className="chip-link" onClick={() => onSetFacet(facet, selectedCount === total && total > 0 ? [] : allValues)}>
          All
        </button>
        <button type="button" className="chip-link" onClick={() => onSetFacet(facet, [])}>None</button>
      </span>
    </legend>
  );

  return (
    <div className="rc-picker" id="rc-picker" role="dialog" aria-label="Run selection">
      {/* Sticky header: title, a removable .chip.active per selected value,
          Clear all, and the ✕ close. */}
      <div className="rc-picker-header">
        <div className="d-flex align-items-center gap-2 flex-wrap">
          <span className="dash-card-title small">Run selection</span>
          <div className="d-inline-flex align-items-center gap-1 flex-wrap">
            {selection.commands.map(c => (
              <span key={`c:${c}`} className="chip chip-removable active">{c}
                <button type="button" className="x" onClick={() => onToggle('commands', c)} aria-label={`Remove command ${c}`}>×</button>
              </span>
            ))}
            {selection.sites.map(id => (
              <span key={`s:${id}`} className="chip chip-removable active">{siteName(id) || id}
                <button type="button" className="x" onClick={() => onToggle('sites', id)} aria-label={`Remove site ${id}`}>×</button>
              </span>
            ))}
            {selection.servers.map(v => (
              <span key={`v:${v}`} className="chip chip-removable active">{v}
                <button type="button" className="x" onClick={() => onToggle('servers', v)} aria-label={`Remove server ${v}`}>×</button>
              </span>
            ))}
          </div>
          <button type="button" className="chip-link ms-auto" disabled={!anythingSelected} onClick={onClearAll}>
            Clear all
          </button>
          <button type="button" className="btn-close btn-close-sm" onClick={onClose} aria-label="Close run selection" />
        </div>
      </div>

      <div className="rc-picker-body">
        {/* Commands — never disabled (blocked pairs skip, they don't error);
            the muted suffix quantifies the skips while a server subset is on. */}
        <fieldset className="mp-section mb-3">
          {sectionHead('Commands', selection.commands.length, allCommands.length, 'commands', allCommands.slice())}
          <input type="search" className="form-control form-control-sm mb-1"
            placeholder="filter commands…" value={cmdQ} onChange={e => setCmdQ(e.target.value)}
            aria-label="Filter commands" />
          {commands.length === 0 && <div className="small text-secondary mp-row">no commands match</div>}
          {commands.map(c => {
            const blocked = blockedCountFor(c);
            return (
              <div key={c} className="form-check mp-row">
                <input className="form-check-input" type="checkbox" id={`mp-cmd-${c}`}
                  checked={selection.commands.includes(c)} onChange={() => onToggle('commands', c)} />
                <label className="form-check-label" htmlFor={`mp-cmd-${c}`}>
                  {c}
                  {blocked > 0 && selectedServers && (
                    <span className="text-secondary"> ⚠ not allowed on {blocked} of {selectedServers.length} selected servers</span>
                  )}
                </label>
              </div>
            );
          })}
        </fieldset>

        {/* Sites — R4-b-2: CO-ENABLED with Servers (containment, not
            exclusion — no disabled state, no cross-clearing note). While the
            servers facet is non-empty each row carries a muted
            "(k selected)" annotation counting the selected servers that
            resolve to that site. */}
        <fieldset className="mp-section mb-3">
          {sectionHead('Sites', selection.sites.length, sites.length, 'sites', sites.map(s => s.id))}
          {sites.map(s => {
            const k = selectedPerSite.get(s.id) || 0;
            return (
              <div key={s.id} className="form-check mp-row">
                <input className="form-check-input" type="checkbox" id={`mp-site-${s.id}`}
                  checked={selection.sites.includes(s.id)} onChange={() => onToggle('sites', s.id)} />
                <label className="form-check-label" htmlFor={`mp-site-${s.id}`}>
                  {s.name || s.id} <span className="text-secondary">#{s.id}</span>{' '}
                  <span className="text-secondary">({(s.servers || []).length} servers)</span>
                  {k > 0 && <span className="text-secondary"> ({k} selected)</span>}
                </label>
              </div>
            );
          })}
        </fieldset>

        {/* Servers — R4-b-2: CO-ENABLED with Sites (containment, not
            exclusion — no disabled state). The group list is filtered to the
            selected sites ∪ the chosen specs' sites (visibleServerSites);
            a chosen-but-hidden server stays checked, removable via the
            header chips. The frozen uncovered hint is shown while the plan
            fails selection.sites_not_covering (the footer shows the full
            frozen plan error). */}
        <fieldset className="mp-section">
          {sectionHead('Servers', selection.servers.length, detailed.length, 'servers', visibleServerValues)}
          {uncoveredServers > 0 && (
            <div className="small text-warning mb-1" aria-live="polite">
              ⚠ {uncoveredServers} selected server(s) are not on a selected site — remove or add their site
            </div>
          )}
          <input type="search" className="form-control form-control-sm mb-1"
            placeholder="filter servers…" value={srvQ} onChange={e => setSrvQ(e.target.value)}
            aria-label="Filter servers" />
          {serverGroups.length === 0 && <div className="small text-secondary mp-row">no servers match</div>}
          {serverGroups.map(([siteId, list]) => (
            <div key={siteId === '__other__' ? 'other' : siteId}>
              <div className="mp-group small text-secondary px-2 mb-0">{siteId === '__other__' ? 'Other' : (siteName(siteId) || siteId)}</div>
              {list.map(s => {
                const v = serverValue(s);
                const dup = (nameCounts[s.name] || 0) > 1;
                return (
                  <div key={v} className="form-check mp-row">
                    <input className="form-check-input" type="checkbox" id={`mp-srv-${v}`}
                      checked={selection.servers.includes(v)} onChange={() => onToggle('servers', v)} />
                    <label className="form-check-label" htmlFor={`mp-srv-${v}`}>
                      {s.name}
                      {dup && <span className="text-secondary"> (#{s.siteId})</span>}
                      <span className="text-secondary"> · {s.platform || 'unknown'}</span>
                    </label>
                  </div>
                );
              })}
            </div>
          ))}
        </fieldset>
      </div>

      {/* Sticky footer: plan preview (frontend mirror of the backend plan) +
          Done. Start lives only in the strip. */}
      <div className="rc-picker-footer">
        <div className="d-flex align-items-center gap-2 flex-wrap small">
          {preview?.ok ? (
            <>
              <span aria-live="polite">Expected: {preview.expected} server-command pair(s)</span>
              {(preview.skipped || []).length > 0 && (
                <span className="text-warning">{preview.skipped.length} blocked by allowed_commands</span>
              )}
            </>
          ) : (
            <span className="text-warning" role="alert">
              {preview ? `${preview.code} — ${preview.message}` : 'waiting for discovery data…'}
            </span>
          )}
          <button type="button" className="btn btn-primary btn-sm ms-auto" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}
