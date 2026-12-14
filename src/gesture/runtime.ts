import type { QualityMode } from '../config';
import type { InputCoordinator } from '../interaction/coordinator';
import { GestureCamera, cameraError } from './camera';
import { GESTURE_CONFIG as C } from './config';
import { GestureController } from './controller';
import { GestureView } from './view';
import type { CameraState, WorkerRequest, WorkerResponse } from './types';

interface Timing { session: number; frame: number; width: number; height: number;
  ageMs: number; inferenceMs: number; toWorkerMs: number; fromWorkerMs: number; sampleIntervalMs: number | null }

type GestureDisplay = Pick<GestureView, 'video' | 'state' | 'feedback' | 'frame' | 'dispose'>;

export class GestureRuntime {
  readonly controller: GestureController;
  readonly view: GestureDisplay;
  private readonly mobile: boolean;
  private readonly camera: GestureCamera;
  private readonly abort = new AbortController();
  private worker?: Worker;
  private session = 0;
  private state: CameraState = 'OFF';
  private frameId = 0;
  private lastResultId = 0;
  private lastReturnedSample = -Infinity;
  private busy = false;
  private sentAt = 0;
  private lastSample = -Infinity;
  private lastVideoTime = -1;
  private lastVideoFrameAt = 0;
  private frameCallback = 0;
  private sampleTimer = 0;
  private raf = 0;
  private watchdog = 0;
  private startupTimer = 0;
  private disposed = false;
  private delegate: 'CPU' | 'GPU' = C.delegate;
  private initializationMs = 0;
  private activationAt = 0;
  private cameraReadyAt = 0;
  private startupAfterCameraMs = 0;
  private enableTotalMs = 0;
  private skipped = 0;
  private stale = 0;
  private timings: Timing[] = [];
  private commands: { name: string; at: number; sampledAt: number; detail?: string }[] = [];

  constructor(root: HTMLElement, private readonly coordinator: InputCoordinator,
    canvas: HTMLCanvasElement, private readonly quality: () => QualityMode, mobileView?: GestureDisplay) {
    this.mobile = !!mobileView;
    if (this.mobile) this.delegate = 'CPU';
    this.view = mobileView ?? new GestureView(root, () => this.toggle(), () => this.saveDiagnostics());
    this.controller = new GestureController(coordinator, {
      feedback: (value) => { if (this.state === 'RUNNING') this.view.feedback(value); },
      command: (name, sampledAt, detail) => {
        this.commands.push({ name, at: performance.now(), sampledAt, detail });
        if (this.commands.length > 300) this.commands.shift();
      },
    });
    this.camera = new GestureCamera(this.view.video, () => this.fail('摄像头已断开。请检查连接，再点击“重试手势”。'));
    const options = { signal: this.abort.signal };
    document.addEventListener('visibilitychange', () => { if (document.hidden && (this.state === 'RUNNING' || this.state === 'STARTING')) this.stop('PAUSED', '页面已隐藏，摄像头已关闭；返回后点击“恢复手势”。'); }, options);
    window.addEventListener('blur', () => this.coordinator.setBlocked('window-blur', true), options);
    window.addEventListener('focus', () => this.coordinator.setBlocked('window-blur', false), options);
    window.addEventListener('pagehide', () => this.stop(), options);
    // The mobile adapter owns pointer handoff, dialogs and canvas replacement.
    if (this.mobile) return;
    canvas.addEventListener('webglcontextlost', () => {
      this.coordinator.setBlocked('graphics', true); this.stop('PAUSED', '图形连接中断，摄像头已关闭；请先刷新恢复场景。');
    }, options);
    document.addEventListener('pointerdown', (event) => {
      const target = event.target as Element;
      if (target.closest('.gesture-panel')) return;
      this.coordinator.manual(performance.now(), target === canvas ? 'adopt' : 'end');
      this.coordinator.setBlocked('control', Boolean(target.closest('input, select, textarea, [contenteditable="true"]')));
    }, { ...options, capture: true });
    const endControl = () => { this.coordinator.setBlocked('control', false); this.syncFormBlock(); };
    document.addEventListener('pointerup', endControl, options);
    document.addEventListener('pointercancel', endControl, options);
    window.addEventListener('blur', () => this.coordinator.setBlocked('control', false), options);
    document.addEventListener('wheel', (event) => {
      const target = event.target as Element;
      if (target !== canvas && !target.closest('.gesture-panel')) this.coordinator.manual(performance.now(), 'end');
    }, { ...options, capture: true, passive: true });
    document.addEventListener('focusin', () => this.syncFormBlock(), options);
    document.addEventListener('focusout', () => queueMicrotask(() => this.syncFormBlock()), options);
    document.addEventListener('keydown', (event) => {
      if (event.target instanceof Element && event.target.closest('input, select, textarea, [contenteditable="true"]')) this.coordinator.manual(performance.now(), 'end');
    }, options);
    this.view.state('OFF', '手势未开启 · 可直接使用键鼠');
  }

