import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

const previewPort = process.env.ALBUM_PREVIEW_PORT ?? '4175';
const developmentPort = process.env.ALBUM_DEVELOPMENT_PORT ?? '5175';
const chrome = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';

export default defineConfig({
  testDir: './tests/browser',
  workers: 1,
  timeout: 60000,
  use: {
    baseURL: `http://127.0.0.1:${previewPort}`,
    viewport: { width: 1280, height: 720 },
    launchOptions: { ...(existsSync(chrome) ? { executablePath: chrome } : {}),
      args: ['--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--use-fake-device-for-media-stream'] },
  },
  webServer: [
    { command: `npm run build && npm run preview -- --port ${previewPort} --strictPort`, url: `http://127.0.0.1:${previewPort}`, reuseExistingServer: false },
    { command: `npm run dev -- --port ${developmentPort} --strictPort`, url: `http://127.0.0.1:${developmentPort}`, reuseExistingServer: false },
  ],
});
