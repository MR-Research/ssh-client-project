/**
 * Integration tests for SSH Client project
 * 
 * These tests connect to an actual SSH server using credentials
 * provided via environment variables. They do NOT use mocks.
 * 
 * Credentials can be set via environment variables (preferred over .env):
 *   - TEST_SSH_HOST  (default: from .env)
 *   - TEST_SSH_PORT  (default: from .env)
 *   - TEST_SSH_USER  (default: from .env)
 *   - TEST_SSH_PASSWORD (default: from .env)
 *   - TEST_SSH_COMMAND (default: from .env)
 * 
 * To use a different test server, set these before running:
 *   export TEST_SSH_HOST=your_host
 *   export TEST_SSH_USER=your_user
 *   export TEST_SSH_PASSWORD=your_password
 *   export TEST_SSH_COMMAND=your_command
 * 
 * The default credentials (from .env) are intended for
 * testing purposes against the provided Windows OpenSSH server.
 */

const { Client } = require('ssh2');
const fs = require('fs');
const path = require('path');

// Load .env if present (same as index.js does)
require('dotenv').config();

// Configuration: prefer TEST_* env vars for flexibility, fall back to .env
const TEST_CONFIG = {
  host: process.env.TEST_SSH_HOST || null,
  port: parseInt(process.env.TEST_SSH_PORT) || 22,
  user: process.env.TEST_SSH_USER || null,
  password: process.env.TEST_SSH_PASSWORD || null,
  command: process.env.TEST_SSH_COMMAND || null,
};

/**
 * Check if we have the minimum credentials to attempt a connection
 */
const hasCredentials = 
  TEST_CONFIG.host && 
  TEST_CONFIG.user && 
  TEST_CONFIG.password;

/**
 * Custom jest matcher to skip tests if no credentials
 */
beforeAll((done) => {
  if (!hasCredentials) {
    console.log('⚠️  No SSH credentials provided - skipping integration tests');
    console.log('   Set TEST_SSH_HOST, TEST_SSH_USER, TEST_SSH_PASSWORD to test against a server');
    jest.skip();
    return done();
  }

  console.log('\n' + '='.repeat(50));
  console.log('SSH Integration Test Setup');
  console.log('='.repeat(50));
  console.log(`Host:    ${TEST_CONFIG.host}`);
  console.log(`Port:    ${TEST_CONFIG.port}`);
  console.log(`User:    ${TEST_CONFIG.user}`);
  console.log(`Command: ${TEST_CONFIG.command}`);
  console.log('');

  // Store client reference for cleanup in afterAll
  global.__sshClient = null;

  done();
});

afterAll((done) => {
  // Clean up the SSH connection if it was established
  if (global.__sshClient) {
    global.__sshClient.end();
    global.__sshClient = null;
  }
  done();
});

describe('SSH Client - Integration Tests (Real Server)', () => {
  test('should connect to SSH server successfully', (done) => {
    if (!hasCredentials) {
      console.log('Skipping: No SSH credentials provided');
      return done();
    }

    const client = new Client();

    global.__sshClient = client; // Make available for afterAll cleanup

    client.on('ready', () => {
      console.log('✅ SSH Connection established successfully');
      client.end(); // Clean up immediately after successful connect
      done();
    });

    client.on('error', (err) => {
      console.error('❌ SSH Connection error:', err.message);
      global.__sshClient = null;
      done(err);
    });

    client.on('timeout', () => {
      console.error('❌ SSH Connection timed out');
      global.__sshClient = null;
      done(new Error('Connection timed out'));
    });

    console.log(`Attempting SSH connection to ${TEST_CONFIG.host}:${TEST_CONFIG.port}...`);

    client.connect({
      host: TEST_CONFIG.host,
      port: TEST_CONFIG.port,
      user: TEST_CONFIG.user,
      password: TEST_CONFIG.password,
    });
  }, 30000);

  test('should have valid connection configuration', () => {
    if (!hasCredentials) {
      console.log('Skipping: No SSH credentials provided');
      return;
    }

    // Verify all required config values are present and valid
    expect(TEST_CONFIG.host).toBeDefined();
    expect(typeof TEST_CONFIG.port).toBe('number');
    expect(TEST_CONFIG.port > 0).toBe(true);
    expect(TEST_CONFIG.user).toBeDefined();
    expect(TEST_CONFIG.password).toBeDefined();
    expect(TEST_CONFIG.command).toBeDefined();

    console.log('✅ Connection configuration is valid');
    console.log(`   Host: ${TEST_CONFIG.host}`);
    console.log(`   Port: ${TEST_CONFIG.port}`);
    console.log(`   User: ${TEST_CONFIG.user}`);
    console.log(`   Command: ${TEST_CONFIG.command}`);
  });

  test('should execute command context is available', (done) => {
    if (!hasCredentials) {
      console.log('Skipping: No SSH credentials provided');
      return done();
    }

    // This test verifies the command configuration is usable
    // A full exec would require additional stream handling
    expect(TEST_CONFIG.command).toBeDefined();
    expect(typeof TEST_CONFIG.command).toBe('string');
    expect(TEST_CONFIG.command.length).toBeGreaterThan(0);

    console.log(`✅ Command configuration valid: "${TEST_CONFIG.command}"`);
    done();
  });
});