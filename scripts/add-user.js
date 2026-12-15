#!/usr/bin/env node
/**
 * scripts/add-user.js — Provision (or re-hash) a user in the users store.
 * (Round 4, contract R4-c.)
 *
 * Interactive:
 *   npm run add-user -- <username> [--display "Jane Q. Public"] [--role admin]
 *     prompts TWICE for the password (hidden input, must match) and upserts
 *     the user: created from {users:[]} when the file is absent; an existing
 *     user gets a fresh scrypt hash (and updated displayName/role when the
 *     flags are given). Only the scrypt record is stored — never plaintext.
 *
 * Non-interactive (emits the users.json block to paste manually):
 *   node scripts/add-user.js <username> --print-hash [--display ...] [--role ...]
 *
 * The users file is `users.json` at the repo root, or the `USERS_FILE`
 * environment override (the same one lib/auth.js reads).
 *
 * Exports { hashPassword, upsertUser, main } so tests can exercise the
 * hashing without a TTY.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const readline = require('readline');

// Load the repo-root .env BEFORE any env-sensitive module captures config
// (npm run does NOT source .env; without this the AUTH_SECRET warning fires
// even when the secret is correctly configured in .env — same pattern as
// server.js's dotenv bootstrap, resolved from THIS file's location so the
// check works from any CWD).
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const authLib = require('../lib/auth');

const USERS_FILE = authLib.USERS_FILE;

const USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ROLES = ['user', 'admin'];

function hashPassword(password) {
  return authLib.hashPassword(password);
}

/**
 * Upsert one user in the store at `usersFile` (created when absent).
 * @returns {{username: string, created: boolean, entry: object, usersFile: string}}
 * @throws on invalid usernames and on stores that fail the hard-rejecting
 *       loader rules (e.g. a hand-edited plaintext password) — a broken
 *       store is never silently rewritten.
 */
function upsertUser(usersFile, { username, displayName, role, password }) {
  if (typeof username !== 'string' || !USERNAME_RE.test(username)) {
    throw new Error(`invalid username '${username}' — use 1-64 chars of [A-Za-z0-9._-], starting alphanumeric`);
  }
  if (role !== undefined && !ROLES.includes(role)) {
    throw new Error(`invalid role '${role}' — allowed: ${ROLES.join(', ')}`);
  }
  if (typeof password !== 'string' || password.length < 8) {
    throw new Error('password must be a string of at least 8 characters');
  }

  let doc = { users: [] };
  if (fs.existsSync(usersFile)) {
    try {
      doc = JSON.parse(fs.readFileSync(usersFile, 'utf8'));
    } catch (e) {
      throw new Error(`users file ${usersFile} is not valid JSON: ${e.message}`);
    }
    if (!doc || typeof doc !== 'object' || !Array.isArray(doc.users)) {
      throw new Error(`users file ${usersFile} must have the shape {users:[...]}`);
    }
    for (const entry of doc.users) {
      if (!entry || typeof entry !== 'object' || typeof entry.username !== 'string') {
        throw new Error(`users file ${usersFile}: malformed user entry (expected {username, ...})`);
      }
      if (typeof entry.password === 'string') {
        throw new Error(`users file ${usersFile}: plaintext password detected for user '${entry.username}'; run npm run add-user ${entry.username}`);
      }
    }
  }

  const idx = doc.users.findIndex(u => u && u.username === username);
  const existing = idx >= 0 ? doc.users[idx] : null;
  const entry = {
    username,
    displayName: (displayName !== undefined && displayName !== '')
      ? displayName
      : (existing && existing.displayName !== undefined ? existing.displayName : username),
    role: role !== undefined ? role : (existing ? existing.role : 'user'),
    password: hashPassword(password)
  };
  if (existing) doc.users[idx] = entry;
  else doc.users.push(entry);

  fs.mkdirSync(path.dirname(path.resolve(usersFile)), { recursive: true });
  fs.writeFileSync(usersFile, JSON.stringify(doc, null, 2) + '\n', 'utf8');
  return { username, created: !existing, entry, usersFile };
}

// Shared (muted) readline interface + line queue. A single persistent
// 'line' listener feeds a queue, so lines that arrive BEFORE a prompt
// attaches (piped input delivers both passwords in one synchronous chunk)
// are never lost; in TTY sessions the queue is simply always empty.
let sharedRl = null;
const lineQueue = [];
let waitingResolve = null;

