import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const devUrl = `http://127.0.0.1:${process.env.ALBUM_DEVELOPMENT_PORT ?? '5175'}/`;
const fixture = (name: string) => resolve('tests/fixtures', name);
const standardSet = ['photo10-square.webp', 'photo5-large.jpg', 'photo3-exif6.jpg',
  'photo2-portrait.jpg', 'photo4-alpha.png', 'photo1-landscape.jpg'];

async function ready(page: import('@playwright/test').Page, dev = false) {
  await page.goto(dev ? devUrl : '/');
  await expect(page.locator('#app')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('switch').uncheck();
}

async function imported(page: import('@playwright/test').Page, count: number) {
  await expect(page.locator('#photo-count')).toHaveText(String(count));
  await expect(page.locator('#app')).toHaveAttribute('data-importing', 'false');
}

test('local import sorts naturally, handles EXIF/alpha, upgrades focus and bounds the cache', async ({ page }) => {
  await ready(page, true);
  await page.locator('#photo-files').setInputFiles(standardSet.map(fixture));
  await imported(page, 6);
  const metadata = await page.evaluate(async () => {
    const module = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { scene } = await import(module);
    return scene.photoIds.map((id: string) => {
      const photo = scene.getPhoto(id);
      const pixels = photo.texture.image.getContext('2d').getImageData(0, 0, 1, 1).data;
      return { name: photo.filename, width: photo.width, height: photo.height,
        thumb: [photo.texture.image.width, photo.texture.image.height], corner: Array.from(pixels) };
    });
  });
  expect(metadata.map((photo: any) => photo.name)).toEqual([
    'photo1-landscape.jpg', 'photo2-portrait.jpg', 'photo3-exif6.jpg', 'photo4-alpha.png', 'photo5-large.jpg', 'photo10-square.webp',
  ]);
  expect(metadata[2].width).toBe(800);
  expect(metadata[2].height).toBe(1200);
  // Orientation 6 puts the original lower-left green quadrant at the new top-left.
  expect(metadata[2].corner[1]).toBeGreaterThan(metadata[2].corner[0]);
  expect(metadata[3].corner).toEqual([250, 240, 213, 255]);
  for (const photo of metadata) expect(Math.max(...photo.thumb)).toBeLessThanOrEqual(512);
  // Focus four different sources; the fourth insertion must evict an inactive entry.
  await page.locator('canvas').focus();
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(page.locator('#app')).toHaveAttribute('data-photo-animating', 'false');
    await expect.poll(() => page.evaluate(async () => {
      const module = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
      const { scene, focusTextures } = await import(module);
      const card = scene.focusCard;
      return { upgraded: Boolean(card && card.face.material.map !== card.photo.texture), size: focusTextures.size };
    })).toMatchObject({ upgraded: true });
    await page.keyboard.press('Escape');
    await expect(page.locator('#app')).toHaveAttribute('data-photo-animating', 'false');
    await expect(page.locator('#app')).toHaveAttribute('data-focus-id', '');
    // Return clears selection; explicitly choose the next source using the scene's public order.
    if (i < 3) await page.evaluate(async (index) => {
      const module = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
      const { scene } = await import(module);
      for (let j = 0; j <= index; j++) scene.selectNext(1);
    }, i);
  }
  const cacheSize = await page.evaluate(async () => {
    const module = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    return (await import(module)).focusTextures.size;
  });
  expect(cacheSize).toBeLessThanOrEqual(3);
  await page.evaluate(async () => {
    const module = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { scene } = await import(module); scene.focusPhoto(scene.photoIds[4]);
  });
  await expect.poll(() => page.evaluate(async () => {
    const module = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { scene } = await import(module);
    return scene.focusCard?.face.material.map.image.width;
  })).toBe(2048);
  await expect(page.locator('#app')).toHaveAttribute('data-photo-animating', 'false');
  await page.locator('#quality').selectOption('LOW');
  await expect(page.locator('#quality')).toBeEnabled();
  const low = await page.evaluate(async () => {
    const module = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { scene } = await import(module);
    return { ...scene.getDiagnostics(), thumbWidths: scene.photoIds.map((id: string) => scene.getPhoto(id).texture.image.width) };
  });
  expect(low.photoMode).toBe('FOCUS');
  expect(low.particles).toBe(2500); expect(low.snow).toBe(300);
  expect(low.canvas).toEqual({ width: 960, height: 540 });
  expect(low.thumbWidths.every((width: number) => width <= 256)).toBe(true);
  await expect(page.locator('#focus-caption, #focus-title, #focus-counter')).toHaveCount(0);
  await page.mouse.click(70, 350);
  await expect(page.locator('#app')).toHaveAttribute('data-focus-id', '');
  await expect(page.locator('#app')).toHaveAttribute('data-photo-animating', 'false');
  await page.locator('#restore-examples').click();
  await imported(page, 12);
});

