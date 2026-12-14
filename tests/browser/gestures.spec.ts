import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { handSample, closedFistSample, naturalOpenSample, naturalPointSample, pinchApproachSample, pinchAimSample, rotatedHandSample, depthSeparatedSample } from '../helpers/gesture-samples';
import type { HandSample } from '../../src/gesture/types';

const development = `http://127.0.0.1:${process.env.ALBUM_DEVELOPMENT_PORT ?? '5175'}/`;
const ready = async (page: Page, dev = false) => {
  await page.goto(dev ? development : '/');
  await expect(page.locator('#app')).toHaveAttribute('data-ready', 'true', { timeout: 15000 });
};

const mockDelayedWorker = async (page: Page) => page.addInitScript(({ hand }) => {
  (window as any).delayedGestureHand = hand;
  const originalPost = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function (message: any, ...args: any[]) {
    if (message.type === 'init') {
      setTimeout(() => this.dispatchEvent(new MessageEvent('message', { data: {
        type: 'ready', session: message.session, delegate: 'CPU', initializationMs: 0,
      } })), 0);
      return;
    }
    if (message.type === 'frame') {
      const width = message.bitmap.width, height = message.bitmap.height;
      message.bitmap.close();
      const next = (window as any).delayedGestureSequence?.shift();
      if (next) (window as any).delayedGestureHand = next;
      const hands = (window as any).delayedGestureHand ? [structuredClone((window as any).delayedGestureHand)] : [];
      const delay = (window as any).delayedGestureDelayMs ?? 60;
      (window as any).gestureInFlight = ((window as any).gestureInFlight ?? 0) + 1;
      (window as any).gestureMaxInFlight = Math.max((window as any).gestureMaxInFlight ?? 0, (window as any).gestureInFlight);
      setTimeout(() => {
        (window as any).gestureInFlight--;
        this.dispatchEvent(new MessageEvent('message', { data: { type: 'result', result: {
        session: message.session, frame: message.frame, sampledAt: message.sampledAt, width, height, hands,
        inferenceMs: delay, workerReceivedAt: performance.timeOrigin + message.sampledAt,
        workerSentAt: performance.timeOrigin + performance.now(),
      } } })); }, delay);
      return;
    }
    return (originalPost as any).call(this, message, ...args);
  } as typeof Worker.prototype.postMessage;
}, { hand: handSample('UNKNOWN') });

const mockCameraClock = async (page: Page, workerDelayMs = 60) => {
  await page.clock.install();
  await page.addInitScript((delayMs) => {
    (window as any).delayedGestureDelayMs = delayMs;
    const period = 1000 / 30;
    Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
      configurable: true, get() { return Math.floor(performance.now() / period) / 30; },
    });
    HTMLVideoElement.prototype.requestVideoFrameCallback = function (callback) {
      return window.setTimeout(() => callback(performance.now(), {} as VideoFrameCallbackMetadata),
        Math.max(1, period - performance.now() % period + 0.01));
    };
    HTMLVideoElement.prototype.cancelVideoFrameCallback = (id) => window.clearTimeout(id);
    // The virtual camera and worker share the test clock. Software shader
    // compilation must not create a simulated loss of a continuously held hand.
    window.createImageBitmap = (async () => ({ width: 640, height: 480, close() {} })) as typeof createImageBitmap;
  }, workerDelayMs);
};

test.afterEach(async ({ page }, info) => {
  if (info.status === info.expectedStatus || page.isClosed()) return;
  const record = await page.evaluate(async () => {
    const entry = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]');
    if (!entry) return { status: document.querySelector('#gesture-status')?.textContent };
    const { gestures, scene } = await import(entry.src);
    return { gesture: gestures.getDiagnostics(), scene: scene.getDiagnostics() };
  }).catch((error) => ({ error: String(error) }));
  const path = info.outputPath('gesture-diagnostics.json');
  await writeFile(path, JSON.stringify(record, null, 2));
  await info.attach('gesture-diagnostics', { path, contentType: 'application/json' });
});

test('gestures default off; video permission denial has actionable recovery and preserves keyboard use', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).mediaRequests = [];
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      (window as any).mediaRequests.push(constraints);
      throw new DOMException('Permission denied', 'NotAllowedError');
    };
  });
  await ready(page);
  expect(await page.evaluate(() => (window as any).mediaRequests)).toEqual([]);
  await expect(page.locator('#app')).toHaveAttribute('data-gesture-state', 'OFF');
  await page.getByRole('button', { name: '开启手势', exact: true }).click();
  await expect(page.locator('#app')).toHaveAttribute('data-gesture-state', 'ERROR');
  await expect(page.locator('#gesture-status')).toContainText('站点权限');
  const constraints = await page.evaluate(() => (window as any).mediaRequests);
  expect(constraints).toHaveLength(1); expect(constraints[0].audio).toBe(false); expect(constraints[0].video).toBeTruthy();
  await page.locator('canvas').focus(); await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter');
  await expect(page.locator('#app')).toHaveAttribute('data-photo-mode', 'FOCUS');
});

