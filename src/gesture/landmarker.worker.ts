/// <reference lib="webworker" />
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { GESTURE_CONFIG as C } from './config';
import type { WorkerRequest, WorkerResponse } from './types';

const worker = self as unknown as DedicatedWorkerGlobalScope & { import: (url: string) => Promise<void>; ModuleFactory?: unknown };
// Version 0.10.32 falls back to this hook when importScripts is unavailable in a
// module worker. The local .mjs adapter exports its Emscripten factory.
worker.import = async (url) => {
  const module = await import(/* @vite-ignore */ url);
  worker.ModuleFactory = module.default;
};
let landmarker: HandLandmarker | undefined;
let session = -1;
const send = (message: WorkerResponse) => worker.postMessage(message);

worker.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  if (request.type === 'close') {
    landmarker?.close(); landmarker = undefined;
    send({ type: 'closed', session: request.session }); session = -1; worker.close(); return;
  }
  if (request.type === 'init') {
    session = request.session;
    const started = performance.now();
    try {
      send({ type: 'stage', session, message: '正在加载本地 WASM' });
      const files = await FilesetResolver.forVisionTasks(`${request.baseUrl}mediapipe/wasm`);
      files.wasmLoaderPath = files.wasmLoaderPath.replace(/\.js$/, '.mjs');
      let delegate = request.delegate;
      const create = (chosen: 'CPU' | 'GPU') => HandLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: `${request.baseUrl}models/hand_landmarker-float16-v1.task`, delegate: chosen },
        canvas: new OffscreenCanvas(1, 1), runningMode: 'VIDEO', numHands: request.singleHand ? 1 : C.maxHands,
        minHandDetectionConfidence: C.detectionConfidence, minHandPresenceConfidence: C.presenceConfidence,
        minTrackingConfidence: C.trackingConfidence,
      });
      send({ type: 'stage', session, message: '正在初始化本地手部模型' });
      const prepare = async (chosen: 'CPU' | 'GPU') => {
        landmarker = await create(chosen);
        send({ type: 'stage', session, message: '正在准备识别，请稍候' });
        // Compile the GPU path before announcing readiness. This blank image
        // is generated locally and is never a camera frame or a gesture result.
        const blank = new OffscreenCanvas(64, 64);
        blank.getContext('2d')!.fillRect(0, 0, 64, 64);
        landmarker.detectForVideo(blank, 0);
      };
      try { await prepare(delegate); } catch (error) {
        landmarker?.close(); landmarker = undefined;
        if (delegate !== 'GPU') throw error;
        send({ type: 'stage', session, message: 'GPU 初始化失败，正在回退 CPU' });
        delegate = 'CPU'; await prepare(delegate);
      }
      send({ type: 'ready', session, delegate, initializationMs: performance.now() - started });
    } catch (error) {
      send({ type: 'error', session, message: `本地模型 / WASM 初始化失败：${error instanceof Error ? error.message : String(error)}` });
    }
    return;
  }
  const { bitmap } = request;
  try {
    if (request.session !== session || !landmarker) return;
    const workerReceivedAt = performance.timeOrigin + performance.now();
    const started = performance.now();
    const result = landmarker.detectForVideo(bitmap, request.sampledAt);
    send({ type: 'result', result: { session, frame: request.frame, sampledAt: request.sampledAt,
      width: bitmap.width, height: bitmap.height, inferenceMs: performance.now() - started, workerReceivedAt,
      workerSentAt: performance.timeOrigin + performance.now(),
      hands: result.landmarks.map((landmarks, i) => ({ landmarks, worldLandmarks: result.worldLandmarks[i],
        handedness: result.handedness[i]?.[0]?.categoryName ?? 'Unknown' })),
    } });
  } catch (error) {
    send({ type: 'error', session, message: `手部推理失败：${error instanceof Error ? error.message : String(error)}` });
  } finally { bitmap.close(); }
};
