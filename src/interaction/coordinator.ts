import { GESTURE_CONFIG as C } from '../gesture/config';
import type { SceneState } from '../scene/christmas-scene';
import type { LayoutMode } from '../config';

export interface GestureScene {
  readonly state: SceneState;
  readonly canBrowse: boolean;
  getPhoto(id: string): unknown;
  hoverAt(x: number, y: number): void;
  pickPhoto(x: number, y: number): string | null;
  clearPointer(): void;
  focusPhoto(id: string): void;
  returnPhoto(): void;
  setLayout(layout: LayoutMode): void;
  rotate(x: number, y: number): void;
  setRotationPaused(paused: boolean): void;
  getDiagnostics?(): object;
}

/** All gesture scene effects pass through this owner / session gate. */
export class InputCoordinator {
  private active = false;
  private blocked = new Set<string>();
  private manualUntil = -Infinity;
  private needsNeutral = false;
  private neutralSince: number | null = null;
  private focus: { session: number; id: string } | null = null;
  private pauses = new Set<string>();
  private pointerOwned = false;
  onInterrupt: () => void = () => {};

  constructor(readonly scene: GestureScene) {}

  get gestureFocus() {
    if (this.focus && (this.scene.state.focusId !== this.focus.id || this.scene.state.photoMode !== 'FOCUS')) this.focus = null;
    return this.focus;
  }

  allowsGesture(now: number) {
    return this.active && !this.blocked.size && now >= this.manualUntil && !this.needsNeutral;
  }

  getDiagnostics(now: number) {
    return { active: this.active, allowed: this.allowsGesture(now), blocked: [...this.blocked],
      manualPauseRemainingMs: Math.max(0, this.manualUntil - now), needsNeutral: this.needsNeutral };
  }

  get ownsPointer() { return this.pointerOwned || this.pauses.size > 0; }

  setActive(active: boolean) {
    this.active = active;
    if (!active) this.invalidate(true);
  }

  setBlocked(reason: string, blocked: boolean) {
    if (blocked) {
      if (!this.blocked.has(reason)) { this.blocked.add(reason); this.invalidate(true); }
    } else this.blocked.delete(reason);
  }

  manual(now: number, behavior: 'adopt' | 'end' = 'adopt') {
    if (!this.active) return;
    const transfer = !this.needsNeutral || Boolean(this.gestureFocus) || this.ownsPointer;
    if (behavior === 'end') this.releaseOwned();
    this.focus = null;
    this.manualUntil = now + C.manualPauseMs;
    this.needsNeutral = true; this.neutralSince = null;
    if (transfer) { this.clearFeedback(); this.onInterrupt(); }
  }

  observeNeutral(neutral: boolean, now: number) {
    if (!this.needsNeutral || now < this.manualUntil || this.blocked.size || !neutral) { this.neutralSince = null; return; }
    this.neutralSince ??= now;
    if (now - this.neutralSince >= C.neutralMs) { this.needsNeutral = false; this.neutralSince = null; }
  }

  invalidate(returnOwned = true) {
    if (returnOwned) this.releaseOwned();
    this.focus = null; this.clearFeedback(); this.onInterrupt();
  }

  private releaseOwned() {
    if (this.gestureFocus) this.scene.returnPhoto();
    this.focus = null;
  }

  clearFeedback() {
    this.pauses.clear(); this.scene.setRotationPaused(false);
    if (this.pointerOwned) this.scene.clearPointer();
    this.pointerOwned = false;
  }

  hoverAt(x: number, y: number) { this.pointerOwned = true; this.scene.hoverAt(x, y); }

  pause(reason: string, paused: boolean) {
    if (paused) this.pauses.add(reason); else this.pauses.delete(reason);
    this.scene.setRotationPaused(this.pauses.size > 0);
  }

  focusPhoto(id: string, session: number, now: number) {
    if (!this.allowsGesture(now) || !this.scene.canBrowse || this.scene.state.transitioning || !this.scene.getPhoto(id)) return false;
    this.scene.focusPhoto(id);
    if (this.scene.state.focusId !== id || this.scene.state.photoMode !== 'FOCUS') return false;
    this.focus = { session, id }; this.clearFeedback(); return true;
  }

  returnPhoto(session: number, id: string) {
    const focus = this.gestureFocus;
    if (!focus || focus.session !== session || focus.id !== id) return false;
    this.focus = null; this.scene.returnPhoto(); this.clearFeedback(); return true;
  }

  layout(layout: LayoutMode, now: number) {
    if (!this.allowsGesture(now) || !this.scene.canBrowse || this.scene.state.transitioning || this.scene.state.layout === layout) return false;
    this.scene.setLayout(layout); return true;
  }
}
