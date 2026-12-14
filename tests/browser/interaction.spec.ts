import { expect, test } from '@playwright/test';
import catalog from '../../src/photos/catalog.json' with { type: 'json' };

const devUrl = `http://127.0.0.1:${process.env.ALBUM_DEVELOPMENT_PORT ?? '5175'}/`;

async function ready(page: import('@playwright/test').Page, development = false) {
  await page.goto(development ? devUrl : '/');
  await expect(page.locator('#app')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('switch', { name: '缓缓自转' }).uncheck();
  await page.locator('canvas').focus();
}

async function settled(page: import('@playwright/test').Page) {
  await expect(page.locator('#app')).toHaveAttribute('data-photo-animating', 'false');
}

test('keyboard focus is stable, bounded, switchable, and resets from any animation', async ({ page }) => {
  await ready(page);
  await page.keyboard.press('Enter');
  await expect(page.locator('#app')).toHaveAttribute('data-photo-mode', 'BROWSE');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#app')).toHaveAttribute('data-photo-mode', 'HOVER');
  await page.keyboard.press('Enter');
  await expect(page.locator('#app')).toHaveAttribute('data-photo-mode', 'FOCUS');
  await settled(page);
  const focused = await page.locator('#app').getAttribute('data-focus-id');
  await expect(page.locator('#app')).toHaveAttribute('data-focus-id', catalog[0].id);
  await expect(page.locator('#focus-caption')).toHaveCount(0);
  await expect(page.locator('#toggle-layout')).toBeDisabled();
  await page.keyboard.press('Space');
  await page.mouse.wheel(0, -2000);
  await expect(page.locator('#app')).toHaveAttribute('data-layout', 'TREE');
  await expect(page.locator('#app')).toHaveAttribute('data-focus-id', focused!);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#app')).toHaveAttribute('data-focus-id', catalog[1].id);
  await settled(page);
  await page.keyboard.press('Escape');
  await settled(page);
  await expect(page.locator('#app')).toHaveAttribute('data-photo-mode', 'BROWSE');
  await expect(page.getByRole('switch')).not.toBeChecked();
  // Reset interrupts both focus and layout motion without delayed reopening.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.keyboard.press('r');
  await settled(page);
  await expect(page.locator('#app')).toHaveAttribute('data-focus-id', '');
  await page.keyboard.press('Space');
  await page.keyboard.press('r');
  await expect(page.locator('#app')).toHaveAttribute('data-layout', 'TREE');
  await expect(page.locator('#app')).toHaveAttribute('data-transitioning', 'false');
});

test('real photo picking distinguishes clicks from drags, backs and occlusion', async ({ page }) => {
  await ready(page, true);
  const point = await page.evaluate(async () => {
    const module = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { scene } = await import(module);
    scene.scene.updateMatrixWorld(true);
    for (const card of scene.photos.cards) {
      const p = card.group.position.clone();
      card.face.getWorldPosition(p);
      p.project(scene.camera);
      const x = (p.x + 1) / 2 * innerWidth;
      const y = (1 - p.y) / 2 * innerHeight;
      if (scene.pickPhoto(x, y) === card.id) return { id: card.id, x, y };
    }
    throw new Error('No visible photo could be picked');
  });
  await page.mouse.move(point.x, point.y);
  await expect(page.locator('#app')).toHaveAttribute('data-selected-id', point.id);
  await page.mouse.down();
  await page.mouse.move(point.x + 55, point.y + 20, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('#app')).toHaveAttribute('data-focus-id', '');
  const drag = await page.evaluate(async () => {
    const module = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { scene } = await import(module); return scene.getDiagnostics();
  });
  expect(drag.yaw).toBeGreaterThan(0.1);
  expect(drag.dragging).toBe(false);
  // Mouse capture and blur cleanup; the next movement must not keep rotating.
  await page.mouse.move(200, 220); await page.mouse.down();
  await page.mouse.move(240, 260);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.mouse.up();
  await page.mouse.wheel(0, 100000);
  for (let i = 0; i < 20; i++) await page.mouse.wheel(0, 1000);
  const beforePanel = await page.evaluate(async () => {
    const module = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { scene } = await import(module); return scene.getDiagnostics();
  });
  expect(beforePanel.zoom).toBeLessThanOrEqual(1.6);
  expect(beforePanel.pitch).toBeLessThanOrEqual(0.55);
  await page.locator('#glow').click();
  const afterPanel = await page.evaluate(async () => {
    const module = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { scene } = await import(module); return scene.getDiagnostics();
  });
  expect(afterPanel.yaw).toBe(beforePanel.yaw);
  expect(afterPanel.zoom).toBe(beforePanel.zoom);
  await page.getByRole('button', { name: '重置场景' }).click();
  await expect.poll(async () => page.evaluate(async () => {
    const module = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { scene } = await import(module); return scene.getDiagnostics().zoom;
  })).toBe(1);
  const pickChecks = await page.evaluate(async () => {
    const module = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { scene } = await import(module);
    scene.scene.updateMatrixWorld(true);
    let visible;
    for (const card of scene.photos.cards) {
      const p = card.group.position.clone(); card.face.getWorldPosition(p); p.project(scene.camera);
      const x = (p.x + 1) / 2 * innerWidth, y = (1 - p.y) / 2 * innerHeight;
      if (scene.pickPhoto(x, y) === card.id) visible = { id: card.id, x, y };
    }
    return { visible };
  });
  expect(pickChecks.visible).toBeTruthy();
  const occlusion = await page.evaluate(async ({ id, x, y }) => {
    const module = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { scene } = await import(module);
    // A photo's back is selectable and blocks the photo behind it.
    const visible = scene.photos.cards.find((card: any) => card.id === id);
    const blocker = scene.photos.cards.find((card: any) => card.id !== id);
    const position = blocker.group.position.clone();
    const rotation = blocker.group.quaternion.clone();
    const scale = blocker.group.scale.clone();
    scene.rayAt(x, y);
    const center = visible.face.getWorldPosition(position.clone());
    const world = scene.raycaster.ray.at(scene.camera.position.distanceTo(center) - 1, center.clone());
    scene.photos.group.worldToLocal(world);
    blocker.group.position.copy(world);
    blocker.group.rotation.set(0, Math.PI, 0);
    blocker.group.scale.setScalar(3);
    const picked = scene.pickPhoto(x, y);
    blocker.group.position.copy(position);
    blocker.group.quaternion.copy(rotation);
    blocker.group.scale.copy(scale);
    return { picked, blockerId: blocker.id };
  }, pickChecks.visible!);
  expect(occlusion.picked).toBe(occlusion.blockerId);
  await page.mouse.click(pickChecks.visible!.x, pickChecks.visible!.y);
  await expect(page.locator('#app')).toHaveAttribute('data-focus-id', pickChecks.visible!.id);
  await settled(page);
  await page.mouse.click(80, 250);
  await settled(page);
  await expect(page.locator('#app')).toHaveAttribute('data-focus-id', '');
});

test('shortcuts respect controls and repetition; panel/fullscreen preserve a focused photo', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', repeat: true, bubbles: true })));
  await expect(page.locator('#app')).toHaveAttribute('data-layout', 'TREE');
  await page.locator('#glow').focus();
  await page.keyboard.press('Space');
  await expect(page.locator('#app')).toHaveAttribute('data-layout', 'TREE');
  await page.locator('canvas').focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await settled(page);
  await expect(page.locator('#app')).toHaveAttribute('data-focus-id', catalog[catalog.length - 1].id);
  await page.keyboard.press('h');
  await expect(page.getByRole('complementary')).toBeHidden();
  await expect(page.getByRole('button', { name: '显示设置面板' })).toBeVisible();
  await page.setViewportSize({ width: 1920, height: 1080 });
  await expect(page.locator('#app')).toHaveAttribute('data-photo-mode', 'FOCUS');
  await page.getByRole('button', { name: '进入全屏' }).click();
  await expect(page.getByRole('button', { name: '退出全屏' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '退出全屏' }).click();
  await page.locator('canvas').focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('#app')).toHaveAttribute('data-photo-mode', 'BROWSE');
  await settled(page);
  await page.getByRole('button', { name: '显示设置面板' }).click();
  await expect(page.getByRole('complementary')).toBeVisible();
});