test('cancelled permission requests stop a late stream and never start a worker session', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).mediaRequests = 0;
    navigator.mediaDevices.getUserMedia = () => {
      (window as any).mediaRequests++;
      return new Promise((resolve) => { (window as any).resolveCamera = resolve; });
    };
  });
  await ready(page);
  await page.getByRole('button', { name: '开启手势', exact: true }).click();
  await expect(page.locator('#gesture-status')).toContainText('等待摄像头授权');
  await page.getByRole('button', { name: '取消启动' }).click();
  await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 240;
    canvas.getContext('2d')!.fillRect(0, 0, 320, 240);
    const stream = canvas.captureStream(5);
    (window as any).lateTracks = stream.getTracks();
    (window as any).resolveCamera(stream);
  });
  await expect.poll(() => page.evaluate(() => (window as any).lateTracks.map((track: MediaStreamTrack) => track.readyState))).toEqual(['ended']);
  await expect(page.locator('#app')).toHaveAttribute('data-gesture-state', 'OFF');
  expect(await page.locator('video').evaluate((video: HTMLVideoElement) => video.srcObject)).toBeNull();
  expect(await page.evaluate(() => (window as any).mediaRequests)).toBe(1);
});

for (const dev of [false, true]) {
  test(`local worker runs with fake camera, hides preview, pauses in background and releases tracks (${dev ? 'dev' : 'preview'})`, async ({ page, context }) => {
    await context.grantPermissions(['camera']);
    // This checks model/track lifecycle. Keep software rendering from competing
    // with model startup; visible-window performance has its own measurements.
    await page.setViewportSize({ width: 640, height: 480 });
    const requests: string[] = [], external: string[] = [], errors: string[] = [];
    page.on('request', (request) => {
      requests.push(request.url());
      if (!/^http:\/\/127\.0\.0\.1:/.test(request.url()) && !/^(blob:|data:)/.test(request.url())) external.push(request.url());
    });
    page.on('pageerror', (error) => errors.push(error.message));
    await ready(page, dev);
    await page.getByRole('button', { name: '开启手势', exact: true }).click();
    await expect(page.locator('#app')).toHaveAttribute('data-gesture-state', 'RUNNING', { timeout: 20000 });
    await expect(page.locator('#gesture-video')).toBeVisible();
    await page.evaluate(() => { (window as any).oldTracks = ((document.querySelector('video') as HTMLVideoElement).srcObject as MediaStream).getTracks(); });
    await expect.poll(() => requests.some((url) => url.endsWith('hand_landmarker-float16-v1.task'))).toBe(true);
    await expect.poll(() => requests.some((url) => url.endsWith('.wasm'))).toBe(true);
    if (dev) {
      await expect.poll(() => page.evaluate(async () => {
        const path = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
        const { gestures } = await import(path); return gestures.getDiagnostics().frames;
      }), { timeout: 15000 }).toBeGreaterThan(3);
    }
    await page.getByRole('button', { name: '隐藏预览', exact: true }).click();
    await expect(page.locator('.gesture-preview')).toBeHidden();
    await expect(page.getByRole('button', { name: '关闭手势', exact: true })).toBeVisible();
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(page.locator('#app')).toHaveAttribute('data-gesture-state', 'PAUSED');
    expect(await page.evaluate(() => (window as any).oldTracks.every((track: MediaStreamTrack) => track.readyState === 'ended'))).toBe(true);
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.getByRole('button', { name: '恢复手势', exact: true }).click();
    await expect(page.locator('#app')).toHaveAttribute('data-gesture-state', 'RUNNING', { timeout: 20000 });
    await page.getByRole('button', { name: '关闭手势', exact: true }).click();
    await expect(page.locator('#app')).toHaveAttribute('data-gesture-state', 'OFF');
    expect(external).toEqual([]); expect(errors).toEqual([]);
  });
}

test('missing local model stops the camera and provides a retry instead of a stuck loading state', async ({ page, context }) => {
  await context.grantPermissions(['camera']);
  await page.addInitScript(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await original(constraints); (window as any).cameraTracks = stream.getTracks(); return stream;
    };
  });
  await page.route('**/hand_landmarker-float16-v1.task', (route) => route.abort());
  await ready(page);
  await page.getByRole('button', { name: '开启手势', exact: true }).click();
  await expect(page.locator('#app')).toHaveAttribute('data-gesture-state', 'ERROR', { timeout: 20000 });
  await expect(page.locator('#gesture-status')).toContainText('本地模型');
  await expect(page.getByRole('button', { name: '重试手势' })).toBeVisible();
  expect(await page.evaluate(() => (window as any).cameraTracks.every((track: MediaStreamTrack) => track.readyState === 'ended'))).toBe(true);
});

