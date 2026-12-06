#!/usr/bin/env node
/**
 * Mock-mode launcher.
 *
 * Runs the full main pipeline — same endpoints, queueing, NDJSON streaming,
 * response envelope and connection lifecycle as real mode — but responds
 * from mock_data/ instead of opening real SSH connections.
 *
 *   npm run mock
 *
 * The server listens on PORT (from .env / environment, default 3000).
 */
process.env.MOCK_MODE = '1';
require('./server.js').startServer();
