/**
 * MIRROR: lib/selection.js (CJS, backend) is mirrored 1:1 to
 * frontend/src/lib/selection.js (ESM) in Wave 2. The cross-realm parity test
 * (__tests/selection-parity.test.js) lands in the Wave-4 integration gate —
 * keep both copies byte-identical except the banner and the module footer
 * (module.exports vs export). DO NOT diverge the rule logic between the two.
 *
 * lib/selection.js — Run-selection planning rules for `GET/POST /run` (R4-b).
 *
 * Frozen contract R4-b (docs/MODIFICATIONS_PLAN-ROUND-4.md §0) as amended by
 * R4-b-2 (docs/MODIFICATIONS_PLAN-ROUND-5.md §0) — containment REPLACES the
 * old sites↔servers mutual exclusion (`mutually_exclusive` is REMOVED):
 *   - facets: commands= (CSV), sites= (site ids; numeric index = legacy alias
 *     resolved server-side), servers= (name, or `siteId/name` when ambiguous)
 *   - empty facet = all; with BOTH sites and servers set, the servers facet
 *     selects EXACTLY those servers and sites act as a containment guard:
 *     every server spec must resolve within a selected site (containment key
 *     = the (siteId, name) pair of the resolved server), else planSelection
 *     fails `sites_not_covering`
 *   - fail CLOSED with a `selection.<code>` 400. Frozen stage priority:
 *     too_large → command_conflict → invalid_server_spec →
 *     unknown_command/no_commands_configured → unknown_site →
 *     ambiguous_server/unknown_server → sites_not_covering
 *     (site_has_no_servers is checked with the other sites-stage codes)
 *   - a command not allowed on a server is NOT an error: the pair is SKIPPED
 *     (skip envelope, manifest.skipped counter) and the run streams 200.
 *
 * Pure module: no fs, no express, no ssh2. The hierarchy access check stays
 * owned by lib/scripts.js — injected here as `ctx.isAllowed`.
 */

'use strict';

const SELECTION_LIMITS = Object.freeze({
  maxServers: 500,
  maxSites: 100,
  maxCommands: 50,
  maxParamBytes: 4096,
  maxSkippedPairsRecorded: 50
});

/**
 * Parse a CSV string or an array into a clean string list.
 * Trims entries, drops empties, dedupes (order-preserving), strings only
 * (numbers tolerated via String() — JSON bodies may send them; anything else
 * fails the parse).
 * @param {string|Array<string>|*} raw
 * @returns {{ok:true, value: string[]}} | {{ok:false}}
 */
function parseList(raw) {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: [] };
  let items;
  if (typeof raw === 'string') items = raw.split(',');
  else if (Array.isArray(raw)) items = raw;
  else return { ok: false };
  const out = [];
  const seen = new Set();
  for (const item of items) {
    let v;
    if (typeof item === 'string') v = item.trim();
    else if (typeof item === 'number' && Number.isFinite(item)) v = String(item);
    else return { ok: false };
    if (v === '') continue;
    if (!seen.has(v)) { seen.add(v); out.push(v); }
  }
  return { ok: true, value: out };
}

/** The empty selection: every facet = all. @returns {{commands: string[], sites: string[], servers: string[]}} */
function emptySelection() {
  return { commands: [], sites: [], servers: [] };
}

/**
 * Pure picker reducer (UI mirror): toggle one value in one facet.
 * R4-b-2: facets are INDEPENDENT — toggling one facet never touches the
 * others (sites and servers coexist; containment is enforced at plan time).
 * Never returns the input object.
 */
function togglePicker(sel, facet, value) {
  const next = {
    commands: Array.isArray(sel.commands) ? sel.commands.slice() : [],
    sites: Array.isArray(sel.sites) ? sel.sites.slice() : [],
    servers: Array.isArray(sel.servers) ? sel.servers.slice() : []
  };
  const arr = next[facet];
  if (!Array.isArray(arr)) return next;
  const i = arr.indexOf(value);
  if (i >= 0) arr.splice(i, 1);
  else arr.push(value);
  return next;
}

/** Build the `/run` query string for a selection (empty facets omitted). */
function selectionQuery(sel) {
  const params = new URLSearchParams();
  if (sel.commands && sel.commands.length) params.set('commands', sel.commands.join(','));
  if (sel.sites && sel.sites.length) params.set('sites', sel.sites.join(','));
  if (sel.servers && sel.servers.length) params.set('servers', sel.servers.join(','));
  if (params.size === 0) return ''; // all facets empty → the caller adds format=json
  params.set('format', 'json');
  return `?${params.toString()}`;
}