test('failed ImageBitmap transfer closes the bitmap and every camera track', async ({ page, context }) => {
  await context.grantPermissions(['camera']);
  await page.setViewportSize({ width: 640, height: 480 });
  await page.addInitScript(() => {
    const originalMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await originalMedia(constraints); (window as any).frameErrorTracks = stream.getTracks(); return stream;
    };
    const originalBitmap = window.createImageBitmap.bind(window);
    window.createImageBitmap = (async (...args: any[]) => {
      const bitmap = await (originalBitmap as any)(...args); (window as any).failedBitmap = bitmap; return bitmap;
    }) as typeof createImageBitmap;
    const originalPost = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message: any, ...args: any[]) {
      if (message.type === 'frame') throw new DOMException('Synthetic transfer failure', 'DataCloneError');
      return (originalPost as any).call(this, message, ...args);
    } as typeof Worker.prototype.postMessage;
  });
  await ready(page);
  await page.getByRole('button', { name: '开启手势', exact: true }).click();
  await expect(page.locator('#app')).toHaveAttribute('data-gesture-state', 'ERROR', { timeout: 20000 });
  await expect(page.locator('#gesture-status')).toContainText('摄像头帧读取失败');
  expect(await page.evaluate(() => ({ bitmapWidth: (window as any).failedBitmap.width,
    stopped: (window as any).frameErrorTracks.every((track: MediaStreamTrack) => track.readyState === 'ended') })))
    .toEqual({ bitmapWidth: 0, stopped: true });
});

test('direct pinches open real photos in album order, release continuously and respect manual ownership', async ({ page }) => {
  await ready(page, true);
  await page.getByRole('switch', { name: '缓缓自转' }).uncheck();
  await page.locator('canvas').focus();
  const result = await page.evaluate(async () => {
    const mainPath = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const controllerPath = '/src/gesture/controller.ts', fixturesPath = '/tests/helpers/gesture-samples.ts';
    const { scene, coordinator } = await import(mainPath);
    const { GestureController } = await import(controllerPath);
    const { handSample } = await import(fixturesPath);
    const photoIds = scene.photoIds;
    coordinator.setActive(true);
    const feedback: any[] = [], opened: string[] = [];
    const controller = new GestureController(coordinator, { feedback: (value: any) => feedback.push(value),
      command: (name: string, _at: number, detail: string) => { if (name === 'focus') opened.push(detail); } });
    controller.reset(42);
    let at = performance.now() + 2500, id = 0;
    const send = (pose: string, duration: number) => {
      for (let ms = 0; ms < duration; ms += 50) {
        at += 50; controller.process({ session: 42, frame: ++id, sampledAt: at, width: 640, height: 480,
          hands: [handSample(pose)], inferenceMs: 1, workerReceivedAt: at, workerSentAt: at }, at);
      }
    };
    // The prior settings operation occurred while gestures were off, so it did not claim input.
    send('PINCH', 600); send('PINCH', 3000);
    if (!scene.focusCard) throw new Error(`Gesture focus rejected: ${feedback.at(-1)?.message}`);
    const focus = { id: scene.state.focusId, mode: scene.state.photoMode, animating: scene.state.photoAnimating };
    send('OPEN', 200);
    const released = scene.state.photoMode;
    const currentPosition = scene.focusCard.group.position.clone();
    const continuous = scene.motion.position.distanceTo(currentPosition) < 1e-8;
    // A new manual owner is immune to old gesture release or tracking loss.
    await new Promise<void>((resolve) => {
      const check = () => { if (!scene.state.focusId) resolve(); else requestAnimationFrame(check); }; check();
    });
    send('OPEN', 300); send('PINCH', 400); send('PINCH', 1000);
    const second = scene.state.focusId;
    send('OPEN', 200);
    await new Promise<void>((resolve) => {
      const check = () => { if (!scene.state.focusId) resolve(); else requestAnimationFrame(check); }; check();
    });
    coordinator.manual(at, 'adopt');
    const manualId = photoIds[2];
    scene.focusPhoto(manualId);
    send('OPEN', 1000); controller.tick(at + 1000);
    const manualPreserved = scene.state.focusId === manualId && scene.state.photoMode === 'FOCUS';
    return { photoIds, focus, second, opened, released, continuous, manualPreserved };
  });
  expect(result.focus).toEqual({ id: result.photoIds[0], mode: 'FOCUS', animating: true });
  expect(result.second).toBe(result.photoIds[1]); expect(result.opened).toEqual(result.photoIds.slice(0, 2));
  expect(result.released).toBe('RETURNING'); expect(result.continuous).toBe(true);
  expect(result.manualPreserved).toBe(true);
});