  private syncFormBlock() {
    if (this.mobile) return;
    // Range, switch and closed select focus is retained for keyboard access.
    // Only active editing blocks indefinitely; normal settings use the manual
    // pause, pointer hold and neutral handover instead of trapping that focus.
    const editing = document.activeElement?.closest('textarea, input:not([type="range"]):not([type="checkbox"]):not([type="radio"]), [contenteditable="true"]');
    const selecting = document.activeElement?.matches('select:open');
    this.coordinator.setBlocked('form', Boolean(editing || selecting));
  }

  toggle() {
    if (this.state === 'RUNNING' || this.state === 'STARTING') this.stop();
    else void this.start();
  }

  async start() {
    if (this.disposed || this.state === 'RUNNING' || this.state === 'STARTING' || document.hidden) return;
    this.stop();
    const session = this.session;
    this.activationAt = performance.now();
    this.state = 'STARTING'; this.view.state(this.state, '等待摄像头授权，可随时取消启动');
    try {
      if (!await this.camera.start(this.mobile) || this.session !== session) return;
      this.cameraReadyAt = performance.now();
      this.view.state('STARTING', '摄像头已就绪，正在启动本地识别 Worker');
      this.initializeWorker(session, this.delegate);
    } catch (error) { if (session === this.session) this.fail(cameraError(error, this.mobile)); }
  }

