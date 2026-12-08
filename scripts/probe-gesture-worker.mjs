import { chromium } from '@playwright/test';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const chrome = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ ...(existsSync(chrome) ? { executablePath: chrome } : {}),
  headless: process.env.ALBUM_HEADED !== '1', args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.goto(process.env.ALBUM_GESTURE_URL ?? 'http://127.0.0.1:5186/');
  await page.waitForSelector('#app[data-ready="true"]');
  const videoPath = process.env.ALBUM_GESTURE_PROBE_VIDEO;
  const results = await page.evaluate(async ({ videoPath }) => {
    const entry = [...document.scripts].find((script) => script.type === 'module' && script.src && !script.src.includes('/@vite/client'));
    if (!entry) throw new Error('Application entry module not found');
    const development = new URL(entry.src).pathname.endsWith('/src/main.ts');
    const baseUrl = new URL('../', entry.src).href;
    let workerUrl = new URL('gesture/landmarker.worker.ts', entry.src).href;
    if (!development) {
      const response = await fetch(entry.src);
      if (!response.ok) throw new Error(`Entry fetch failed: ${response.status}`);
      const match = (await response.text()).match(/["'`]([^"'`]*landmarker\.worker-[^"'`]+\.js)["'`]/);
      if (!match) throw new Error('Built gesture worker URL not found in the application entry');
      workerUrl = new URL(match[1], entry.src).href;
    }
    let video;
    if (videoPath) {
      video = document.createElement('video'); video.muted = true; video.preload = 'auto';
      video.src = new URL(videoPath, location.href).href;
      await new Promise((resolve, reject) => {
        video.onloadeddata = resolve; video.onerror = () => reject(new Error('Local reference video could not load'));
        video.load();
      });
    }
    const results = [];
    for (const delegate of ['CPU', 'GPU']) {
      const worker = new Worker(workerUrl, { type: 'module' });
      try {
        const result = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Worker timeout')), 60000);
          const times = [], pipeline = [], handCounts = [];
          const scale = video ? 640 / Math.max(video.videoWidth, video.videoHeight) : 1;
          const canvas = new OffscreenCanvas(video ? Math.round(video.videoWidth * scale) : 640,
            video ? Math.round(video.videoHeight * scale) : 480);
          canvas.getContext('2d').fillRect(0, 0, canvas.width, canvas.height);
          let initializationMs = 0, last = 0, count = 0, actualDelegate = delegate;
          const next = async () => {
            if (video) {
              video.currentTime = [4, 7, 10, 13, 17, 21, 24][Math.floor(count / 5) % 7];
              if (video.seeking) await new Promise((resolve) => video.addEventListener('seeked', resolve, { once: true }));
              canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
            }
            last = performance.now();
            const bitmap = await createImageBitmap(canvas);
            worker.postMessage({ type: 'frame', session: 1, frame: ++count, sampledAt: last, bitmap }, [bitmap]);
          };
          worker.onerror = (event) => { clearTimeout(timer); reject(new Error(event.message)); };
          worker.onmessage = (event) => {
            const message = event.data;
            if (message.type === 'error') { clearTimeout(timer); reject(new Error(message.message)); }
            if (message.type === 'ready') { initializationMs = message.initializationMs; actualDelegate = message.delegate;
              void next().catch((error) => { clearTimeout(timer); reject(error); }); }
            if (message.type === 'result') {
              times.push(message.result.inferenceMs); pipeline.push(performance.now() - last);
              handCounts.push(message.result.hands.length);
              if (count < 30) void next().catch((error) => { clearTimeout(timer); reject(error); });
              else { clearTimeout(timer); resolve({ delegate, actualDelegate,
                initializationMs, width: canvas.width, height: canvas.height, inferenceMs: times, pipelineMs: pipeline, handCounts }); }
            }
          };
          worker.postMessage({ type: 'init', session: 1, baseUrl, delegate });
        });
        results.push(result);
      } catch (error) { results.push({ delegate, error: String(error) }); }
      finally { worker.postMessage({ type: 'close', session: 1 }); worker.terminate(); }
    }
    return { userAgent: navigator.userAgent, url: location.href, development, workerUrl, results };
  }, { videoPath });
  const output = { recordedAt: new Date().toISOString(), mode: process.env.ALBUM_HEADED === '1' ? 'visible' : 'headless',
    input: videoPath ? 'Aspect-preserving 640px-long-edge frames from the existing local reference video; inspect handCounts for model detection; no live camera, accuracy or visible latency claims'
      : '640x480 blank frames; no recognition accuracy claims', ...results };
  const path = process.env.ALBUM_GESTURE_PROBE_OUTPUT ?? 'docs/手势Worker验证.json';
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(output, null, 2) + '\n');
  console.log(JSON.stringify(output, null, 2));
  if (output.results.some((result) => result.error)) process.exitCode = 1;
} finally { await browser.close(); }