test('completed settings keep keyboard focus without indefinitely blocking gestures or active text editing', async ({ page }) => {
  await ready(page, true);
  for (const selector of ['#glow', '#auto-rotate', '#quality']) {
    await page.locator(selector).focus();
    const gate = await page.evaluate(async () => {
      const path = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
      const { coordinator } = await import(path);
      coordinator.setActive(true);
      const at = performance.now(); coordinator.manual(at, 'end');
      coordinator.observeNeutral(true, at + 2100); coordinator.observeNeutral(true, at + 2400);
      return coordinator.getDiagnostics(at + 2500);
    });
    expect(gate.blocked).toEqual([]); expect(gate.allowed).toBe(true);
    await expect(page.locator(selector)).toBeFocused();
  }
  await page.locator('#glow').press('ArrowRight');
  await expect(page.locator('#glow')).toBeFocused();
  const editing = await page.evaluate(async () => {
    const path = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { coordinator } = await import(path);
    const pause = coordinator.getDiagnostics(performance.now()).manualPauseRemainingMs;
    const input = document.createElement('input'); input.id = 'gesture-text-test'; input.type = 'text';
    document.querySelector('.settings')!.append(input); input.focus();
    const blocked = coordinator.getDiagnostics(performance.now()).blocked;
    input.remove(); return { pause, blocked };
  });
  expect(editing.pause).toBeGreaterThan(1000); expect(editing.blocked).toContain('form');
});

test('tilted direct pinches open a real photo while pointing and image-only overlap stay inert', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  await ready(page, true);
  const result = await page.evaluate(async ({ point, separated, pinch, open }) => {
    const mainPath = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const controllerPath = '/src/gesture/controller.ts';
    const { scene, coordinator } = await import(mainPath);
    const { GestureController } = await import(controllerPath);
    coordinator.setActive(true);
    const controller = new GestureController(coordinator, { feedback() {} });
    controller.reset(43);
    let at = performance.now() + 2500, frame = 0;
    const send = (hand: HandSample, duration: number) => {
      for (let elapsed = 0; elapsed < duration; elapsed += 50) {
        at += 50; controller.process({ session: 43, frame: ++frame, sampledAt: at, width: 640, height: 480,
          hands: [hand], inferenceMs: 1, workerReceivedAt: at, workerSentAt: at }, at);
      }
    };
    send(point, 700);
    const pointing = { pose: controller.getDiagnostics(at).pose, selected: scene.state.selectedId, focused: scene.state.focusId };
    send(separated, 400);
    const rejectedOverlap = scene.state.focusId === null;
    const geometry = controller.getDiagnostics(at).observations.at(-1)?.geometry;
    send(pinch, 300);
    const focused = scene.state.focusId;
    send(open, 200);
    return { firstId: scene.photoIds[0], pointing, rejectedOverlap, geometry, focused, released: scene.state.photoMode };
  }, { point: rotatedHandSample('POINT', 60, 45), separated: depthSeparatedSample(), pinch: rotatedHandSample('PINCH', 60, 45),
    open: rotatedHandSample('OPEN', 60, 45) });
  expect(result.pointing).toEqual({ pose: 'UNKNOWN', selected: null, focused: null });
  expect(result.rejectedOverlap).toBe(true);
  expect(result.geometry?.projectedPinchRatio).toBeLessThan(0.25);
  expect(result.focused).toBe(result.firstId);
  expect(result.released).toBe('RETURNING');
});