/** Human-readable one-line label for the selection strip. */
function selectionLabel(sel) {
  const parts = [];
  if (sel.commands && sel.commands.length) parts.push(`commands: ${sel.commands.join(', ')}`);
  if (sel.sites && sel.sites.length) parts.push(`sites: ${sel.sites.join(', ')}`);
  if (sel.servers && sel.servers.length) parts.push(`servers: ${sel.servers.join(', ')}`);
  return parts.length ? parts.join(' · ') : 'all';
}

/** Is a single server spec well-formed? Bare name, or exactly one '/' with
 *  non-empty siteId and name on both sides (the qualifying form). */
function isValidServerSpec(spec) {
  if (spec.includes(',')) return false;
  if (spec.includes('/')) {
    const parts = spec.split('/');
    if (parts.length !== 2 || parts[0] === '' || parts[1] === '') return false;
  }
  return true;
}

/**
 * Syntax validation (no fleet knowledge). Codes (frozen R4-b-2 stage
 * priority, syntax stage first): too_large | command_conflict |
 * invalid_server_spec. (R4-b-2 REMOVED `mutually_exclusive` — sites and
 * servers may both be given; containment is checked in planSelection.)
 * `sel.commandName` (deprecated alias) is folded in: when the `commands` facet
 * is empty it becomes the command list; when both disagree → command_conflict.
 * @param {object} sel {commands?: string[], sites?: string[], servers?: string[], commandName?: string}
 * @param {object} [limits] - SELECTION_LIMITS by default
 * @returns {{ok: true}} | {{ok: false, code: string, message: string, details?: object}}
 */
function validateSelectionSyntax(sel, limits = SELECTION_LIMITS) {
  sel = sel || {};
  const commands = Array.isArray(sel.commands) ? sel.commands.slice() : [];
  const sites = Array.isArray(sel.sites) ? sel.sites.slice() : [];
  const servers = Array.isArray(sel.servers) ? sel.servers.slice() : [];

  // Deprecated single-command alias (server resolves numeric site aliases;
  // here we only care about the commands/commandName disagreement). The
  // alias is folded before the size check so the folded list is counted;
  // the conflict itself is reported AFTER too_large (frozen stage priority).
  let aliasConflict = false;
  if (typeof sel.commandName === 'string' && sel.commandName !== '' && sel.commandName !== 'all') {
    if (commands.length) aliasConflict = !commands.includes(sel.commandName);
    else commands.push(sel.commandName);
  }

  if (commands.length > limits.maxCommands || sites.length > limits.maxSites || servers.length > limits.maxServers) {
    return {
      ok: false,
      code: 'too_large',
      message: `Selection exceeds limits (max ${limits.maxCommands} commands, ${limits.maxSites} sites, ${limits.maxServers} servers)`,
      details: {
        limits: { maxCommands: limits.maxCommands, maxSites: limits.maxSites, maxServers: limits.maxServers },
        requested: { commands: commands.length, sites: sites.length, servers: servers.length }
      }
    };
  }

  if (aliasConflict) {
    return {
      ok: false,
      code: 'command_conflict',
      message: `commands=${commands.join(',')} disagrees with commandName=${sel.commandName}`,
      details: { commands: commands.slice(), commandName: sel.commandName }
    };
  }

  for (const spec of servers) {
    if (!isValidServerSpec(spec)) {
      return {
        ok: false,
        code: 'invalid_server_spec',
        message: `Invalid server spec '${spec}' (use 'name' or 'siteId/name')`,
        details: { servers: servers.slice() }
      };
    }
  }

  return { ok: true };
}

/**
 * Plan a validated selection against a loaded fleet (fail-closed).
 *
 * @param {object} sel  {commands?, sites?, servers?, commandName?}
 * @param {object} ctx {
 *   knownSites: [{id, name}],
 *   knownCommands: [string],
 *   servers: [{name, siteId, siteName, platform, ...}],   // fleet order
 *   isAllowed: (serverCtx, commandName) => boolean        // from lib/scripts.js
 * }
 * @returns success:
 *   { ok:true, servers, commands, commandsAreExplicit,
 *     pairs: [{server, command, allowed}],        // server-major, plan order
 *     skipped: [{server, siteId, command, reason:'not_allowed'}],
 *     allowedPairs: [{server, command}],
 *     expected }                                   // = pairs.length
 * failure:
 *   { ok:false, code, message, details?, servers:[], commands:[], commandsAreExplicit,
 *     pairs:[], skipped:[], allowedPairs:[], expected:0 }
 * Failure codes — frozen R4-b-2 stage priority:
 *   too_large → command_conflict → invalid_server_spec →
 *   unknown_command | no_commands_configured → unknown_site →
 *   ambiguous_server | unknown_server → sites_not_covering
 *   (site_has_no_servers is checked with the other sites-stage codes)
 */

