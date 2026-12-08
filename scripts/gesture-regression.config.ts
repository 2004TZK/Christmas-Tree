import config from '../playwright.config';

export default {
  ...config,
  testDir: '../tests/browser',
  outputDir: '../test-results',
  webServer: Array.isArray(config.webServer) ? config.webServer.map((server, index) =>
    index === 1 ? { ...server, reuseExistingServer: true } : server) : config.webServer,
};