test('runtime watchdog accepts delayed synthetic worker results and recovers after a settings change', async ({ page, context }) => {
  await context.grantPermissions(['camera']);
  await mockDelayedWorker(page);
  // Keep software rendering below the 150ms continuity budget. This test checks
  // delayed results and input handover; visible-window performance is separate.
  await page.setViewportSize({ width: 640, height: 480 });
  await ready(page, true);
  await page.selectOption('#quality', 'LOW');
  await page.getByRole('button', { name: '开启手势', exact: true }).click();
  await expect(page.locator('#app')).toHaveAttribute('data-gesture-state', 'RUNNING');
  await expect(page.locator('#app')).toHaveAttribute('data-gesture-tracking', 'TRACKING', { timeout: 10000 });
  await page.evaluate((hand) => { (window as any).delayedGestureHand = hand; }, naturalOpenSample());
  await expect(page.locator('#app')).toHaveAttribute('data-layout', 'SCATTER', { timeout: 15000 });
  await expect(page.locator('#app')).toHaveAttribute('data-transitioning', 'false');
  await expect(page.locator('#gesture-status')).toContainText('张掌平移旋转', { timeout: 10000 });
  await page.evaluate((hand) => { (window as any).delayedGestureHand = hand; }, naturalOpenSample(0.04));
  await expect.poll(() => page.evaluate(async () => {
    const path = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { gestures } = await import(path); return gestures.getDiagnostics().commands.some((command: any) => command.name === 'rotate');
  })).toBe(true);
  await page.getByRole('switch', { name: '缓缓自转' }).uncheck();
  await expect(page.locator('#auto-rotate')).toBeFocused();
  await page.evaluate((hand) => { (window as any).delayedGestureHand = hand; }, handSample('UNKNOWN'));
  await expect.poll(() => page.evaluate(async () => {
    const path = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { gestures } = await import(path); return gestures.getDiagnostics().input.allowed;
  }), { timeout: 10000 }).toBe(true);
  await expect(page.locator('#auto-rotate')).toBeFocused();
  await page.evaluate((hand) => { (window as any).delayedGestureHand = hand; }, handSample('FIST'));
  await expect(page.locator('#app')).toHaveAttribute('data-layout', 'TREE', { timeout: 10000 });
  expect(await page.evaluate(() => (window as any).gestureMaxInFlight)).toBe(1);
  await page.getByRole('button', { name: '关闭手势', exact: true }).click();
  await expect(page.locator('#app')).toHaveAttribute('data-gesture-state', 'OFF');
});

test('24Hz sampling uses fresh 30fps frames without idle waits, frame queues or preview node churn', async ({ page, context }, info) => {
  await context.grantPermissions(['camera']);
  await mockDelayedWorker(page);
  await mockCameraClock(page, 2);
  await page.setViewportSize({ width: 640, height: 480 });
  await ready(page, true);
  await page.getByRole('button', { name: '开启手势', exact: true }).click();
  await expect(page.locator('#app')).toHaveAttribute('data-gesture-state', 'RUNNING');
  await expect(page.locator('.hand-bone')).toHaveCount(6);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  const before = await page.evaluate(async () => {
    const path = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { gestures } = await import(path);
    (window as any).firstBone = document.querySelector('.hand-bone');
    return gestures.getDiagnostics().frames;
  });
  await page.clock.runFor(2000);
  const result = await page.evaluate(async (before) => {
    const path = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { gestures } = await import(path);
    const diagnostics = gestures.getDiagnostics();
    return { framesInTwoSeconds: diagnostics.frames - before, maxInFlight: (window as any).gestureMaxInFlight,
      reusedBone: document.querySelector('.hand-bone') === (window as any).firstBone, stale: diagnostics.stale };
  }, before);
  const evidencePath = info.outputPath('virtual-camera-cadence.json');
  await writeFile(evidencePath, JSON.stringify(result, null, 2));
  await info.attach('virtual-camera-cadence', { path: evidencePath, contentType: 'application/json' });
  expect(result.framesInTwoSeconds).toBeGreaterThanOrEqual(46);
  expect(result.framesInTwoSeconds).toBeLessThanOrEqual(49);
  expect(result.maxInFlight).toBe(1);
  expect(result.reusedBone).toBe(true);
  expect(result.stale).toBe(0);
  await page.getByRole('button', { name: '关闭手势', exact: true }).click();
  const stoppedFrames = await page.evaluate(async () => {
    const path = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { gestures } = await import(path); return gestures.getDiagnostics().frames;
  });
  await page.clock.runFor(500);
  await expect(page.locator('#app')).toHaveAttribute('data-gesture-state', 'OFF');
  expect(await page.evaluate(async () => {
    const path = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { gestures } = await import(path); return gestures.getDiagnostics().frames;
  })).toBe(stoppedFrames);
});