function ensurePromptRl() {
  if (sharedRl && !sharedRl.closed) return sharedRl;
  sharedRl = readline.createInterface({ input: process.stdin, output: process.stdout });
  // Mute EVERYTHING the interface would write (its own echo, history, etc.).
  sharedRl._writeToOutput = () => {};
  // TTY: disable CANONICAL echo too — readline's mute only covers readline's
  // own output; without raw mode the line discipline echoes typed characters
  // (password visible). Raw keeps Enter/backspace working via readline's
  // keypress layer (verified: 'line' events still deliver correct values).
  if (process.stdin.isTTY) {
    try { process.stdin.setRawMode(true); } catch (e) { /* non-tty stdin */ }
  }
  sharedRl.on('line', line => {
    const v = String(line == null ? '' : line).replace(/\r$/, '').trim();
    // Every responded line terminates its input line in the terminal
    // (TTY AND piped) — echoing is muted, so this is the only newline.
    process.stdout.write('\n');
    if (waitingResolve) { const r = waitingResolve; waitingResolve = null; r(v); }
    else lineQueue.push(v);
  });
  sharedRl.on('close', () => {
    // EOF with a prompt pending → empty (callers treat '' as abort).
    if (waitingResolve) { const r = waitingResolve; waitingResolve = null; r(''); }
  });
  return sharedRl;
}

/**
 * Hidden one-shot password prompt (muted-readline pattern). Output is
 * swallowed so characters never echo; the interface and its queue outlive
 * individual prompts.
 */
function promptHidden(question) {
  process.stdout.write(question);
  ensurePromptRl();
  if (lineQueue.length) {
    // The newline for this line was already written by the 'line' handler.
    return Promise.resolve(lineQueue.shift());
  }
  return new Promise(resolve => { waitingResolve = resolve; });
}

/** Release the shared interface (tests / teardown). */
function closePromptRl() {
  if (sharedRl && !sharedRl.closed) sharedRl.close();
  sharedRl = null;
  lineQueue.length = 0;
  waitingResolve = null;
  // ALWAYS restore cooked mode — leaving the terminal raw after exit would
  // break the user's shell.
  if (process.stdin.isTTY) {
    try { process.stdin.setRawMode(false); } catch (e) { /* ignore */ }
  }
}

function parseArgs(argv) {
  const args = { username: null, display: undefined, role: undefined, printHash: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--print-hash') args.printHash = true;
    else if (a === '--display') args.display = argv[++i];
    else if (a === '--role') args.role = argv[++i];
    else if (!args.username) args.username = a;
    else { throw new Error(`unexpected argument '${a}'`); }
  }
  return args;
}

async function main(argv = process.argv.slice(2)) {
  let args;
  try { args = parseArgs(argv); } catch (e) {
    console.error(`add-user: ${e.message}`);
    console.error('usage: node scripts/add-user.js <username> [--display "..."] [--role admin] [--print-hash]');
    process.exit(2);
  }
  if (!args.username) {
    console.error('add-user: <username> is required');
    console.error('usage: node scripts/add-user.js <username> [--display "..."] [--role admin] [--print-hash]');
    process.exit(2);
  }

  if (args.printHash) {
    const password = await promptHidden(`Password for '${args.username}' (hidden): `);
    if (!password) { console.error('add-user: empty password — nothing emitted'); process.exit(1); }
    const role = args.role !== undefined ? args.role : 'user';
    if (!ROLES.includes(role)) {
      console.error(`add-user: invalid role '${role}' — allowed: ${ROLES.join(', ')}`);
      process.exit(2);
    }
    const block = {
      username: args.username,
      displayName: args.display !== undefined && args.display !== '' ? args.display : args.username,
      role,
      password: hashPassword(password)
    };
    console.log(JSON.stringify(block, null, 2));
    return;
  }

  try {
    const first = await promptHidden(`Password for '${args.username}' (hidden, min 8 chars): `);
    const second = await promptHidden('Confirm password (hidden): ');
    if (!first) { console.error('add-user: empty password — aborting'); process.exit(1); }
    if (first !== second) { console.error('add-user: passwords do not match — aborting'); process.exit(1); }
    const { username, created, usersFile } = upsertUser(USERS_FILE, {
      username: args.username,
      displayName: args.display,
      role: args.role,
      password: first
    });
    console.log(`add-user: ${created ? 'created' : 're-hashed'} user '${username}' in ${usersFile} (scrypt; no plaintext stored)`);
    if (!process.env.AUTH_SECRET || process.env.AUTH_SECRET.length < 32) {
      console.log('add-user: AUTH_SECRET is missing or shorter than 32 chars — the server will refuse to start.');
      console.log('         set it in .env: AUTH_SECRET=' + require('crypto').randomBytes(32).toString('hex'));
    }
  } catch (e) {
    console.error(`add-user: ${e.message}`);
    closePromptRl();
    process.exit(1);
  }
}

if (require.main === module) {
  main()
    .then(() => {
      // Deterministic CLI termination: the shared readline holds stdin open
      // and an interactive TTY stdin never reaches EOF (piped runs do), so
      // without this the process hangs after success.
      closePromptRl();
      process.exit(process.exitCode || 0);
    })
    .catch(e => { console.error(`add-user: ${e.message}`); process.exit(1); });
}

module.exports = { hashPassword, upsertUser, promptHidden, closePromptRl, main, USERS_FILE, ROLES };