test('invalid, cancelled and over-limit imports preserve an operable album', async ({ page }) => {
  const external: string[] = [];
  const origin = `http://127.0.0.1:${process.env.ALBUM_PREVIEW_PORT ?? '4175'}/`;
  await page.route('**/*', async (route) => {
    if (!route.request().url().startsWith(origin) && !/^(data:|blob:)/.test(route.request().url())) {
      external.push(route.request().url()); await route.abort();
    } else await route.continue();
  });
  await ready(page);
  await page.locator('#photo-files').setInputFiles(['broken.jpg', 'unsupported.gif', 'animated.webp', 'animated.png'].map(fixture));
  await expect(page.locator('#app')).toHaveAttribute('data-importing', 'false');
  await expect(page.locator('#photo-count')).toHaveText('12');
  await expect(page.locator('#import-summary')).toContainText('没有有效照片');
  await expect(page.locator('#import-failures li')).toHaveCount(4);
  const small = readFileSync(fixture('photo1-landscape.jpg'));
  const files = Array.from({ length: 28 }, (_, i) => ({ name: `photo${28 - i}.jpg`, mimeType: 'image/jpeg', buffer: small }));
  files.push({ name: 'photo0.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('corrupt') });
  await page.locator('#photo-files').setInputFiles(files);
  await imported(page, 24);
  await expect(page.locator('#import-summary')).toContainText('跳过 4 个文件');
  await expect(page.locator('#import-failures li')).toHaveCount(1);
  await page.locator('#quality').selectOption('LOW');
  await expect(page.locator('#quality')).toBeEnabled();
  await expect(page.locator('#photo-count')).toHaveText('24');
  await page.locator('canvas').focus();
  const ids = new Set();
  for (let i = 0; i < 24; i++) {
    await page.keyboard.press('ArrowRight');
    ids.add(await page.locator('#app').getAttribute('data-selected-id'));
  }
  expect(ids.size).toBe(24);
  await page.keyboard.press('Enter');
  await expect(page.locator('#app')).toHaveAttribute('data-photo-mode', 'FOCUS');
  await page.keyboard.press('Escape');
  await expect(page.locator('#app')).toHaveAttribute('data-photo-animating', 'false');
  await page.locator('#photo-files').setInputFiles([]);
  await expect(page.locator('#photo-count')).toHaveText('24');
  const large = readFileSync(fixture('photo5-large.jpg'));
  await page.locator('#photo-files').setInputFiles(Array.from({ length: 24 }, (_, i) => ({
    name: `large${i}.jpg`, mimeType: 'image/jpeg', buffer: large,
  })));
  await page.locator('#cancel-import').click();
  await expect(page.locator('#app')).toHaveAttribute('data-importing', 'false');
  await expect(page.locator('#photo-count')).toHaveText('24');
  await expect(page.locator('#notice-message')).toContainText('已取消导入');
  await page.locator('#restore-examples').click();
  await imported(page, 12);
  await page.reload();
  // Reload creates a fresh renderer; software shader compilation can exceed
  // the ordinary 5s interaction assertion without an application error.
  await expect(page.locator('#app')).toHaveAttribute('data-ready', 'true', { timeout: 15000 });
  await expect(page.locator('#photo-count')).toHaveText('12');
  expect(external).toEqual([]);
});

test('repeated replacement releases old GPU resources and cancels focused references', async ({ page }) => {
  await ready(page, true);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const memories: { geometries: number; textures: number }[] = [];
  for (let cycle = 0; cycle < 5; cycle++) {
    await page.locator('#photo-files').setInputFiles(standardSet.map(fixture));
    await imported(page, 6);
    await page.locator('canvas').focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(page.locator('#app')).toHaveAttribute('data-photo-mode', 'FOCUS');
    // Replace during focus animation, without waiting for it to finish.
    await page.locator('#restore-examples').click();
    await imported(page, 12);
    await expect(page.locator('#app')).toHaveAttribute('data-focus-id', '');
    await expect(page.locator('#app')).toHaveAttribute('data-selected-id', '');
    const memory = await page.evaluate(async () => {
      const module = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
      const { scene } = await import(module);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return scene.getDiagnostics().memory;
    });
    memories.push(memory);
  }
  expect(memories.at(-1)!.geometries).toBeLessThanOrEqual(memories[1].geometries);
  expect(memories.at(-1)!.textures).toBeLessThanOrEqual(memories[1].textures + 1);
  expect(errors).toEqual([]);
});

test('missing defaults allow local import, and context loss offers a recovery action', async ({ page }) => {
  await page.route('**/photos/*.jpg', (route) => route.abort());
  await page.goto('/');
  await expect(page.locator('#app')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#photo-count')).toHaveText('0');
  await page.locator('#photo-files').setInputFiles(fixture('photo2-portrait.jpg'));
  await imported(page, 1);
  await page.evaluate(() => {
    const gl = document.querySelector('canvas')!.getContext('webgl2')!;
    gl.getExtension('WEBGL_lose_context')!.loseContext();
  });
  await expect(page.locator('#graphics-recovery')).toBeVisible();
  await expect(page.getByRole('button', { name: '刷新恢复' })).toBeVisible();
});

test('unavailable WebGL2 shows a readable requirement and retry action', async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type: string, ...args: any[]) {
      if (type === 'webgl2') return null;
      return original.call(this, type as any, ...args);
    } as typeof original;
  });
  await page.goto('/');
  await expect(page.locator('#loading-message')).toContainText('WebGL2');
  await expect(page.getByRole('button', { name: '刷新重试' })).toBeVisible();
  await expect(page.locator('#app')).not.toHaveAttribute('data-ready', 'true');
});