test('runtime repeats open and closed-fist layouts after hand withdrawal without pointing or restarting', async ({ page, context }) => {
  await context.grantPermissions(['camera']);
  await mockDelayedWorker(page);
  await page.setViewportSize({ width: 640, height: 480 });
  await ready(page, true);
  await page.selectOption('#quality', 'LOW');
  await page.getByRole('button', { name: '开启手势', exact: true }).click();
  await expect(page.locator('#app')).toHaveAttribute('data-gesture-tracking', 'TRACKING', { timeout: 10000 });
  const expectAutoRotation = async () => {
    const yaw = () => page.evaluate(async () => {
      const path = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
      const { scene } = await import(path);
      return scene.getDiagnostics().yaw;
    });
    const start = await yaw();
    await expect.poll(yaw).toBeGreaterThan(start + 0.005);
  };
  for (let round = 0; round < 3; round++) {
    await page.evaluate((hand) => { (window as any).delayedGestureHand = hand; }, naturalOpenSample());
    await expect(page.locator('#app')).toHaveAttribute('data-layout', 'SCATTER', { timeout: 10000 });
    await expect(page.locator('#app')).toHaveAttribute('data-transitioning', 'false');
    if (round === 0) {
      await expect(page.locator('#gesture-status')).toContainText('自转中');
      await expectAutoRotation();
    }
    await page.evaluate(() => { (window as any).delayedGestureHand = null; });
    await expect(page.locator('#app')).toHaveAttribute('data-gesture-tracking', 'NO_HAND');
    await page.evaluate((hand) => { (window as any).delayedGestureHand = hand; }, closedFistSample());
    await expect(page.locator('#app')).toHaveAttribute('data-layout', 'TREE', { timeout: 10000 });
    await expect(page.locator('#app')).toHaveAttribute('data-transitioning', 'false');
    await expect(page.locator('#gesture-status')).toContainText('握拳平移旋转树形', { timeout: 10000 });
    if (round === 0) {
      await expect(page.locator('#gesture-status')).toContainText('自转中');
      await expectAutoRotation();
    }
    await page.evaluate(() => { (window as any).delayedGestureHand = null; });
    await expect(page.locator('#app')).toHaveAttribute('data-gesture-tracking', 'NO_HAND');
  }
  const record = await page.evaluate(async () => {
    const path = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { gestures } = await import(path); return gestures.getDiagnostics();
  });
  expect(record.commands.map((command: any) => command.name)).toEqual(Array.from({ length: 3 }, () => ['SCATTER', 'TREE']).flat());
  expect(record.tracking.needsNeutral).toBe(false);
  expect(record.tracking.releaseObserved).toBe(false);
  await page.getByRole('button', { name: '关闭手势', exact: true }).click();
  await expect(page.locator('#app')).toHaveAttribute('data-gesture-state', 'OFF');
});

