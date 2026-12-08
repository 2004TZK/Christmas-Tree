// Run against an already started local production preview. Not part of app startup.
import { chromium } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const address = process.env.ALBUM_MEASURE_URL ?? 'http://127.0.0.1:4176';
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: process.env.ALBUM_HEADED !== '1',
  args: ['--enable-webgl', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
});
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const errors = [], external = [], memory = [], phases = {};
const directory = resolve('docs/演示素材');
await mkdir(directory, { recursive: true });
page.on('pageerror', (error) => errors.push(error.message));
page.on('request', (request) => {
  if (!request.url().startsWith(address) && !/^(blob:|data:)/.test(request.url())) external.push(request.url());
});
const fixtures = ['photo1-landscape.jpg', 'photo2-portrait.jpg', 'photo3-exif6.jpg',
  'photo4-alpha.png', 'photo5-large.jpg', 'photo10-square.webp'];
const bytes = await Promise.all(fixtures.map((name) => readFile(resolve('tests/fixtures', name))));
const files = Array.from({ length: 24 }, (_, i) => ({
  name: `memory${i + 1}${fixtures[i % 6].slice(fixtures[i % 6].lastIndexOf('.'))}`,
  mimeType: fixtures[i % 6].endsWith('.png') ? 'image/png' : fixtures[i % 6].endsWith('.webp') ? 'image/webp' : 'image/jpeg',
  buffer: bytes[i % 6],
}));
const waitMotion = async () => {
  await page.waitForFunction(() => document.querySelector('#app').dataset.photoAnimating === 'false');
};
const importSet = async () => {
  await page.locator('#photo-files').setInputFiles(files);
  await page.waitForFunction(() => document.querySelector('#app').dataset.importing === 'false');
};

try {
  const start = Date.now();
  await page.goto(address);
  await page.waitForSelector('#app[data-ready="true"]', { timeout: 60000 });
  const readyMs = Date.now() - start;
  await page.bringToFront();
  await page.evaluate(() => document.fonts.ready);
  await page.getByRole('switch').uncheck();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('#loading')).visibility === 'hidden');
  const graphics = await page.evaluate(() => {
    const gl = document.querySelector('canvas').getContext('webgl2');
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return { renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      webgl: gl.getParameter(gl.VERSION), userAgent: navigator.userAgent,
      visible: document.visibilityState, viewport: { width: innerWidth, height: innerHeight },
      devicePixelRatio, browserZoom: visualViewport.scale };
  });
  console.log(JSON.stringify({ event: 'started', readyMs, graphics }));
  await page.screenshot({ path: `${directory}/M2-树形-1920x1080.png` });
  await page.locator('#toggle-layout').click();
  await page.waitForFunction(() => document.querySelector('#app').dataset.transitioning === 'false');
  await page.screenshot({ path: `${directory}/M2-散开-1920x1080.png` });
  await page.locator('canvas').focus();
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter'); await waitMotion();
  await page.screenshot({ path: `${directory}/M2-照片聚焦-1920x1080.png` });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.screenshot({ path: `${directory}/M2-照片聚焦-1280x720.png` });
  await page.keyboard.press('Escape'); await waitMotion();
  await page.setViewportSize({ width: 1920, height: 1080 });
  await importSet();
  await page.locator('canvas').focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter'); await waitMotion();
  if (await page.locator('#dismiss-notice').isVisible()) await page.locator('#dismiss-notice').click();
  await page.screenshot({ path: `${directory}/M3-本地照片与方向-1920x1080.png` });
  await page.keyboard.press('Escape'); await waitMotion();
  await page.evaluate(() => {
    window.__albumMeasure = { samples: {}, phase: 'STANDARD-WARM', previous: 0, stopped: false };
    function sample(t) {
      const state = window.__albumMeasure;
      if (state.stopped) return;
      if (state.previous && !document.hidden) (state.samples[state.phase] ??= []).push(t - state.previous);
      state.previous = t;
      requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  });
  const session = await context.newCDPSession(page);
  await session.send('Performance.enable');
  const stabilityStart = Date.now();
  let phase = 'STANDARD-WARM';
  let cycle = 0;
  while (Date.now() - stabilityStart < 600000) {
    const elapsed = (Date.now() - stabilityStart) / 1000;
    const nextPhase = elapsed < 10 ? 'STANDARD-WARM' : elapsed < 130 ? 'STANDARD'
      : elapsed < 140 ? 'LOW-WARM' : elapsed < 260 ? 'LOW' : 'STABILITY';
    if (nextPhase !== phase) {
      if (nextPhase === 'LOW-WARM') {
        await page.locator('#quality').selectOption('LOW');
        await page.locator('#quality').isEnabled();
        await page.waitForFunction(() => !document.querySelector('#quality').disabled);
      }
      phase = nextPhase;
      await page.evaluate((name) => { window.__albumMeasure.phase = name; window.__albumMeasure.previous = 0; }, phase);
      console.log(JSON.stringify({ event: 'phase', phase, elapsed }));
    }
    await page.locator('canvas').focus();
    switch (cycle % 6) {
      case 0:
        await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter'); await waitMotion();
        break;
      case 1:
        await page.keyboard.press('ArrowRight'); await waitMotion();
        await page.keyboard.press('Escape'); await waitMotion();
        break;
      case 2:
        await page.mouse.move(500, 480); await page.mouse.down();
        await page.mouse.move(560, 500, { steps: 10 }); await page.mouse.up();
        await page.mouse.wheel(0, cycle % 12 === 2 ? 80 : -80);
        break;
      case 3:
        await page.keyboard.press('Space');
        await page.waitForFunction(() => document.querySelector('#app').dataset.transitioning === 'false');
        break;
      case 4:
        await page.locator('#restore-examples').click();
        await page.waitForFunction(() => document.querySelector('#app').dataset.importing === 'false');
        break;
      case 5:
        await importSet();
        break;
    }
    if (cycle % 6 === 5) {
      const metrics = await session.send('Performance.getMetrics');
      memory.push({ elapsed: Math.round((Date.now() - stabilityStart) / 1000),
        heapUsedMiB: metrics.metrics.find((metric) => metric.name === 'JSHeapUsedSize').value / 1048576,
        domNodes: (await session.send('Memory.getDOMCounters')).nodes });
    }
    if (errors.length) throw new Error(errors.join('\n'));
    cycle++;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const samples = await page.evaluate(() => { window.__albumMeasure.stopped = true; return window.__albumMeasure.samples; });
  for (const [name, frames] of Object.entries(samples)) {
    const sorted = [...frames].sort((a, b) => a - b);
    phases[name] = { frames: frames.length, seconds: frames.reduce((sum, frame) => sum + frame, 0) / 1000,
      averageFps: frames.length * 1000 / frames.reduce((sum, frame) => sum + frame, 0),
      p95FrameMs: sorted[Math.floor(sorted.length * 0.95)], framesOver100Ms: frames.filter((time) => time > 100).length };
  }
  const report = { date: new Date().toISOString(), address, readyMs, graphics, browser: browser.version(),
    stabilitySeconds: (Date.now() - stabilityStart) / 1000, operationCycles: cycle,
    phases, memory, errors, externalRequests: external };
  await writeFile(resolve('docs/M3性能实测.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
}
