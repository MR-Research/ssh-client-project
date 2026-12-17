'use strict';

/**
 * Pure unit tests for lib/selection.js (Round-4 contract R4-b, as amended by
 * Round-5 R4-b-2: sites∩servers containment replaces mutual exclusion).
 * No HTTP, no fs, no SSH — the fleet is an in-memory ctx and the hierarchy
 * check is a plain function.
 *
 * Fixture fleet: 3 sites / 6 servers
 *   S1 (Site One):   A (windows), B (linux)
 *   S2 (Site Two):   C (windows), D (linux)
 *   S3 (Site Three): E (windows), A (linux)   ← name 'A' duplicated across sites
 * Commands: stats, disk, expiry
 * Partial access: stats → everywhere; disk → S1 only; expiry → nowhere.
 */

const {
  SELECTION_LIMITS,
  parseList,
  emptySelection,
  togglePicker,
  selectionQuery,
  selectionLabel,
  validateSelectionSyntax,
  planSelection,
  envelopeForSkip
} = require('../lib/selection');

const mk = (name, siteId, siteName, platform) => ({
  name, siteId, siteName, platform, host: '127.0.0.1', port: 22, user: 'u'
});

const knownSites = [
  { id: 'S1', name: 'Site One' },
  { id: 'S2', name: 'Site Two' },
  { id: 'S3', name: 'Site Three' }
];

const FLEET = [
  mk('A', 'S1', 'Site One', 'windows'),
  mk('B', 'S1', 'Site One', 'linux'),
  mk('C', 'S2', 'Site Two', 'windows'),
  mk('D', 'S2', 'Site Two', 'linux'),
  mk('E', 'S3', 'Site Three', 'windows'),
  mk('A', 'S3', 'Site Three', 'linux') // duplicate of S1's 'A' across sites
];

const knownCommands = ['stats', 'disk', 'expiry'];

const isAllowed = (sc, cmd) =>
  cmd === 'stats' ? true : cmd === 'disk' ? sc.siteId === 'S1' : false;

const CTX = { knownSites, knownCommands, servers: FLEET, isAllowed };

describe('SELECTION_LIMITS (frozen R4-b)', () => {
  test('matches the frozen values', () => {
    expect(SELECTION_LIMITS).toEqual({
      maxServers: 500,
      maxSites: 100,
      maxCommands: 50,
      maxParamBytes: 4096,
      maxSkippedPairsRecorded: 50
    });
  });
});

describe('parseList', () => {
  test('CSV: trims, drops empties, dedupes order-preserving', () => {
    expect(parseList(' a, b ,, a ,c ')).toEqual({ ok: true, value: ['a', 'b', 'c'] });
  });

  test('empty/absent raw → empty list', () => {
    expect(parseList('')).toEqual({ ok: true, value: [] });
    expect(parseList(undefined)).toEqual({ ok: true, value: [] });
    expect(parseList(null)).toEqual({ ok: true, value: [] });
  });

  test('array form: trims + dedupes, tolerates numbers, strings only otherwise', () => {
    expect(parseList(['x', ' x', 'y'])).toEqual({ ok: true, value: ['x', 'y'] });
    expect(parseList([1, 2.5, 1])).toEqual({ ok: true, value: ['1', '2.5'] });
    expect(parseList([{ nope: 1 }])).toEqual({ ok: false });
    expect(parseList(42)).toEqual({ ok: false });
  });
});

describe('emptySelection / togglePicker', () => {
  test('emptySelection is the all-facets-empty selection', () => {
    expect(emptySelection()).toEqual({ commands: [], sites: [], servers: [] });
  });

  test('toggling one facet leaves the others untouched (R4-b-2: facets are independent)', () => {
    let sel = emptySelection();
    sel = togglePicker(sel, 'sites', 'S1');
    expect(sel.sites).toEqual(['S1']);
    expect(sel.servers).toEqual([]);

    // Picking a server no longer clears the selected sites (containment is a plan-time check)
    sel = togglePicker(sel, 'servers', 'A');
    expect(sel.servers).toEqual(['A']);
    expect(sel.sites).toEqual(['S1']); // preserved — no cross-clear

    sel = togglePicker(sel, 'sites', 'S2');
    expect(sel.sites).toEqual(['S1', 'S2']); // preserved — no cross-clear
    expect(sel.servers).toEqual(['A']);

    // toggling the same value off removes it (other facets stay untouched)
    sel = togglePicker(sel, 'sites', 'S1');
    expect(sel.sites).toEqual(['S2']);
    expect(sel.servers).toEqual(['A']);
  });

  test('commands facet toggles without touching sites/servers', () => {
    const sel = { commands: ['a'], sites: ['S1'], servers: [] };
    const next = togglePicker(sel, 'commands', 'b');
    expect(next.commands).toEqual(['a', 'b']);
    expect(next.sites).toEqual(['S1']);
    expect(next.servers).toEqual([]);
    // input not mutated
    expect(sel.commands).toEqual(['a']);
  });

  test('facets accumulate independently under a mixed toggle sequence (R4-b-2)', () => {
    let sel = emptySelection();
    const seq = [['sites', 'S1'], ['servers', 'A'], ['sites', 'S2'], ['commands', 'x'], ['servers', 'B'], ['sites', 'S3']];
    for (const [facet, value] of seq) {
      sel = togglePicker(sel, facet, value);
    }
    // Sites and servers coexist — no mutual clearing (containment is enforced in planSelection)
    expect(sel.sites).toEqual(['S1', 'S2', 'S3']);
    expect(sel.servers).toEqual(['A', 'B']);
    expect(sel.commands).toEqual(['x']);
  });
});