test('focus freezes the entry view, returns to the current anchor, and clears cancelled drags', async ({ page }) => {
  await ready(page, true);
  await page.mouse.move(280, 260); await page.mouse.down();
  await page.mouse.move(330, 280, { steps: 5 }); await page.mouse.up();
  await page.mouse.wheel(0, 90);
  await page.keyboard.press('Space');
  await expect(page.locator('#app')).toHaveAttribute('data-transitioning', 'false');
  const readView = () => page.evaluate(async () => {
    const module = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { scene } = await import(module);
    const { yaw, pitch, zoom, layout, autoRotate } = scene.getDiagnostics();
    return { yaw, pitch, zoom, layout, autoRotate };
  });
  const entry = await readView();
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter'); await settled(page);
  await page.mouse.move(300, 260); await page.mouse.down();
  await page.mouse.move(380, 310, { steps: 5 }); await page.mouse.up();
  await page.mouse.wheel(0, -1000); await page.keyboard.press('Space');
  expect(await readView()).toEqual(entry);
  const id = await page.locator('#app').getAttribute('data-focus-id');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#app')).not.toHaveAttribute('data-focus-id', id!);
  await settled(page);
  const nextId = await page.locator('#app').getAttribute('data-focus-id');
  await page.keyboard.press('Escape'); await settled(page);
  expect(await readView()).toEqual(entry);
  const returned = await page.evaluate(async (photoId) => {
    const module = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { scene } = await import(module);
    const card = scene.photos.cards.find((item: any) => item.id === photoId);
    return { parent: card.group.parent === scene.photos.group,
      anchorDistance: card.group.position.distanceTo(card.anchor.scatter), scale: card.group.scale.toArray() };
  }, nextId);
  expect(returned.parent).toBe(true);
  expect(returned.anchorDistance).toBeLessThanOrEqual(0.041);
  expect(returned.scale).toEqual([1, 1, 1]);
  // Captured pointers must end even when the physical mouse is released outside the canvas.
  await page.mouse.move(300, 260); await page.mouse.down(); await page.mouse.move(-20, 280);
  await page.mouse.up();
  const outsideRelease = await readView();
  await page.mouse.move(300, 260);
  expect(await readView()).toEqual(outsideRelease);
  await page.mouse.move(300, 260); await page.mouse.down(); await page.mouse.move(340, 280);
  await page.locator('canvas').dispatchEvent('pointercancel', { pointerId: 1 });
  const afterCancel = await readView();
  await page.mouse.move(420, 300); await page.mouse.up();
  expect(await readView()).toEqual(afterCancel);
  const background = await page.evaluate(async () => {
    const module = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { scene } = await import(module);
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    const result = { deltaReset: scene.previousTime === 0, dragging: scene.getDiagnostics().dragging };
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    document.dispatchEvent(new Event('visibilitychange'));
    return result;
  });
  expect(background).toEqual({ deltaReset: true, dragging: false });
  await expect(page.getByRole('switch')).not.toBeChecked();
});
