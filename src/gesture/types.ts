export interface Landmark { x: number; y: number; z: number }
export interface Point { x: number; y: number }
export interface HandSample {
  landmarks: Landmark[];
  worldLandmarks?: Landmark[];
  handedness: string;
}
export interface GestureFrame {
  session: number;
  frame: number;
  sampledAt: number;
  width: number;
  height: number;
  hands: HandSample[];
  inferenceMs: number;
  workerReceivedAt: number;
  workerSentAt: number;
}
export type Pose = 'POINT' | 'OPEN' | 'FIST' | 'PINCH' | 'UNKNOWN';
export type CameraState = 'OFF' | 'STARTING' | 'RUNNING' | 'PAUSED' | 'ERROR';
export type TrackingState = 'NO_HAND' | 'ACQUIRING' | 'TRACKING' | 'LOST';
export interface GestureFeedback {
  tracking: TrackingState;
  pose: Pose;
  message: string;
  cursor: (Point & { progress: number; candidate: boolean; holding: boolean }) | null;
}
export type WorkerRequest = { type: 'init'; session: number; baseUrl: string; delegate: 'CPU' | 'GPU' }
  | { type: 'frame'; session: number; frame: number; sampledAt: number; bitmap: ImageBitmap }
  | { type: 'close'; session: number };
export type WorkerResponse = { type: 'stage'; session: number; message: string }
  | { type: 'closed'; session: number }
  | { type: 'ready'; session: number; delegate: 'CPU' | 'GPU'; initializationMs: number }
  | { type: 'result'; result: GestureFrame }
  | { type: 'error'; session: number; message: string };