describe('selectionQuery / selectionLabel', () => {
  test('empty selection → no query string', () => {
    expect(selectionQuery(emptySelection())).toBe('');
  });

  test('populated selection → canonical /run query (format=json always present)', () => {
    expect(selectionQuery({ commands: ['a', 'b'], sites: ['S1'], servers: [] }))
      .toBe('?commands=a%2Cb&sites=S1&format=json');
    expect(selectionQuery({ commands: [], sites: [], servers: ['S1/A'] }))
      .toBe('?servers=S1%2FA&format=json');
  });

  test('labels', () => {
    expect(selectionLabel(emptySelection())).toBe('all');
    expect(selectionLabel({ commands: ['stats'], sites: ['S1'], servers: [] }))
      .toBe('commands: stats · sites: S1');
  });
});

describe('validateSelectionSyntax — every frozen code', () => {
  test('ok on empty / single-facet selections', () => {
    expect(validateSelectionSyntax({})).toEqual({ ok: true });
    expect(validateSelectionSyntax({ commands: ['a'] })).toEqual({ ok: true });
    expect(validateSelectionSyntax({ sites: ['S1'] })).toEqual({ ok: true });
    expect(validateSelectionSyntax({ servers: ['S1/A'] })).toEqual({ ok: true });
  });

  test('too_large per facet (custom limits, then the frozen default at 51 commands)', () => {
    const limits = { maxServers: 2, maxSites: 1, maxCommands: 2, maxParamBytes: 4096, maxSkippedPairsRecorded: 50 };
    expect(validateSelectionSyntax({ commands: ['a', 'b', 'c'] }, limits).code).toBe('too_large');
    expect(validateSelectionSyntax({ sites: ['S1', 'S2'] }, limits).code).toBe('too_large');
    expect(validateSelectionSyntax({ servers: ['A', 'B', 'C'] }, limits).code).toBe('too_large');
    const many = Array.from({ length: SELECTION_LIMITS.maxCommands + 1 }, (_, i) => `c${i}`);
    const res = validateSelectionSyntax({ commands: many });
    expect(res.ok).toBe(false);
    expect(res.code).toBe('too_large');
    expect(res.details.requested.commands).toBe(51);
  });

  test('both sites and servers pass the syntax stage (R4-b-2: containment replaces mutual exclusion)', () => {
    // No `mutually_exclusive` code anymore — a combined sites+servers selection is
    // syntactically valid; containment is enforced later, in planSelection.
    expect(validateSelectionSyntax({ sites: ['S1'], servers: ['A'] })).toEqual({ ok: true });
    expect(validateSelectionSyntax({ sites: ['S1', 'S2'], servers: ['A', 'S3/B'] })).toEqual({ ok: true });
  });

  test('invalid_server_spec: multiple slashes, dangling slash, embedded comma', () => {
    expect(validateSelectionSyntax({ servers: ['a/b/c'] }).code).toBe('invalid_server_spec');
    expect(validateSelectionSyntax({ servers: ['S1/'] }).code).toBe('invalid_server_spec');
    expect(validateSelectionSyntax({ servers: ['/A'] }).code).toBe('invalid_server_spec');
    expect(validateSelectionSyntax({ servers: ['a,b'] }).code).toBe('invalid_server_spec');
    // a bare name is always well-formed
    expect(validateSelectionSyntax({ servers: ['anything-goes'] }).ok).toBe(true);
  });

  test('command_conflict: commands vs commandName disagreement (and the alias fold)', () => {
    const conflict = validateSelectionSyntax({ commands: ['x'], commandName: 'y' });
    expect(conflict.ok).toBe(false);
    expect(conflict.code).toBe('command_conflict');
    // agreement is fine; a lone alias folds into commands; 'all' is a no-op
    expect(validateSelectionSyntax({ commands: ['x'], commandName: 'x' }).ok).toBe(true);
    expect(validateSelectionSyntax({ commandName: 'x' }).ok).toBe(true);
    expect(validateSelectionSyntax({ commands: ['x'], commandName: 'all' }).ok).toBe(true);
  });
});