/**
 * Resolve server specs against the fleet. Shared by planSelection's
 * servers-only and combined sites+servers branches — zero behavior change
 * for the servers-only path. Fails closed in spec order:
 *   unknown_site | unknown_server | ambiguous_server
 * On success: { ok:true, resolved, perSpec } — `resolved` is the deduped
 * servers in selection order; `perSpec[i]` is the server spec i resolved to.
 * @param {string[]} serverSpecs
 * @param {Array} fleet          fleet servers (fleet order)
 * @param {Map<string, object>} siteById  site id → site object
 * @param {Function} fail        planSelection's fail closure (failure return)
 */
function resolveServerSpecs(serverSpecs, fleet, siteById, fail) {
  const resolved = [];
  const perSpec = [];
  const seen = new Set();
  for (const spec of serverSpecs) {
    let match;
    if (spec.includes('/')) {
      const i = spec.indexOf('/');
      const siteId = spec.slice(0, i);
      const name = spec.slice(i + 1);
      const site = siteById.get(siteId);
      if (!site) return fail('unknown_site', `Unknown site '${siteId}' in server spec '${spec}'`, { sites: [siteId] });
      const matches = fleet.filter(x => String(x.siteId) === siteId && x.name === name);
      if (matches.length === 0) {
        return fail('unknown_server', `No server named '${name}' in site '${siteId}'`, { servers: [spec] });
      }
      if (matches.length > 1) {
        return fail('ambiguous_server', `Server name '${name}' is ambiguous within site '${siteId}'`, { servers: [spec], count: matches.length });
      }
      match = matches[0];
    } else {
      const matches = fleet.filter(x => x.name === spec);
      if (matches.length === 0) {
        return fail('unknown_server', `Unknown server '${spec}'`, { servers: [spec] });
      }
      if (matches.length > 1) {
        return fail(
          'ambiguous_server',
          `Server name '${spec}' exists on multiple sites — qualify as siteId/name`,
          { servers: [spec], sites: matches.map(m => m.siteId) }
        );
      }
      match = matches[0];
    }
    perSpec.push(match);
    if (!seen.has(match)) { seen.add(match); resolved.push(match); }
  }
  return { ok: true, resolved, perSpec };
}