test('runtime rotates the tree and opens consecutive album photos by pinching without aiming', async ({ page, context }) => {
  // Advancing the complete virtual timeline still renders every animation frame.
  test.setTimeout(120000);
  await context.grantPermissions(['camera']);
  await mockDelayedWorker(page);
  await mockCameraClock(page);
  await page.setViewportSize({ width: 640, height: 480 });
  await ready(page, true);
  await page.selectOption('#quality', 'LOW');
  await page.getByRole('switch', { name: '缓缓自转' }).uncheck();
  await page.getByRole('button', { name: '开启手势', exact: true }).click();
  await expect(page.locator('#app')).toHaveAttribute('data-gesture-state', 'RUNNING');
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  await page.clock.runFor(600);
  await expect(page.locator('#app')).toHaveAttribute('data-gesture-tracking', 'TRACKING', { timeout: 10000 });
  const deliver = async (hand: HandSample, samples = 5) => {
    const frames = await page.evaluate(async (hand) => {
      (window as any).delayedGestureHand = hand;
      const path = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
      const { gestures } = await import(path); return gestures.getDiagnostics().frames;
    }, hand);
    await page.clock.runFor((samples + 2) * 1000 / 15);
    const delivered = await page.evaluate(async () => {
      const path = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
      const { gestures } = await import(path); return gestures.getDiagnostics().frames;
    });
    expect(delivered).toBeGreaterThanOrEqual(frames + samples);
  };
  await deliver(handSample('FIST'), 7);
  await expect(page.locator('#gesture-status')).toContainText('握拳平移旋转树形', { timeout: 10000 });
  const readYaw = () => page.evaluate(async () => {
    const path = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { scene } = await import(path); return scene.getDiagnostics().yaw;
  });
  const before = await readYaw();
  await deliver(handSample('FIST', 'Right', 0.04));
  await expect.poll(async () => Math.abs(await readYaw() - before)).toBeGreaterThan(0.08);
  await expect(page.locator('#app')).toHaveAttribute('data-layout', 'TREE');
  const photoIds = await page.evaluate(async () => {
    const path = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { scene } = await import(path); return scene.photoIds;
  });
  for (const hand of [naturalPointSample(), pinchAimSample()]) {
    await deliver(hand);
    await expect(page.locator('#app')).toHaveAttribute('data-gesture-pose', 'UNKNOWN');
    await expect(page.locator('#app')).toHaveAttribute('data-selected-id', '');
    await expect(page.locator('#app')).toHaveAttribute('data-focus-id', '');
  }
  await expect(page.locator('.gesture-cursor')).toHaveCount(0);
  // Approach samples drive the real controller without a cursor, target or picking stub.
  await page.evaluate((hands) => { (window as any).delayedGestureSequence = hands; }, [
    pinchApproachSample(0.65), pinchApproachSample(0.45), handSample('PINCH'),
  ]);
  await page.clock.runFor(600);
  await expect(page.locator('#app')).toHaveAttribute('data-focus-id', photoIds[0]);
  await expect(page.locator('#app')).toHaveAttribute('data-photo-mode', 'FOCUS');
  await deliver(handSample('PINCH'), 20);
  await expect(page.locator('#app')).toHaveAttribute('data-photo-mode', 'FOCUS');
  const focused = () => page.evaluate(async () => {
    const path = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { gestures } = await import(path);
    return gestures.getDiagnostics().commands.filter((command: any) => command.name === 'focus').map((command: any) => command.detail);
  });
  expect(await focused()).toEqual(photoIds.slice(0, 1));
  await deliver(naturalOpenSample(), 15);
  await expect(page.locator('#app')).toHaveAttribute('data-focus-id', '');
  await expect(page.locator('#gesture-status')).toContainText('松手只归位', { timeout: 10000 });
  await expect(page.locator('#app')).toHaveAttribute('data-layout', 'TREE');
  await deliver(pinchAimSample(0.15), 6);
  await expect(page.locator('#app')).toHaveAttribute('data-focus-id', photoIds[1]);
  await deliver(pinchAimSample(0.15), 20);
  await expect(page.locator('#app')).toHaveAttribute('data-focus-id', photoIds[1]);
  expect(await focused()).toEqual(photoIds.slice(0, 2));
  await deliver(naturalOpenSample(), 15);
  await expect(page.locator('#app')).toHaveAttribute('data-focus-id', '');
  await expect(page.locator('#gesture-status')).toContainText('松手只归位', { timeout: 10000 });
  await page.locator('.gesture-help summary').click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: '保存诊断', exact: true }).click();
  const stream = await (await downloading).createReadStream();
  const chunks = []; for await (const chunk of stream!) chunks.push(chunk);
  const record = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  expect(record.config.version).toBe('p0-2026-12-14.10');
  expect(record.diagnostics.stale).toBe(0);
  expect(record.diagnostics.tracking.lastGesturePhotoId).toBe(photoIds[1]);
  expect(record.diagnostics.tracking.nextPhotoId).toBe(photoIds[2]);
  expect(record.diagnostics.tracking.observations.some((row: any) => row.pinchConsumed)).toBe(true);
  expect(record.diagnostics.tracking.observations.some((row: any) => row.rotationReady)).toBe(true);
  expect(record.diagnostics.commands.filter((command: any) => command.name === 'focus').map((command: any) => command.detail))
    .toEqual(photoIds.slice(0, 2));
  expect(record.diagnostics.tracking.observations.every((row: any) => !('landmarks' in row) && !('tip' in row))).toBe(true);
  await expect(page.locator('#app')).toHaveAttribute('data-layout', 'TREE');
  await deliver(closedFistSample(), 8);
  await expect(page.locator('#gesture-status')).toContainText('握拳平移旋转树形', { timeout: 10000 });
  await deliver(naturalOpenSample(), 28);
  await expect(page.locator('#app')).toHaveAttribute('data-layout', 'SCATTER', { timeout: 10000 });
  await expect(page.locator('#app')).toHaveAttribute('data-transitioning', 'false');
  await deliver(closedFistSample(), 28);
  await expect(page.locator('#app')).toHaveAttribute('data-layout', 'TREE', { timeout: 10000 });
  await expect(page.locator('#app')).toHaveAttribute('data-transitioning', 'false');
  await page.getByRole('button', { name: '关闭手势', exact: true }).click();
  await expect(page.locator('#app')).toHaveAttribute('data-gesture-state', 'OFF');
});