describe('planSelection — success shapes and exact ordering', () => {
  test('empty selection = all servers × all known commands, fleet order, server-major', () => {
    const plan = planSelection({}, CTX);
    expect(plan.ok).toBe(true);
    expect(plan.commands).toEqual(['stats', 'disk', 'expiry']);
    expect(plan.commandsAreExplicit).toBe(false);
    expect(plan.servers.map(s => s.name)).toEqual(['A', 'B', 'C', 'D', 'E', 'A']);
    expect(plan.expected).toBe(18);
    expect(plan.pairs).toHaveLength(18);
    // server-major: A(S1)×stats first, A(S3)×expiry last
    expect([plan.pairs[0].server.name, plan.pairs[0].command]).toEqual(['A', 'stats']);
    expect([plan.pairs[17].server.siteId, plan.pairs[17].command]).toEqual(['S3', 'expiry']);
    // expiry is allowed nowhere → 6 skips; disk only on S1 → A,B allowed, C,D,E,A skipped
    expect(plan.skipped).toHaveLength(10);
    expect(plan.skipped.every(s => s.reason === 'not_allowed')).toBe(true);
    expect(plan.allowedPairs).toHaveLength(8);
    expect(plan.skipped.length + plan.allowedPairs.length).toBe(plan.expected);
  });

  test('partial isAllowed → exact pairs/skipped/allowedPairs ordering', () => {
    const plan = planSelection({ sites: ['S2'], commands: ['stats', 'disk'] }, CTX);
    expect(plan.ok).toBe(true);
    expect(plan.commandsAreExplicit).toBe(true);
    expect(plan.servers.map(s => s.name)).toEqual(['C', 'D']);
    expect(plan.pairs.map(p => [p.server.name, p.command, p.allowed])).toEqual([
      ['C', 'stats', true],
      ['C', 'disk', false],
      ['D', 'stats', true],
      ['D', 'disk', false]
    ]);
    expect(plan.allowedPairs.map(p => [p.server.name, p.command])).toEqual([
      ['C', 'stats'], ['D', 'stats']
    ]);
    expect(plan.skipped).toEqual([
      { server: 'C', siteId: 'S2', command: 'disk', reason: 'not_allowed' },
      { server: 'D', siteId: 'S2', command: 'disk', reason: 'not_allowed' }
    ]);
    expect(plan.expected).toBe(4);
  });

  test('sites facet selects in FLEET order regardless of the query order', () => {
    const plan = planSelection({ sites: ['S3', 'S1'] }, CTX);
    expect(plan.ok).toBe(true);
    expect(plan.servers.map(s => s.name)).toEqual(['A', 'B', 'E', 'A']);
    expect(plan.expected).toBe(12); // 4 servers × 3 commands
  });

  test('servers facet keeps the caller-quoted order', () => {
    const plan = planSelection({ servers: ['D', 'B'], commands: ['stats'] }, CTX);
    expect(plan.ok).toBe(true);
    expect(plan.servers.map(s => s.name)).toEqual(['D', 'B']);
    expect(plan.pairs.map(p => [p.server.name, p.command])).toEqual([
      ['D', 'stats'], ['B', 'stats']
    ]);
  });

  test('siteId/name qualification resolves an unqualified-duplicate name', () => {
    const plan = planSelection({ servers: ['S3/A'], commands: ['stats'] }, CTX);
    expect(plan.ok).toBe(true);
    expect(plan.servers).toHaveLength(1);
    expect(plan.servers[0].siteId).toBe('S3');
    expect(plan.servers[0].name).toBe('A');
    expect(plan.expected).toBe(1);
  });
});

