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

/** Hidden one-shot password prompt (TTY: raw mode, no echo; else plain line). */
function promptHidden(question) {
  return new Promise(resolve => {
    if (process.stdout.isTTY) {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      process.stdout.write(question);
      let input = '';
      let done = false;
      try {
        process.stdin.setRawMode(true);
      } catch (e) {
        // non-interactive stdin (piped) — fall through to a plain line read
        process.stdin.resume();
        process.stdin.on('data', d => { input += d; });
        process.stdin.on('end', () => { if (!done) { done = true; rl.close(); resolve(input.replace(/(\r\n|\n|\r)/g, '')); } });
        return;
      }
      process.stdin.pause();
      process.stdin.on('data', data => {
        for (const ch of data.toString('utf8')) {
          if (ch === '\r' || ch === '\n') {
            process.stdin.resume();
            rl.close();
            process.stdout.write('\n');
            if (!done) { done = true; resolve(input); }
            return;
          }
          if (ch === '\u007f' || ch === '\b') {
            if (input.length) { input = input.slice(0, -1); process.stdout.write('\b \b'); }
            continue;
          }
          if (ch >= ' ' && ch !== '\t') { input += ch; process.stdout.write('*'); }
        }
      });
      rl.on('close', () => {
        if (!done) { done = true; process.stdout.write('\n'); resolve(input); }
      });
    } else {
      let input = '';
      process.stdout.write(question);
      // EOF already seen (e.g. fully piped stdin after a prior prompt) —
      // resolve immediately instead of hanging the process.
      if (process.stdin.readable === false) { resolve(''); return; }
      process.stdin.resume();
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', d => { input += d; });
      process.stdin.on('end', () => { process.stdout.write('\n'); resolve(input.replace(/(\r\n|\n|\r)/g, '')); });
    }
  });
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
    process.exit(1);
  }
}

if (require.main === module) {
  main().catch(e => { console.error(`add-user: ${e.message}`); process.exit(1); });
}

module.exports = { hashPassword, upsertUser, promptHidden, main, USERS_FILE, ROLES };
