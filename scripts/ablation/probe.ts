import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:net';

const output = process.argv[2];
const checks: { id: string; passed: boolean; detail?: string }[] = [];
const record = (id: string, passed: boolean, detail?: string) => checks.push({ id, passed, ...(detail ? { detail } : {}) });
const port = await new Promise<number>((resolve, reject) => {
  const server = createServer();
  server.on('error', reject);
  server.listen(0, '127.0.0.1', () => { const address = server.address(); server.close(() => resolve((address as { port: number }).port)); });
});
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'] });
let browser;
try {
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Vite startup timed out')), 30000);
    server.stdout.on('data', (data) => { if (String(data).includes('127.0.0.1')) { clearTimeout(timer); resolve(); } });
    server.on('exit', (code) => { clearTimeout(timer); reject(new Error(`Vite exited ${code}`)); });
  });
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH,
    args: ['--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors: string[] = [];
  const external: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => { if (!request.url().startsWith(base) && !/^(data:|blob:)/.test(request.url())) external.push(request.url()); });
  await page.goto(base);
  await page.waitForSelector('#app[data-ready="true"]', { timeout: 30000 });
  const reset = page.getByRole('button', { name: /重置|reset/i });
  record('visible-reset', await reset.count() === 1 && await reset.isVisible());
  const api = await page.evaluate(async () => {
    const sceneModule = '/src/scene/christmas-scene.ts';
    const photoModule = '/src/photos/defaults.ts';
    const { ChristmasScene } = await import(sceneModule);
    const { loadDefaultPhotos } = await import(photoModule);
    const host = document.createElement('div');
    host.style.cssText = 'width:320px;height:240px'; document.body.append(host);
    const { photos } = await loadDefaultPhotos(function () {});
    const scene = new ChristmasScene(host, photos, function () {});
    cancelAnimationFrame(scene.animationId);
    if (typeof scene.reset !== 'function') { scene.dispose(); host.remove(); return { api: false }; }
    let timestamp = 1000;
    scene.setAutoRotate(false); scene.setLayout('SCATTER');
    for (let i = 0; i < 15; i++) { scene.animate(timestamp += 1000 / 60); cancelAnimationFrame(scene.animationId); }
    const before = scene.progress;
    const textureIds = scene.photos.cards.map(function (card: any) { return card.photo.texture.uuid; }).join();
    scene.subject.rotation.set(0.2, 1.3, 0.1);
    scene.reset();
    const continuous = Math.abs(scene.progress - before) < 1e-12;
    const immediateFeedback = scene.state.layout === 'TREE';
    for (let i = 0; i < 240; i++) { scene.animate(timestamp += 1000 / 60); cancelAnimationFrame(scene.animationId); }
    const result = { api: true, continuous, immediateFeedback,
      settled: scene.progress === 0 && !scene.state.transitioning,
      defaultPose: scene.subject.rotation.toArray().slice(0, 3).every(function (n: number) { return Math.abs(n) < 1e-6; }),
      preservedPreference: scene.state.autoRotate === false,
      preservedAlbum: textureIds === scene.photos.cards.map(function (card: any) { return card.photo.texture.uuid; }).join() };
    for (let i = 0; i < 50; i++) {
      scene.setLayout(i % 2 ? 'SCATTER' : 'TREE');
      scene.animate(timestamp += 1000 / 60); cancelAnimationFrame(scene.animationId);
      scene.reset();
    }
    for (let i = 0; i < 240; i++) { scene.animate(timestamp += 1000 / 60); cancelAnimationFrame(scene.animationId); }
    (result as any).resetStress = scene.progress === 0 && !scene.state.transitioning && scene.photos.cards.length === 12;
    scene.dispose(); host.remove(); return result;
  });
  record('reset-api-and-target', !!api.api && !!api.immediateFeedback);
  record('continuous-midflight-reset', !!api.continuous);
  record('reset-settles-and-restores-pose', !!api.settled && !!api.defaultPose);
  record('reset-preserves-rotation-choice', !!api.preservedPreference);
  record('reset-preserves-album-and-stress', !!api.preservedAlbum && !!(api as any).resetStress);

  const stage = page.locator('.stage');
  function layout() { return page.locator('#app').getAttribute('data-layout'); }
  await stage.click({ position: { x: 100, y: 300 } });
  await page.keyboard.press('Space');
  record('space-toggles-layout', await layout() === 'SCATTER');
  await page.keyboard.press('r');
  record('r-resets-layout', await layout() === 'TREE');
  const initial = await layout();
  await page.evaluate(() => { document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', repeat: true, bubbles: true, cancelable: true })); });
  record('ignore-repeat', await layout() === initial);
  const ignored = await page.evaluate(() => {
    const root = document.querySelector('#app') as HTMLElement;
    const kinds = ['input', 'textarea', 'select', 'contenteditable'];
    let valid = true;
    for (const kind of kinds) {
      const element = document.createElement(kind === 'contenteditable' ? 'div' : kind);
      if (kind === 'contenteditable') element.contentEditable = 'true';
      document.body.append(element); element.focus();
      const before = root.dataset.layout;
      const event = new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true, cancelable: true });
      element.dispatchEvent(event);
      valid &&= before === root.dataset.layout && !event.defaultPrevented;
      element.remove();
    }
    return valid;
  });
  record('ignore-editable-controls', ignored);
  const modifiers = await page.evaluate(() => {
    const root = document.querySelector('#app') as HTMLElement;
    const target = document.querySelector('.stage') as HTMLElement;
    target.focus();
    let valid = true;
    for (const options of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }, { isComposing: true }]) {
      const before = root.dataset.layout;
      const event = new KeyboardEvent('keydown', { code: 'Space', key: ' ', ...options, bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      valid &&= before === root.dataset.layout && !event.defaultPrevented;
    }
    return valid;
  });
  record('ignore-modifiers-and-composition', modifiers);
  const controls = await page.evaluate(() => {
    const button = document.querySelector('#toggle-layout') as HTMLElement;
    button.focus();
    const event = new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true, cancelable: true });
    const before = (document.querySelector('#app') as HTMLElement).dataset.layout;
    button.dispatchEvent(event);
    return before === (document.querySelector('#app') as HTMLElement).dataset.layout && !event.defaultPrevented;
  });
  record('button-space-remains-native', controls);
  await page.getByRole('switch').uncheck();
  await page.locator('button[data-layout="SCATTER"]').click();
  if (await reset.count() === 1) await reset.click();
  record('reset-button-and-state-sync', await layout() === 'TREE' && !(await page.getByRole('switch').isChecked()));
  record('runtime-no-errors-or-external', errors.length === 0 && external.length === 0, JSON.stringify({ errors, external }));
  await page.screenshot({ path: output.replace(/\.json$/, '.png') });
} catch (error) {
  record('probe-exception', false, String(error));
} finally {
  await browser?.close();
  server.kill();
  writeFileSync(output, JSON.stringify({ checks, passed: checks.filter((check) => check.passed).length }, null, 2));
}