describe('planSelection — fail-closed codes', () => {
  test('unknown_server for a name that exists on no site', () => {
    const plan = planSelection({ servers: ['GHOST'] }, CTX);
    expect(plan.ok).toBe(false);
    expect(plan.code).toBe('unknown_server');
    expect(plan.details.servers).toEqual(['GHOST']);
    expect(plan.expected).toBe(0);
  });

  test('ambiguous_server for a name duplicated across sites (details list the sites)', () => {
    const plan = planSelection({ servers: ['A'] }, CTX);
    expect(plan.ok).toBe(false);
    expect(plan.code).toBe('ambiguous_server');
    expect(plan.details.sites).toEqual(['S1', 'S3']);
  });

  test('unknown_site for a site id that is not configured', () => {
    const plan = planSelection({ sites: ['NOPE'] }, CTX);
    expect(plan.ok).toBe(false);
    expect(plan.code).toBe('unknown_site');
    expect(plan.details.sites).toEqual(['NOPE']);
  });

  test('unknown_site also for a qualified spec whose site half is unknown', () => {
    const plan = planSelection({ servers: ['NOPE/A'] }, CTX);
    expect(plan.ok).toBe(false);
    expect(plan.code).toBe('unknown_site');
  });

  test('unknown_server for a qualified spec whose server half is unknown in that site', () => {
    const plan = planSelection({ servers: ['S1/GHOST'] }, CTX);
    expect(plan.ok).toBe(false);
    expect(plan.code).toBe('unknown_server');
    expect(plan.details.servers).toEqual(['S1/GHOST']);
  });

  test('site_has_no_servers when a known site owns no servers', () => {
    const ctx = {
      knownSites: [...knownSites, { id: 'EMPTY', name: 'Empty Site' }],
      knownCommands,
      servers: FLEET.filter(s => s.siteId !== 'EMPTY'),
      isAllowed
    };
    const plan = planSelection({ sites: ['EMPTY'] }, ctx);
    expect(plan.ok).toBe(false);
    expect(plan.code).toBe('site_has_no_servers');
    expect(plan.details.sites).toEqual(['EMPTY']);
  });

  test('no_commands_configured when commands.json is empty and nothing is selected', () => {
    const ctx = { ...CTX, knownCommands: [] };
    const plan = planSelection({}, ctx);
    expect(plan.ok).toBe(false);
    expect(plan.code).toBe('no_commands_configured');
  });

  test('unknown_command for an explicit command that is not configured', () => {
    const plan = planSelection({ commands: ['nope'] }, CTX);
    expect(plan.ok).toBe(false);
    expect(plan.code).toBe('unknown_command');
    expect(plan.details.commands).toEqual(['nope']);
  });

  test('syntax codes pass through (too_large)', () => {
    const big = { servers: Array.from({ length: SELECTION_LIMITS.maxServers + 1 }, (_, i) => `S1/A${i}`) };
    expect(planSelection(big, CTX).code).toBe('too_large');
  });

  test('stage priority: too_large beats command_conflict beats invalid_server_spec', () => {
    const manySites = Array.from({ length: SELECTION_LIMITS.maxSites + 1 }, (_, i) => `S${i}`);
    const res = validateSelectionSyntax({ commands: ['x'], commandName: 'y', sites: manySites });
    expect(res.code).toBe('too_large');
    const res2 = validateSelectionSyntax({ commands: ['x'], commandName: 'y', servers: ['a/b/c'] });
    expect(res2.code).toBe('command_conflict');
    expect(validateSelectionSyntax({ servers: ['a/b/c'] }).code).toBe('invalid_server_spec');
  });
});