  private initializeWorker(session: number, delegate: 'CPU' | 'GPU') {
    const worker = new Worker(new URL('./landmarker.worker.ts', import.meta.url), { type: 'module' });
    this.worker = worker;
    const failed = (message: string) => {
      if (session !== this.session || this.worker !== worker) return;
      window.clearTimeout(this.startupTimer);
      if (delegate === 'GPU' && this.state === 'STARTING') {
        // A synchronous shader compilation cannot observe a worker-side timer.
        // Retire that worker before trying CPU, keeping one camera and session.
        worker.terminate(); this.worker = undefined;
        this.view.state('STARTING', '识别准备较慢，正在切换兼容模式');
        try { this.initializeWorker(session, 'CPU'); } catch (error) { this.fail(cameraError(error)); }
      } else this.fail(message);
    };
    const timeout = this.mobile ? C.mobileStartupTimeoutMs :
      delegate === 'GPU' ? C.gpuStartupTimeoutMs : C.startupTimeoutMs;
    this.startupTimer = window.setTimeout(() => failed(this.mobile
      ? '手势模型加载超时，请检查网络后重试。'
      : '本地模型加载超时。请确认 models 和 mediapipe 资源完整，再点击重试。'), timeout);
    worker.onerror = (event) => failed(`识别 Worker 加载失败：${event.message}。请刷新或检查本地资源。`);
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      if (this.worker === worker) this.message(event.data, session);
    };
    const baseUrl = new URL(import.meta.env.BASE_URL, location.href).href;
    this.post({ type: 'init', session, baseUrl, delegate, singleHand: this.mobile });
  }

  private post(message: WorkerRequest, transfer: Transferable[] = []) { this.worker?.postMessage(message, transfer); }

  private message(message: WorkerResponse, expected: number) {
    if (expected !== this.session || this.disposed) return;
    if (message.type !== 'result' && message.session !== this.session) return;
    if (message.type === 'stage') { this.view.state('STARTING', message.message); return; }
    if (message.type === 'closed') return;
    if (message.type === 'error') { this.fail(message.message + '。请检查本地资源后点击重试。'); return; }
    if (message.type === 'ready') {
      window.clearTimeout(this.startupTimer);
      this.delegate = message.delegate; this.initializationMs = message.initializationMs;
      this.startupAfterCameraMs = performance.now() - this.cameraReadyAt;
      this.enableTotalMs = performance.now() - this.activationAt;
      this.state = 'RUNNING'; this.view.state('RUNNING', '请将一只手完整放入取景区');
      this.lastVideoFrameAt = performance.now();
      this.syncFormBlock();
      this.coordinator.setActive(true); this.controller.reset(this.session);
      this.schedule();
      this.watchdog = window.setInterval(() => {
        if (this.state !== 'RUNNING') return;
        const now = performance.now(); this.syncFormBlock(); this.controller.tick(now);
        if (this.busy && now - this.sentAt > C.frameTimeoutMs) this.fail('识别 Worker 长时间未响应。摄像头已关闭，请重试。');
        else if (now - this.lastVideoFrameAt > C.frameTimeoutMs) this.fail('摄像头长时间没有新画面。请检查设备连接或占用情况，再点击重试。');
      }, 50);
      return;
    }
    const result = message.result;
    if (result.session !== this.session || result.frame <= this.lastResultId) return;
    this.lastResultId = result.frame; this.busy = false;
    const now = performance.now(), ageMs = now - result.sampledAt;
    this.timings.push({ session: result.session, frame: result.frame, width: result.width, height: result.height,
      ageMs, inferenceMs: result.inferenceMs,
      sampleIntervalMs: Number.isFinite(this.lastReturnedSample) ? result.sampledAt - this.lastReturnedSample : null,
      toWorkerMs: result.workerReceivedAt - performance.timeOrigin - result.sampledAt,
      fromWorkerMs: performance.timeOrigin + now - result.workerSentAt });
    if (this.timings.length > 600) this.timings.shift();
    this.lastReturnedSample = result.sampledAt;
    if (ageMs > C.maxResultAgeMs) { this.stale++; this.controller.tick(now); }
    else { this.controller.process(result, now); this.view.frame(result); }
    // Use the latest camera image as soon as the worker becomes free. Waiting
    // for another video callback adds up to a full camera interval per result.
    void this.sample();
  }

  private schedule() {
    if (this.state !== 'RUNNING') return;
    const video = this.view.video;
    if (typeof video.requestVideoFrameCallback === 'function') {
      this.frameCallback = video.requestVideoFrameCallback(() => { this.schedule(); void this.sample(); });
    } else this.raf = requestAnimationFrame(() => { this.schedule(); void this.sample(); });
  }

  private async sample() {
    const video = this.view.video, now = performance.now();
    if (this.state !== 'RUNNING' || video.readyState < 2 || this.lastVideoTime === video.currentTime) return;
    this.lastVideoFrameAt = now;
    if (this.busy) { this.skipped++; return; }
    const profile = this.profile;
    const remaining = 1000 / profile.hz - (now - this.lastSample);
    if (remaining > 0) {
      // A 30fps camera otherwise rounds a 24Hz limit down to 15Hz. Wake at the
      // rate deadline and read the latest image, without queuing a camera frame.
      if (!this.sampleTimer) this.sampleTimer = window.setTimeout(() => {
        this.sampleTimer = 0; void this.sample();
      }, Math.max(1, remaining));
      return;
    }
    window.clearTimeout(this.sampleTimer); this.sampleTimer = 0;
    this.lastVideoTime = video.currentTime;
    this.busy = true; this.sentAt = now;
    this.lastSample = Math.max(now, this.lastSample + 0.001);
    const session = this.session, sampledAt = this.lastSample;
    let bitmap: ImageBitmap | undefined;
    try {
      const scale = Math.min(1, profile.longEdge / Math.max(video.videoWidth, video.videoHeight));
      bitmap = await createImageBitmap(video, { resizeWidth: Math.max(1, Math.round(video.videoWidth * scale)),
        resizeHeight: Math.max(1, Math.round(video.videoHeight * scale)), resizeQuality: 'low' });
      if (session !== this.session || this.state !== 'RUNNING') { bitmap.close(); return; }
      this.post({ type: 'frame', session, frame: ++this.frameId, sampledAt, bitmap }, [bitmap]);
    } catch (error) {
      bitmap?.close();
      if (session === this.session) this.fail(`摄像头帧读取失败：${cameraError(error)}`);
    }
  }

  stop(state: CameraState = 'OFF', message = '手势已关闭 · 可继续使用键鼠') {
    this.session++;
    this.coordinator.setActive(false);
    this.camera.stop();
    if (this.frameCallback) this.view.video.cancelVideoFrameCallback?.(this.frameCallback);
    cancelAnimationFrame(this.raf); window.clearInterval(this.watchdog); window.clearTimeout(this.startupTimer);
    window.clearTimeout(this.sampleTimer); this.sampleTimer = 0;
    const retiringWorker = this.worker;
    this.worker = undefined;
    if (retiringWorker) {
      // Let the model close first; a stuck synchronous inference is terminated
      // after a bounded grace period. This worker no longer owns the session.
      const timeout = window.setTimeout(() => retiringWorker.terminate(), 150);
      const terminate = () => { window.clearTimeout(timeout); retiringWorker.terminate(); };
      retiringWorker.onmessage = (event: MessageEvent<WorkerResponse>) => { if (event.data.type === 'closed') terminate(); };
      retiringWorker.onerror = terminate;
      retiringWorker.postMessage({ type: 'close', session: this.session - 1 } satisfies WorkerRequest);
    }
    this.busy = false; this.frameCallback = 0; this.raf = 0; this.frameId = 0; this.lastResultId = 0;
    this.lastSample = -Infinity; this.lastReturnedSample = -Infinity; this.lastVideoTime = -1;
    this.controller.reset(this.session);
    this.state = state; this.view.state(state, message);
  }

  private fail(message: string) { this.stop('ERROR', message); }

  private saveDiagnostics() {
    const record = { recordedAt: new Date().toISOString(), browser: navigator.userAgent,
      input: 'local gesture diagnostics; no camera frames or landmarks', config: C,
      scene: this.coordinator.scene.getDiagnostics?.() ?? this.coordinator.scene.state, diagnostics: this.getDiagnostics() };
    const url = URL.createObjectURL(new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a'); anchor.href = url;
    anchor.download = `gesture-diagnostics-${new Date().toISOString().replaceAll(':', '-')}.json`;
    anchor.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private get profile() { return (this.mobile ? C.mobileProfiles : C.profiles)[this.quality()]; }

  getDiagnostics() {
    const ordered = this.timings.map((entry) => entry.ageMs).sort((a, b) => a - b);
    return { state: this.state, session: this.session, config: C.version, delegate: this.delegate,
      input: this.coordinator.getDiagnostics(performance.now()), tracking: this.controller.getDiagnostics(performance.now()),
      quality: this.quality(), profile: this.profile,
      initializationMs: this.initializationMs, camera: this.camera.settings, busy: this.busy,
      startupAfterCameraMs: this.startupAfterCameraMs, enableTotalMs: this.enableTotalMs,
      frames: this.frameId, skipped: this.skipped, stale: this.stale,
      pipelineP95Ms: ordered.length ? ordered[Math.ceil(ordered.length * 0.95) - 1] : null,
      timings: [...this.timings], commands: [...this.commands] };
  }

  dispose() { this.disposed = true; this.stop(); this.abort.abort(); this.view.dispose(); }
}
