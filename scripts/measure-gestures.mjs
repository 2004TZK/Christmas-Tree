import { chromium } from '@playwright/test';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';

const chrome = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const url = process.env.ALBUM_GESTURE_URL ?? 'http://127.0.0.1:5173/';
const full = process.argv.includes('--full');
const browser = await chromium.launch({ ...(existsSync(chrome) ? { executablePath: chrome } : {}), headless: false,
  args: ['--start-maximized'] });
const output = { recordedAt: new Date().toISOString(), url, mode: 'visible-window-real-camera', full,
  limitation: 'rAF intervals estimate foreground rendering. Visible latency, gesture accuracy, unintended actions and recordings require separate human evidence.', runs: [] };
const directory = 'docs/手势测试';
const path = `${directory}/性能-${new Date().toISOString().replaceAll(':', '-')}.json`;
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto(url); await page.waitForSelector('#app[data-ready="true"]');
  const entry = await page.locator('script[src*="/src/main.ts"]').getAttribute('src');
  if (!entry) throw new Error('请连接 npm run dev 的开发地址，以便采集完整诊断数据。');
  await page.evaluate(() => {
    window.gestureMeasurementTracks = [];
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await original(constraints); window.gestureMeasurementTracks.push(...stream.getTracks()); return stream;
    };
  });
  console.log('请在可见浏览器中点击“开启手势”，同意权限并进行真人操作。脚本只记录耗时/状态，不保存摄像头画面。');
  await page.waitForFunction(() => document.querySelector('#app')?.getAttribute('data-gesture-state') === 'RUNNING', null, { timeout: 120000 });
  for (const quality of ['STANDARD', 'LOW']) {
    await page.selectOption('#quality', quality);
    console.log(`${quality}: 预热10秒，随后操作120秒；请演示选图、捏合、归位与布局。`);
    const run = await page.evaluate(async ({ quality, seconds }) => {
      const frames = [];
      const pipeline = new Map(), commands = new Map(), memorySamples = [];
      const entry = [...document.scripts].find((script) => new URL(script.src || location.href).pathname.endsWith('/src/main.ts'));
      const modules = entry ? await import(entry.src) : null;
      const start = performance.now();
      let last = start, hidden = 0, lastDiagnostics = start, baseline = null, interrupted = false;
      const collect = (now) => {
        if (!modules) return;
        const info = modules.gestures.getDiagnostics();
        if (baseline === null) baseline = { session: info.session, frame: info.frames, skipped: info.skipped, stale: info.stale, atMs: now - start };
        if (info.state !== 'RUNNING' || info.session !== baseline.session) interrupted = true;
        for (const timing of info.timings) if (timing.session === baseline.session && timing.frame > baseline.frame)
          pipeline.set(`${timing.session}:${timing.frame}`, timing);
        for (const command of info.commands) if (command.at >= start + 10000) commands.set(`${command.at}:${command.name}`, command);
        memorySamples.push({ atMs: now - start, heapUsed: performance.memory?.usedJSHeapSize ?? null,
          scene: modules.scene.getDiagnostics().memory });
      };
      const visibility = () => { if (document.hidden) hidden++; };
      document.addEventListener('visibilitychange', visibility);
      await new Promise((resolve) => {
        const sample = (now) => {
          if (now - start > 10000) frames.push(now - last);
          if (now - start >= 10000 && now - lastDiagnostics >= 1000) { collect(now); lastDiagnostics = now; }
          last = now;
          if (now - start >= (10 + seconds) * 1000) resolve(); else requestAnimationFrame(sample);
        }; requestAnimationFrame(sample);
      });
      document.removeEventListener('visibilitychange', visibility);
      collect(performance.now());
      const ordered = [...frames].sort((a, b) => a - b);
      const gl = document.querySelector('.stage canvas').getContext('webgl2');
      const debug = gl?.getExtension('WEBGL_debug_renderer_info');
      const diagnostics = {};
      // Development URL exposes source modules without adding a production debug API.
      if (modules) {
        const { gestures, scene } = modules;
        diagnostics.gesture = gestures.getDiagnostics(); diagnostics.scene = scene.getDiagnostics();
      }
      const pipelineSamples = [...pipeline.values()];
      const ages = pipelineSamples.map((sample) => sample.ageMs).sort((a, b) => a - b);
      const busySkipped = baseline ? diagnostics.gesture.skipped - baseline.skipped : null;
      return { quality, warmupSeconds: 10, sampleSeconds: seconds, userAgent: navigator.userAgent,
        viewport: { width: innerWidth, height: innerHeight }, hiddenEvents: hidden,
        interrupted, baseline, pipelineP95Ms: ages.length ? ages[Math.ceil(ages.length * 0.95) - 1] : null,
        inferenceHz: pipelineSamples.length / Math.max(1, (performance.now() - start - (baseline?.atMs ?? 10000)) / 1000),
        busySkipped, busySkippedRatio: pipelineSamples.length + busySkipped > 0 ? busySkipped / (pipelineSamples.length + busySkipped) : null,
        staleResults: baseline ? diagnostics.gesture.stale - baseline.stale : null,
        pipelineSamples, commandSamples: [...commands.values()], memorySamples,
        averageRafFps: frames.length / (frames.reduce((a, b) => a + b, 0) / 1000),
        p95FrameMs: ordered[Math.ceil(ordered.length * 0.95) - 1], longFramesOver50Ms: frames.filter((ms) => ms > 50).length,
        gpu: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : 'unavailable',
        heap: performance.memory ? { used: performance.memory.usedJSHeapSize, total: performance.memory.totalJSHeapSize } : null,
        ...diagnostics };
    }, { quality, seconds: 120 });
    output.runs.push(run);
  }
  if (full) {
    console.log('开始20分钟稳定性阶段；前20轮自动启停后，请继续进行真人操作。');
    const start = Date.now();
    const startHeap = await page.evaluate(() => performance.memory?.usedJSHeapSize ?? null);
    await page.evaluate(async () => {
      const entry = [...document.scripts].find((script) => new URL(script.src || location.href).pathname.endsWith('/src/main.ts'));
      const { gestures, scene } = await import(entry.src);
      window.gestureStabilitySamples = [];
      window.gestureStabilityTimer = setInterval(() => {
        const info = gestures.getDiagnostics();
        window.gestureStabilitySamples.push({ at: Date.now(), state: info.state, session: info.session, busy: info.busy,
          heapUsed: performance.memory?.usedJSHeapSize ?? null, scene: scene.getDiagnostics().memory,
          activeTracks: window.gestureMeasurementTracks.filter((track) => track.readyState === 'live').length });
      }, 1000);
    });
    for (let cycle = 0; cycle < 20; cycle++) {
      await page.locator('#toggle-gesture').click();
      await page.waitForFunction(() => document.querySelector('#app')?.getAttribute('data-gesture-state') === 'OFF');
      await page.locator('#toggle-gesture').click();
      await page.waitForFunction(() => document.querySelector('#app')?.getAttribute('data-gesture-state') === 'RUNNING', null, { timeout: 20000 });
    }
    await page.waitForFunction((until) => Date.now() >= until, start + 20 * 60 * 1000, { timeout: 21 * 60 * 1000, polling: 1000 });
    output.stability = { seconds: (Date.now() - start) / 1000, startStopCycles: 20,
      finalState: await page.locator('#app').getAttribute('data-gesture-state'), startHeap,
      endHeap: await page.evaluate(() => performance.memory?.usedJSHeapSize ?? null),
      samples: await page.evaluate(() => { clearInterval(window.gestureStabilityTimer); return window.gestureStabilitySamples; }) };
  }
  const tracks = await page.evaluate(() => window.gestureMeasurementTracks.length);
  if (await page.locator('#app').getAttribute('data-gesture-state') === 'RUNNING') await page.locator('#toggle-gesture').click();
  output.afterStop = { trackCountBefore: tracks,
    states: await page.evaluate(() => window.gestureMeasurementTracks.map((track) => track.readyState)) };
} catch (error) { output.error = String(error); process.exitCode = 1; }
finally {
  await mkdir(directory, { recursive: true }); await writeFile(path, JSON.stringify(output, null, 2) + '\n');
  await browser.close(); console.log(`记录已保存：${path}`);
}