describe('planSelection — R4-b-2 containment (sites ∩ servers)', () => {
  test('combined selection runs EXACTLY the selected servers (sites act as guard)', () => {
    const plan = planSelection({ sites: ['S2'], servers: ['C', 'D'] }, CTX);
    expect(plan.ok).toBe(true);
    expect(plan.servers.map(s => [s.siteId, s.name])).toEqual([['S2', 'C'], ['S2', 'D']]);
    expect(plan.commandsAreExplicit).toBe(false);
    expect(plan.expected).toBe(6); // 2 servers × 3 commands
  });

  test('a contained qualified spec resolves and is kept', () => {
    const plan = planSelection({ sites: ['S1'], servers: ['S1/A'] }, CTX);
    expect(plan.ok).toBe(true);
    expect(plan.servers).toHaveLength(1);
    expect(plan.servers[0].siteId).toBe('S1');
    expect(plan.servers[0].name).toBe('A');
    expect(plan.expected).toBe(3);
  });

  test('sites_not_covering: exact frozen message + details for a bare spec off-site', () => {
    const plan = planSelection({ sites: ['S1'], servers: ['C'] }, CTX);
    expect(plan.ok).toBe(false);
    expect(plan.code).toBe('sites_not_covering');
    expect(plan.message).toBe(
      "Server(s) not on a selected site: C — servers must be a subset of the selected sites' servers"
    );
    expect(plan.details).toEqual({ servers: ['C'], sites: ['S1'], covered: [] });
    expect(plan.expected).toBe(0);
  });

  test('sites_not_covering: qualified spec on an unselected site is printed verbatim', () => {
    const plan = planSelection({ sites: ['S1'], servers: ['S2/C'] }, CTX);
    expect(plan.ok).toBe(false);
    expect(plan.code).toBe('sites_not_covering');
    expect(plan.message).toBe(
      "Server(s) not on a selected site: S2/C — servers must be a subset of the selected sites' servers"
    );
    expect(plan.details).toEqual({ servers: ['S2/C'], sites: ['S1'], covered: [] });
  });

  test('sites_not_covering: mixed specs — offenders in selection order, covered pairs in resolution order', () => {
    const plan = planSelection({ sites: ['S1', 'S2'], servers: ['B', 'S3/E', 'D'] }, CTX);
    expect(plan.ok).toBe(false);
    expect(plan.code).toBe('sites_not_covering');
    expect(plan.message).toBe(
      "Server(s) not on a selected site: S3/E — servers must be a subset of the selected sites' servers"
    );
    expect(plan.details).toEqual({
      servers: ['S3/E'], // FROZEN R4-b-2: details.servers = OFFENDING specs only
      sites: ['S1', 'S2'],
      covered: [['S1', 'B'], ['S2', 'D']]
    });
  });

  test('dupe-name precedence: ambiguous_server wins over sites_not_covering', () => {
    // 'A' exists on both S1 and S3 → the ambiguity fires before containment
    const plan = planSelection({ sites: ['S3'], servers: ['A'] }, CTX);
    expect(plan.ok).toBe(false);
    expect(plan.code).toBe('ambiguous_server');
    expect(plan.details.sites).toEqual(['S1', 'S3']);
  });

  test('stage priority: unknown_site (sites facet) fires before spec resolution', () => {
    const plan = planSelection({ sites: ['NOPE'], servers: ['C'] }, CTX);
    expect(plan.ok).toBe(false);
    expect(plan.code).toBe('unknown_site');
    expect(plan.details.sites).toEqual(['NOPE']);
  });

  test('combined selectionQuery / selectionLabel fixtures', () => {
    const sel = { commands: ['stats'], sites: ['S1'], servers: ['B'] };
    expect(selectionQuery(sel)).toBe('?commands=stats&sites=S1&servers=B&format=json');
    expect(selectionLabel(sel)).toBe('commands: stats · sites: S1 · servers: B');

    const sel2 = { commands: [], sites: ['S1', 'S2'], servers: ['B', 'C'] };
    expect(selectionQuery(sel2)).toBe('?sites=S1%2CS2&servers=B%2CC&format=json');
    expect(selectionLabel(sel2)).toBe('sites: S1, S2 · servers: B, C');
  });
});

describe('envelopeForSkip', () => {
  test('is field-for-field the connectAndExecute response shape plus additive skip markers', () => {
    const sc = { name: 'B', host: '127.0.0.1', port: 22, user: 'u', platform: 'linux', siteName: 'Site One', siteId: 'S1' };
    const env = envelopeForSkip(sc, 'disk', { command_list: ['disk'], commandName: 'disk' });
    // base envelope keys + the two additive skip fields
    expect(Object.keys(env).sort()).toEqual([
      '_skip_reason', '_skipped', '_ssh_error', '_ssh_status',
      'commandName', 'command_list', 'json_response', 'server'
    ]);
    expect(env).toEqual({
      _ssh_status: false,
      _ssh_error: 'Command not authorized on this server',
      server: { host: '127.0.0.1', port: 22, user: 'u', name: 'B', platform: 'linux', site: 'Site One' },
      command_list: ['disk'],
      json_response: null,
      commandName: 'disk',
      _skipped: true,
      _skip_reason: 'not_allowed'
    });
  });

  test('normalizes platform to windows and tolerates missing options', () => {
    const sc = { name: 'WA', host: '127.0.0.1', user: 'u', platform: 'win', siteName: 'Site One' };
    const env = envelopeForSkip(sc, 'expiry');
    expect(env.server.platform).toBe('windows');
    expect(env.server.port).toBe(22);
    expect(env.command_list).toEqual(['expiry']);
    expect(env.commandName).toBe('expiry');
    expect(env._skipped).toBe(true);
    expect(env._skip_reason).toBe('not_allowed');
  });
});
