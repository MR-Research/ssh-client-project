/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: "node",
  transform: {
    "^.+\\.js$": "babel-jest",
  },
  moduleNameMapper: {
    // Mock css imports
    "^css(.*)$": "<rootDir>/__mocks__/styleMock.js",
    // Mock png/jpg imports
    "^(.*\\.(png|jpe?g|gif|svg))$": "<rootDir>/__mocks__/imageMock.js",
  },
  
  testMatch: ["**/__tests/**/*.+(ts|js|json)"],
  // Files that manage the shared servers.json (api-endpoints, mock-mode) must
  // run serialized to avoid concurrent read/write of the config file.
  maxWorkers: 1,
};