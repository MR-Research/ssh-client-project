const path = require('path');
const fs = require('fs');

const envPath = path.join(__dirname, '..', '.env');

let preExisted = false;
let originalContent = '';

beforeAll(() => {
  preExisted = fs.existsSync(envPath);
  if (preExisted) {
    originalContent = fs.readFileSync(envPath, 'utf8');
  }
  // Write a temp .env with values that differ from defaults
  fs.writeFileSync(envPath, 'QUEUE_LENGTH=7\nSERVER_QUEUE_LENGTH=4\n', 'utf8');
});

afterAll(() => {
  // Restore .env to its pre-test state
  if (preExisted) {
    fs.writeFileSync(envPath, originalContent, 'utf8');
  } else {
    // Delete the file we created
    if (fs.existsSync(envPath)) {
      fs.unlinkSync(envPath);
    }
  }
});

test('server.js loads QUEUE_LENGTH and SERVER_QUEUE_LENGTH from .env', () => {
  // Ensure no ambient env vars shadow dotenv
  delete process.env.QUEUE_LENGTH;
  delete process.env.SERVER_QUEUE_LENGTH;

  // Clear any cached require
  jest.resetModules();

  // Now require server.js fresh — it will read the temp .env
  const serverMod = require('../server.js');

  // getState() should include queueLength and serverQueueLength
  // After sibling B lands, getState returns { allServers, totalSites, command_list, convertToJson, queueLength, serverQueueLength }
  const state = serverMod.getState();

  expect(state).toBeDefined();
  expect(typeof state.queueLength).toBe('number');
  expect(typeof state.serverQueueLength).toBe('number');
  expect(state.queueLength).toBe(7);
  expect(state.serverQueueLength).toBe(4);
});
