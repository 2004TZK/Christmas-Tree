// Refresh the final screenshots against an already running local preview.
import { chromium } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
});
const directory = resolve('docs/演示素材');
await mkdir(directory, { recursive: true });
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(process.env.ALBUM_MEASURE_URL ?? 'http://127.0.0.1:4176');
  await page.waitForSelector('#app[data-ready="true"]');
  await page.waitForFunction(() => getComputedStyle(document.querySelector('#loading')).visibility === 'hidden');
  await page.evaluate(() => document.fonts.ready);
  await page.getByRole('switch').uncheck();
  const capture = (name) => page.screenshot({ path: `${directory}/${name}.png` });
  const settled = () => page.waitForFunction(() => document.querySelector('#app').dataset.photoAnimating === 'false');
  await capture('M2-树形-1920x1080');
  await page.locator('#toggle-layout').click();
  await page.waitForFunction(() => document.querySelector('#app').dataset.transitioning === 'false');
  await capture('M2-散开-1920x1080');
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter'); await settled();
  await capture('M2-照片聚焦-1920x1080');
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await capture('M2-照片聚焦-1280x720');
  await page.keyboard.press('Escape'); await settled();
  await page.setViewportSize({ width: 1920, height: 1080 });
  const filenames = ['photo1-landscape.jpg', 'photo2-portrait.jpg', 'photo3-exif6.jpg',
    'photo4-alpha.png', 'photo5-large.jpg', 'photo10-square.webp'];
  const bytes = await Promise.all(filenames.map((name) => readFile(resolve('tests/fixtures', name))));
  const files = Array.from({ length: 24 }, (_, i) => ({
    name: `memory${i + 1}${filenames[i % 6].slice(filenames[i % 6].lastIndexOf('.'))}`,
    mimeType: filenames[i % 6].endsWith('.png') ? 'image/png' : filenames[i % 6].endsWith('.webp') ? 'image/webp' : 'image/jpeg',
    buffer: bytes[i % 6],
  }));
  await page.locator('#photo-files').setInputFiles(files);
  await page.waitForFunction(() => document.querySelector('#app').dataset.importing === 'false');
  await page.locator('canvas').focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter'); await settled();
  if (await page.locator('#dismiss-notice').isVisible()) await page.locator('#dismiss-notice').click();
  await capture('M3-本地照片与方向-1920x1080');
  if (errors.length) throw new Error(errors.join('\n'));
  console.log('Saved five final screenshots; no page errors.');
} finally {
  await browser.close();
}
