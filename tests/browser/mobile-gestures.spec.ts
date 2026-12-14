import { expect, test, type Page } from '@playwright/test';
import { handSample, type SamplePose } from '../helpers/gesture-samples';

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

async function enable(page: Page) {
  await page.locator('#gestureMenu').click();
  await expect(page.locator('#enableGesture')).toBeEnabled();
  await page.locator('#enableGesture').click();
}

// A synthetic stream exercises the real video element without using a physical camera.
async function camera(page: Page) {
  await page.addInitScript(() => {
    const state = window as any;
    state.tracks = [];
    navigator.mediaDevices.getUserMedia = async constraints => {
      state.constraints = constraints;
      const canvas = document.createElement('canvas');
      canvas.width = 640; canvas.height = 480;
      const c = canvas.getContext('2d')!;
      const stream = canvas.captureStream(20);
      const track = stream.getVideoTracks()[0];
      state.tracks.push(track);
      const timer = setInterval(() => {
        if (track.readyState === 'ended') clearInterval(timer);
        else c.fillRect(0, 0, 640, 480);
      }, 45);
      return stream;
    };
  });
}

async function stopped(page: Page) {
  await expect.poll(() => page.evaluate(() => (window as any).tracks.map((t: MediaStreamTrack) => t.readyState)))
    .toEqual(['ended']);
  await expect(page.locator('#cameraPreview')).toBeHidden();
}

test('mobile insecure link and denied camera leave the album usable', async ({ page }) => {
  await page.addInitScript(() => {
    if (location.search.includes('insecure')) Object.defineProperty(window, 'isSecureContext', { value: false });
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Denied', 'NotAllowedError'); };
  });
  await page.goto('/?renderer=2d&insecure');
  await page.locator('#gestureMenu').click();
  await expect(page.locator('#gestureSupport')).toContainText('HTTPS');
  await expect(page.locator('#enableGesture')).toBeDisabled();
  await page.locator('#cancelGesture').click();
  await page.goto('/?renderer=2d');
  await enable(page);
  await expect(page.locator('#gesture-status')).toContainText('未获得摄像头权限');
  await expect(page.locator('#cameraPreview')).toBeHidden();
  await page.locator('#demo').click();
  await expect(page.locator('#layout')).toBeVisible();
});

test('real mobile worker starts only on consent and releases the camera on background', async ({ page }) => {
  await camera(page);
  const paths: string[] = [];
  page.on('request', r => paths.push(new URL(r.url()).pathname));
  await page.goto('/?renderer=2d');
  await page.locator('#gestureMenu').click();
  await expect(page.locator('#enableGesture')).toBeEnabled();
  expect(paths.some(path => /landmarker|\.wasm/.test(path))).toBe(false);
  expect(await page.evaluate(() => (window as any).tracks.length)).toBe(0);
  await page.locator('#enableGesture').click();
  await expect(page.locator('#app')).toHaveAttribute('data-gesture-state', 'RUNNING', {timeout: 25000});
  await expect(page.locator('#app')).toHaveAttribute('data-gesture-pose', 'UNKNOWN');
  expect(paths.some(path => path.endsWith('.task'))).toBe(true);
  expect(paths.some(path => path.endsWith('.wasm'))).toBe(true);
  expect(await page.evaluate(() => (window as any).constraints)).toMatchObject({
    audio: false, video: { facingMode: 'user', frameRate: { max: 20 } },
  });
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', {value: true, configurable: true});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await stopped(page);
  await expect(page.locator('#app')).toHaveAttribute('data-gesture-state', 'PAUSED');
});

async function syntheticHands(page: Page) {
  await camera(page);
  await page.addInitScript(hand => {
    const state = window as any;
    state.hand = hand;
    Worker.prototype.postMessage = function (message: any) {
      const {session, frame, sampledAt, bitmap} = message;
      const send = (data: unknown) => this.dispatchEvent(new MessageEvent('message', {data}));
      if (message.type === 'init') {
        state.init = message;
        setTimeout(() => send({type: 'ready', session, delegate: 'CPU', initializationMs: 0}), 0);
      } else if (message.type === 'frame') {
        const {width, height} = bitmap;
        state.width = width;
        bitmap.close();
        setTimeout(() => send({type: 'result', result: {
          frame, session, sampledAt, width, height, hands: [state.hand], inferenceMs: 5,
          workerReceivedAt: performance.timeOrigin + sampledAt, workerSentAt: performance.timeOrigin + performance.now(),
        }}), 5);
      }
    };
  }, handSample('OPEN'));
  return (name: SamplePose, offset = 0) =>
    page.evaluate(hand => { (window as any).hand = hand; }, handSample(name, 'Right', offset));
}

test('3D hand translation turns the tree and editing stops the camera', async ({page}) => {
  const pose = await syntheticHands(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    // Observe the particle transform without reading any camera or album pixels.
    const draw = WebGL2RenderingContext.prototype.drawArrays;
    WebGL2RenderingContext.prototype.drawArrays = function(mode, first, count) {
      if (mode === this.POINTS && count >= 900) {
        const program = this.getParameter(this.CURRENT_PROGRAM);
        const matrix = this.getUniformLocation(program, 'modelViewMatrix');
        if (matrix) (window as any).yawComponent = this.getUniform(program, matrix)[8];
      }
      draw.call(this, mode, first, count);
    };
  });
  await page.goto('/');
  await expect(page.locator('#app')).toHaveAttribute('data-renderer','3d');
  await pose('FIST');
  await enable(page);
  await expect(page.locator('#gesture-status')).toContainText('握拳平移旋转', { timeout: 12000 });
  const yaw = () => page.evaluate(() => (window as any).yawComponent);
  const initial = await yaw();
  await pose('FIST', 0.06);
  await expect.poll(async () => Math.abs(await yaw() - initial)).toBeGreaterThan(0.05);
  await pose('OPEN');
  await expect(page.locator('#gesture-status')).toContainText('张掌平移旋转', { timeout: 12000 });
  const picker = page.waitForEvent('filechooser');
  await page.locator('#make').click();
  await (await picker).setFiles([]);
  await stopped(page);
  await expect(page.locator('#editor')).toBeVisible();
});

test('open, fist, consecutive pinches and touch takeover use the mobile album', async ({ page }) => {
  const pose = await syntheticHands(page);
  await page.goto('/?renderer=2d');
  await page.locator('#demo').click();
  await expect(page.locator('#layout')).toBeVisible();
  await enable(page);
  await expect(page.locator('#layout')).toHaveText('聚合');
  expect(await page.evaluate(() => (window as any).init)).toMatchObject({delegate: 'CPU', singleHand: true});
  expect(await page.evaluate(() => (window as any).width)).toBe(360);
  await pose('FIST');
  await expect(page.locator('#layout')).toHaveText('散开');
  await pose('PINCH');
  await expect(page.locator('#viewer img')).toHaveAttribute('alt', '照片 1/12');
  await pose('OPEN');
  await expect(page.locator('#focus')).toBeHidden();
  await expect(page.locator('#layout')).toHaveText('散开');
  await pose('PINCH');
  await expect(page.locator('#viewer img')).toHaveAttribute('alt', '照片 2/12');
  await page.locator('#next').tap();
  await pose('OPEN');
  await expect(page.locator('#viewer img')).toHaveAttribute('alt', '照片 3/12');
  await page.locator('#return').tap();
  await page.locator('#gestureMenu').click();
  await stopped(page);
});
