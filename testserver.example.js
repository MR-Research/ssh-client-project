// Template for the validation test server (used by: npm validate).
// Copy this file to testserver.js and fill in the real values.
// testserver.js is gitignored (it contains credentials).
//
// 'platform' selects which script variants this test server validates:
//   "windows" → PowerShell scripts (scripts/ps1/*.ps1)
//   "linux"   → bash scripts (scripts/bash/*.sh)
module.exports = {
  host: '192.0.2.10', // test server IP or hostname
  port: 22,
  user: 'test_user',
  password: 'test_password',
  platform: 'windows',
};
