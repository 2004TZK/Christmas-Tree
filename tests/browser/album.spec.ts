import { expect, test } from '@playwright/test';

test('production artifact loads offline, shares control state, reverses transitions and resizes', async ({ page }) => {
  const base = `http://127.0.0.1:${process.env.ALBUM_PREVIEW_PORT ?? '4175'}/`;
  const errors: string[] = [];
  const external: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
  await page.route('**/*', async (route) => {
    if (!route.request().url().startsWith(base) && !/^(data:|blob:)/.test(route.request().url())) {
      external.push(route.request().url());
      await route.abort();
    } else await route.continue();
  });
  await page.goto('/');
  await expect(page.locator('#app')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#photo-count')).toHaveText('12');
  await expect(page.locator('canvas')).toHaveCount(1);
  await page.getByRole('switch', { name: '缓缓自转' }).uncheck();
  for (let cycle = 0; cycle < 10; cycle++) {
    await page.locator('button[data-layout="SCATTER"]').click();
    await page.locator('button[data-layout="TREE"]').click();
  }
  await expect(page.locator('#app')).toHaveAttribute('data-transitioning', 'false');
  await expect(page.locator('#app')).toHaveAttribute('data-layout', 'TREE');
  await expect(page.getByRole('switch')).not.toBeChecked();
  await page.locator('#toggle-layout').click();
  await expect(page.locator('#layout-status')).toHaveText('星光散落', { timeout: 15000 });
  await expect(page.locator('button[data-layout="SCATTER"]')).toHaveAttribute('aria-pressed', 'true');
  for (const value of ['0', '1.5']) {
    await page.locator('#glow').evaluate((element: HTMLInputElement, next) => {
      element.value = next; element.dispatchEvent(new Event('input', { bubbles: true }));
    }, value);
    await expect(page.locator('#glow-value')).toHaveText(`${Number(value) * 100}%`);
  }
  for (const viewport of [{ width: 1280, height: 720 }, { width: 1920, height: 1080 }]) {
    await page.setViewportSize(viewport);
    await expect.poll(() => page.evaluate(() => ({ width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight }))).toEqual(viewport);
    await expect.poll(() => page.locator('canvas').evaluate((canvas: HTMLCanvasElement) => ({ width: canvas.width, height: canvas.height }))).toEqual(viewport);
  }
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});

test('scene lifecycle preserves animation continuity, rotation preference and independent snow', async ({ page }) => {
  await page.goto(`http://127.0.0.1:${process.env.ALBUM_DEVELOPMENT_PORT ?? '5175'}/`);
  await expect(page.locator('#app')).toHaveAttribute('data-ready', 'true');
  const result = await page.evaluate(async () => {
    const sceneModule = '/src/scene/christmas-scene.ts';
    const photoModule = '/src/photos/defaults.ts';
    const { ChristmasScene } = await import(sceneModule);
    const { loadDefaultPhotos } = await import(photoModule);
    const target = document.createElement('div');
    target.style.cssText = 'width:320px;height:240px';
    document.body.append(target);
    const { photos } = await loadDefaultPhotos(() => {});
    const scene = new ChristmasScene(target, photos, () => {});
    cancelAnimationFrame(scene.animationId);
    let timestamp = 1000;
    const frame = () => { scene.animate(timestamp += 1000 / 60); cancelAnimationFrame(scene.animationId); };
    scene.setAutoRotate(false);
    const initialAngle = scene.subject.rotation.y;
    scene.setLayout('SCATTER');
    for (let i = 0; i < 20; i++) frame();
    const before = [scene.progress, scene.velocity];
    scene.setLayout('TREE');
    const continuous = scene.progress === before[0] && scene.velocity === before[1];
    for (let i = 0; i < 150; i++) frame();
    const settled = scene.progress === 0 && !scene.state.transitioning;
    const rotationOff = scene.subject.rotation.y === initialAngle;
    scene.setAutoRotate(true);
    scene.setDragging(true);
    frame();
    const paused = scene.subject.rotation.y === initialAngle;
    scene.setDragging(false);
    for (let i = 0; i < 26; i++) { scene.animate(timestamp += 50); cancelAnimationFrame(scene.animationId); }
    const resumed = scene.subject.rotation.y > initialAngle;
    const snowIndependent = scene.snow.points.parent === scene.scene;
    const time = scene.time;
    scene.previousTime = 1;
    scene.animate(10000000);
    cancelAnimationFrame(scene.animationId);
    const boundedDelta = scene.time - time <= 0.050001;
    scene.onVisibilityChange();
    cancelAnimationFrame(scene.animationId);
    const visibilityReset = scene.previousTime === 0;
    // Fifteen foreground FPS must not stretch a 0.65-second interaction to seconds.
    scene.previousTime = timestamp;
    scene.setLayout('SCATTER');
    for (let i = 0; i < 24; i++) { scene.animate(timestamp += 1000 / 15); cancelAnimationFrame(scene.animationId); }
    const lowFpsLayout = !scene.state.transitioning && scene.progress === 1;
    scene.focusPhoto(scene.photoIds[0]);
    for (let i = 0; i < 11; i++) { scene.animate(timestamp += 1000 / 15); cancelAnimationFrame(scene.animationId); }
    const lowFpsFocus = !scene.state.photoAnimating && scene.state.photoMode === 'FOCUS';
    const focusedCard = scene.focusCard.group;
    const fixedPose = focusedCard.matrixWorld.clone();
    const focusYaw = scene.subject.rotation.y;
    frame();
    const rotatingBehindPhoto = scene.subject.rotation.y > focusYaw && focusedCard.matrixWorld.equals(fixedPose);
    scene.setAutoRotate(false);
    const stoppedYaw = scene.subject.rotation.y;
    frame();
    const focusRespectsSwitch = scene.subject.rotation.y === stoppedYaw;
    scene.setAutoRotate(true);
    scene.returnPhoto();
    for (let i = 0; i < 11; i++) { scene.animate(timestamp += 1000 / 15); cancelAnimationFrame(scene.animationId); }
    const returnYaw = scene.subject.rotation.y;
    frame();
    const continuousReturn = returnYaw > stoppedYaw && scene.subject.rotation.y > returnYaw
      && focusedCard.parent === scene.photos.group;
    const lowFpsReturn = !scene.state.photoAnimating && !scene.state.focusId;
    scene.dispose();
    const disposed = target.querySelector('canvas') === null;
    target.remove();
    return { continuous, settled, rotationOff, paused, resumed, snowIndependent, boundedDelta, visibilityReset,
      lowFpsLayout, lowFpsFocus, rotatingBehindPhoto, focusRespectsSwitch, continuousReturn, lowFpsReturn, disposed };
  });
  for (const [name, passed] of Object.entries(result)) expect(passed, name).toBe(true);
});
