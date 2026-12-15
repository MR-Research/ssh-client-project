// RunPicker (Round-4 item 11, contract R4-b) — the run-selection panel.
//
// Pure props/callbacks: the `selection` state lives in RunConsole (the
// frontend mirror of lib/selection.js — togglePicker enforces the
// sites/servers mutual exclusivity, so the excluded combo is
// unrepresentable from the UI). This component renders the fixed panel
// (#rc-picker) anchored above the bottom bar — Base.astro `.rc-picker`
// reuses the `.bottombar-drawer` geometry (bottom: var(--app-bottombar-h),
// ≤45vh internal scrolling, z-index 1030, same sidebar offsets,
// near-full-height <768px) — and three facet <fieldset> sections:
//   Commands — search filter + checkboxes from discovery.availableCommands.
//     A command not allowed on part of the currently selected servers gets
//     a muted "⚠ not allowed on N of M selected servers" suffix — it is NOT
//     disabled (R4-b: the pair is skipped with a warning, the run streams 200).
//   Sites — one checkbox per site (name + muted #id + server count). The
//     section is disabled with an aria-live note while servers are selected.
//   Servers — grouped under site headers, searchable, muted platform
//     suffix; duplicate-name servers are emitted as `siteId/name` (the
//     qualifying form the backend requires for ambiguous names). The
//     section is disabled with a mirrored note while sites are selected.
// Sticky footer: expected server-command pair count + blocked-pair count
// (both from RunConsole's planSelection preview — the frontend mirror of the
// backend plan) and a primary "Done" button (Start lives only in the strip).
//
// Esc closes the panel and returns focus to the strip trigger that opened it
// (`triggerId`). The picker is mutually exclusive with the details drawer —
// RunConsole's single `panel` state guarantees that; this component accepts
// one panel.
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

  // Servers grouped under site headers (discovery site order); servers whose
  // siteId matches no known site fall under "Other" (defensive). The search
  // filter applies to name, site and platform.
  const serverGroups = useMemo(() => {
    const groups = new Map((discovery?.siteIdentifiers || []).map(s => [s.id, []]));
    (discovery?.availableServersDetailed || []).forEach(s => {
      if (srvQ && !(normQ(s?.name).includes(normQ(srvQ)) || normQ(s?.site).includes(normQ(srvQ)) || normQ(s?.platform).includes(normQ(srvQ)))) return;
      const key = groups.has(s?.siteId) ? s.siteId : '__other__';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(s);
    });
    for (const [k, list] of groups) if (!list.length) groups.delete(k);
    return [...groups.entries()];
  }, [discovery, srvQ]);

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
              <span key={`c:${c}`} className="chip active">{c}
                <button type="button" className="chip x" onClick={() => onToggle('commands', c)} aria-label={`Remove command ${c}`}>×</button>
              </span>
            ))}
            {selection.sites.map(id => (
              <span key={`s:${id}`} className="chip active">{siteName(id) || id}
                <button type="button" className="chip x" onClick={() => onToggle('sites', id)} aria-label={`Remove site ${id}`}>×</button>
              </span>
            ))}
            {selection.servers.map(v => (
              <span key={`v:${v}`} className="chip active">{v}
                <button type="button" className="chip x" onClick={() => onToggle('servers', v)} aria-label={`Remove server ${v}`}>×</button>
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

        {/* Sites — disabled (with aria-live note) while servers are selected. */}
        <fieldset className="mp-section mb-3" disabled={serversChosen}>
          {sectionHead('Sites', selection.sites.length, sites.length, 'sites', sites.map(s => s.id))}
          {serversChosen && (
            <div className="small text-warning mb-1" aria-live="polite">
              Servers are selected — clear them to choose sites
            </div>
          )}
          {sites.map(s => (
            <div key={s.id} className="form-check mp-row">
              <input className="form-check-input" type="checkbox" id={`mp-site-${s.id}`}
                checked={selection.sites.includes(s.id)} onChange={() => onToggle('sites', s.id)} />
              <label className="form-check-label" htmlFor={`mp-site-${s.id}`}>
                {s.name || s.id} <span className="text-secondary">#{s.id}</span>{' '}
                <span className="text-secondary">({(s.servers || []).length} servers)</span>
              </label>
            </div>
          ))}
        </fieldset>

        {/* Servers — grouped under site headers, searchable; disabled (with
            mirrored note) while sites are selected. */}
        <fieldset className="mp-section" disabled={sitesChosen}>
          {sectionHead('Servers', selection.servers.length, detailed.length, 'servers', detailed.map(serverValue))}
          {sitesChosen && (
            <div className="small text-warning mb-1" aria-live="polite">
              Sites are selected — clear them to choose servers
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
