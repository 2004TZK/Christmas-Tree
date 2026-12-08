import { chromium } from '@playwright/test';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';

const chrome = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ ...(existsSync(chrome) ? { executablePath: chrome } : {}),
  args: ['--enable-webgl', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--use-fake-device-for-media-stream'] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, permissions: ['camera'] });
  await page.goto(process.env.ALBUM_GESTURE_URL ?? 'http://127.0.0.1:5186/');
  await page.waitForSelector('#app[data-ready="true"]');
  await mkdir('docs/手势测试', { recursive: true });
  await page.screenshot({ path: 'docs/手势测试/手势面板-默认.png' });
  await page.click('#toggle-gesture'); await page.waitForSelector('#app[data-gesture-state="RUNNING"]', { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('video').readyState >= 2);
  await page.screenshot({ path: 'docs/手势测试/手势面板-假摄像头.png' });
  await page.click('#toggle-gesture');
  console.log('Saved default / fake-camera UI screenshots in docs/手势测试/; no real camera was opened.');
} finally { await browser.close(); }