test('GPU initialization failure falls back to a warmed local CPU worker and closes its tracks', async ({ page, context }) => {
  await context.grantPermissions(['camera']);
  await page.route('**/src/gesture/landmarker.worker.ts*', async (route) => {
    const response = await route.fetch();
    const body = `let rejectingGpu = false;
      self.addEventListener('message', (event) => {
        if (event.data.type === 'init') rejectingGpu = event.data.delegate === 'GPU';
      });
      const originalSend = self.postMessage.bind(self);
      self.postMessage = function(message, ...args) {
        if (message.type === 'stage' && message.message.includes('回退 CPU')) rejectingGpu = false;
        return originalSend(message, ...args);
      };
      const originalGetContext = OffscreenCanvas.prototype.getContext;
      OffscreenCanvas.prototype.getContext = function(type, ...args) {
        if (rejectingGpu && type.startsWith('webgl')) throw new Error('Synthetic GPU initialization failure');
        return originalGetContext.call(this, type, ...args);
      };\n` + await response.text();
    await route.fulfill({ response, body });
  });
  await ready(page, true);
  await page.selectOption('#quality', 'LOW');
  await page.getByRole('button', { name: '开启手势', exact: true }).click();
  await expect(page.locator('#app')).toHaveAttribute('data-gesture-state', 'RUNNING', { timeout: 20000 });
  await expect.poll(() => page.evaluate(async () => {
    const path = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { gestures } = await import(path); const record = gestures.getDiagnostics();
    return { delegate: record.delegate, framesReturned: record.timings.length > 2 };
  }), { timeout: 15000 }).toEqual({ delegate: 'CPU', framesReturned: true });
  await page.evaluate(() => { (window as any).fallbackTracks = (document.querySelector('video')!.srcObject as MediaStream).getTracks(); });
  await page.getByRole('button', { name: '关闭手势', exact: true }).click();
  expect(await page.evaluate(() => (window as any).fallbackTracks.every((track: MediaStreamTrack) => track.readyState === 'ended'))).toBe(true);
});

test('a stalled GPU warmup retires that worker and starts CPU while rejecting its late ready message', async ({ page, context }) => {
  await context.grantPermissions(['camera']);
  await page.addInitScript(() => {
    (window as any).requestedDelegates = [];
    const originalPost = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function(message: any, ...args: any[]) {
      if (message.type === 'init') {
        (window as any).requestedDelegates.push(message.delegate);
        if (message.delegate === 'GPU') { (window as any).retiredGpuWorker = { worker: this, session: message.session }; return; }
        setTimeout(() => this.dispatchEvent(new MessageEvent('message', { data: {
          type: 'ready', session: message.session, delegate: 'CPU', initializationMs: 0,
        } })), 0); return;
      }
      if (message.type === 'frame') {
        const width = message.bitmap.width, height = message.bitmap.height; message.bitmap.close();
        this.dispatchEvent(new MessageEvent('message', { data: { type: 'result', result: {
          session: message.session, frame: message.frame, sampledAt: message.sampledAt, width, height, hands: [],
          inferenceMs: 0, workerReceivedAt: performance.timeOrigin + message.sampledAt,
          workerSentAt: performance.timeOrigin + performance.now(),
        } } })); return;
      }
      return (originalPost as any).call(this, message, ...args);
    } as typeof Worker.prototype.postMessage;
  });
  await ready(page, true);
  await page.selectOption('#quality', 'LOW');
  await page.getByRole('button', { name: '开启手势', exact: true }).click();
  await expect(page.locator('#app')).toHaveAttribute('data-gesture-state', 'RUNNING', { timeout: 10000 });
  expect(await page.evaluate(() => (window as any).requestedDelegates)).toEqual(['GPU', 'CPU']);
  const actual = await page.evaluate(async () => {
    const { worker, session } = (window as any).retiredGpuWorker;
    worker.dispatchEvent(new MessageEvent('message', { data: { type: 'ready', session, delegate: 'GPU', initializationMs: 1 } }));
    const path = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { gestures } = await import(path); return gestures.getDiagnostics().delegate;
  });
  expect(actual).toBe('CPU');
  await page.getByRole('button', { name: '关闭手势', exact: true }).click();
  await expect(page.locator('#app')).toHaveAttribute('data-gesture-state', 'OFF');
});

test('rapid camera restarts leave no tracks or active worker after repeated close', async ({ page, context }) => {
  await context.grantPermissions(['camera']);
  await page.setViewportSize({ width: 640, height: 480 });
  await page.addInitScript(() => {
    (window as any).allTracks = [];
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await original(constraints); (window as any).allTracks.push(...stream.getTracks()); return stream;
    };
  });
  await ready(page, true);
  for (let cycle = 0; cycle < 5; cycle++) {
    await page.getByRole('button', { name: '开启手势', exact: true }).click();
    if (cycle % 2) await expect(page.locator('#app')).toHaveAttribute('data-gesture-state', 'RUNNING', { timeout: 20000 });
    await page.locator('#toggle-gesture').click();
    await expect(page.locator('#app')).toHaveAttribute('data-gesture-state', 'OFF');
  }
  await expect.poll(() => page.evaluate(() => (window as any).allTracks.every((track: MediaStreamTrack) => track.readyState === 'ended'))).toBe(true);
  const stopped = await page.evaluate(async () => {
    const path = document.querySelector<HTMLScriptElement>('script[src*="/src/main.ts"]')!.src;
    const { gestures } = await import(path); return gestures.getDiagnostics();
  });
  expect(stopped.state).toBe('OFF'); expect(stopped.busy).toBe(false); expect(stopped.camera).toBeNull();
});