function planSelection(sel, ctx) {
  sel = sel || {};
  const fail = (code, message, details) => ({
    ok: false,
    code,
    message,
    details: details === undefined ? undefined : details,
    servers: [],
    commands: [],
    commandsAreExplicit: !!(Array.isArray(sel.commands) && sel.commands.length),
    pairs: [],
    skipped: [],
    allowedPairs: [],
    expected: 0
  });

  const syntax = validateSelectionSyntax(sel);
  if (!syntax.ok) {
    return fail(syntax.code, syntax.message, syntax.details);
  }

  const sites = Array.isArray(sel.sites) ? sel.sites : [];
  const serverSpecs = Array.isArray(sel.servers) ? sel.servers : [];

  // ── commands ──────────────────────────────────────────────────────────
  const explicit = Array.isArray(sel.commands) ? sel.commands.slice() : [];
  let commands;
  let commandsAreExplicit;
  if (explicit.length) {
    commands = explicit;
    commandsAreExplicit = true;
  } else if (typeof sel.commandName === 'string' && sel.commandName !== '' && sel.commandName !== 'all') {
    commands = [sel.commandName];
    commandsAreExplicit = true;
  } else {
    commands = Array.isArray(ctx.knownCommands) ? ctx.knownCommands.slice() : [];
    commandsAreExplicit = false;
  }

  if (commands.length === 0) {
    return fail('no_commands_configured', 'commands.json has no commands configured — nothing can be run');
  }
  const unknownCommands = commands.filter(c => !ctx.knownCommands.includes(c));
  if (unknownCommands.length) {
    return fail(
      'unknown_command',
      `Unknown command(s): ${unknownCommands.join(', ')} (known: ${ctx.knownCommands.join(', ') || '(none)'})`,
      { commands: unknownCommands }
    );
  }

  // ── sites / servers ────────────────────────────────────────────────────
  const knownSites = Array.isArray(ctx.knownSites) ? ctx.knownSites : [];
  const fleet = Array.isArray(ctx.servers) ? ctx.servers : [];
  const siteById = new Map();
  knownSites.forEach(s => siteById.set(String(s.id), s));

  // Sites stage: unknown_site / site_has_no_servers — checked before any
  // server-spec resolution (frozen stage priority).
  const chosen = sites.map(id => siteById.get(String(id)));
  if (sites.length > 0) {
    const unknownSites = sites.filter(id => !siteById.has(String(id)));
    if (unknownSites.length) {
      return fail('unknown_site', `Unknown site(s): ${unknownSites.join(', ')}`, { sites: unknownSites });
    }
    const emptySites = chosen.filter(s => !fleet.some(x => String(x.siteId) === String(s.id)));
    if (emptySites.length) {
      return fail(
        'site_has_no_servers',
        `Site(s) with no servers: ${emptySites.map(s => s.id).join(', ')}`,
        { sites: emptySites.map(s => s.id) }
      );
    }
  }
  const chosenIds = sites.length > 0 ? new Set(chosen.map(s => String(s.id))) : null;

  let selected;
  if (serverSpecs.length > 0) {
    // Server-spec stage: ambiguous_server / unknown_server keep priority
    // over sites_not_covering (R4-b-2).
    const res = resolveServerSpecs(serverSpecs, fleet, siteById, fail);
    if (!res.ok) return res;
    if (chosenIds === null) {
      selected = res.resolved; // selection order
    } else {
      // Containment (R4-b-2): with BOTH sites and servers selected, every
      // server must resolve WITHIN a selected site — the containment key is
      // the (siteId, name) pair of the resolved server (a bare spec is
      // contained iff its unique fleet match sits on a selected site).
      const notCovered = [];
      const covered = [];
      serverSpecs.forEach((spec, i) => {
        const server = res.perSpec[i];
        if (chosenIds.has(String(server.siteId))) covered.push([server.siteId, server.name]);
        else notCovered.push(spec); // offending specs verbatim, selection order
      });
      if (notCovered.length) {
        return fail(
          'sites_not_covering',
          `Server(s) not on a selected site: ${notCovered.join(', ')} — servers must be a subset of the selected sites' servers`,
          { servers: notCovered.slice(), sites: sites.slice(), covered }
        );
      }
      selected = res.resolved; // exactly the selected servers, selection order
    }
  } else if (sites.length > 0) {
    selected = fleet.filter(x => chosenIds.has(String(x.siteId))); // fleet order
  } else {
    selected = fleet.slice(); // empty facet = all, fleet order
  }

  // ── pairs (server-major, plan order) ───────────────────────────────────
  const pairs = [];
  const skipped = [];
  const allowedPairs = [];
  for (const server of selected) {
    for (const command of commands) {
      const allowed = ctx.isAllowed ? ctx.isAllowed(server, command) : false;
      pairs.push({ server, command, allowed });
      if (allowed) {
        allowedPairs.push({ server, command });
      } else {
        skipped.push({ server: server.name, siteId: server.siteId, command, reason: 'not_allowed' });
      }
    }
  }

  return {
    ok: true,
    servers: selected,
    commands,
    commandsAreExplicit,
    pairs,
    skipped,
    allowedPairs,
    expected: pairs.length
  };
}

/**
 * Build the skip envelope for a (server, command) pair whose command is not
 * allowed on the server. Field-for-field identical to the unauthorized-pair
 * envelope connectAndExecute's callers emit, plus the additive
 * `_skipped: true` and `_skip_reason: 'not_allowed'` markers. No
 * hierarchy-level detail is leaked (same generic message as the legacy routes).
 *
 * @param {object} serverCtx  a servers.json server object (with siteName/…)
 * @param {string} command    command name (alias)
 * @param {object} [o] {command_list, commandName}
 */
function envelopeForSkip(serverCtx, command, o = {}) {
  return {
    _ssh_status: false,
    _ssh_error: 'Command not authorized on this server',
    server: {
      host: serverCtx.host,
      port: serverCtx.port || 22,
      user: serverCtx.user,
      name: serverCtx.name || serverCtx.siteName || '',
      platform: serverCtx.platform === 'linux' ? 'linux' : 'windows',
      site: serverCtx.siteName || ''
    },
    command_list: o.command_list || [command],
    json_response: null,
    commandName: o.commandName === undefined ? command : o.commandName,
    _skipped: true,
    _skip_reason: 'not_allowed'
  };
}

module.exports = {
  SELECTION_LIMITS,
  parseList,
  emptySelection,
  togglePicker,
  selectionQuery,
  selectionLabel,
  validateSelectionSyntax,
  planSelection,
  envelopeForSkip
};
