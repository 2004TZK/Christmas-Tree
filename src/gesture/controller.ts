import { CONFIG } from '../config';
import { InputCoordinator } from '../interaction/coordinator';
import { GESTURE_CONFIG as C } from './config';
import { extractFeatures, mirrorToArea, smooth } from './features';
import type { HandFeatures } from './features';
import { AdaptivePointFilter } from './filters';
import { LayoutEvidence } from './stability';
import type { GestureFeedback, GestureFrame, Point, Pose, TrackingState } from './types';

export interface GestureSurface {
  map(point: Point): Point | null;
  feedback(value: GestureFeedback): void;
  command?(name: string, sampledAt: number, detail?: string): void;
}

export function associateHand(hands: HandFeatures[], previous: HandFeatures | null): HandFeatures | null {
  if (!hands.length) return null;
  if (!previous) return hands.length === 1 ? hands[0] : null;
  const ranked = hands.map((hand) => ({ hand,
    distance: Math.hypot(hand.palm.x - previous.palm.x, hand.palm.y - previous.palm.y),
    ratio: hand.scale / previous.scale,
    score: Math.hypot(hand.palm.x - previous.palm.x, hand.palm.y - previous.palm.y)
      + Math.abs(Math.log(hand.scale / previous.scale)) * C.association.scaleCost
      + (hand.handedness !== previous.handedness ? C.association.labelCost : 0),
  })).filter((item) => item.distance <= C.associationDistance && item.ratio >= C.association.minScaleRatio && item.ratio <= C.association.maxScaleRatio
    && (item.hand.handedness === previous.handedness || item.distance < C.association.labelFlipDistance))
    .sort((a, b) => a.score - b.score);
  if (!ranked.length || (ranked[1] && ranked[1].score - ranked[0].score < C.associationAmbiguity)) return null;
  return ranked[0].hand;
}

/** Time-based decisions. No camera, DOM, Three.js internals or queued commands. */
export class GestureController {
  private session = -1;
  private lastFrame = -1;
  private lastSample = -Infinity;
  private lastValid = -Infinity;
  private lastReceived = -Infinity;
  private previous: HandFeatures | null = null;
  private acquiredAt: number | null = null;
  private tracking: TrackingState = 'NO_HAND';
  private cursor: Point | null = null;
  private palm: Point | null = null;
  private pinch = 1;
  private releaseObserved = false;
  private releaseSince: number | null = null;
  private pinchSince: number | null = null;
  private pinchTarget: { id: string; point: Point } | null = null;
  private releaseFocusSince: number | null = null;
  private candidate: { id: string; since: number; lastPointAt: number; point: Point } | null = null;
  private locked: { id: string; at: number; point: Point } | null = null;
  private readonly layoutEvidence = new LayoutEvidence();
  private readonly cursorFilter = new AdaptivePointFilter(C.motionFilter.cursor);
  private readonly palmFilter = new AdaptivePointFilter(C.motionFilter.palm);
  private latched: Pose | null = null;
  private lastLayout = -Infinity;
  private rotationBase: Point | null = null;
  private needsNeutral = false;
  private neutralSince: number | null = null;
  private consumedReleasePose: Pose | null = null;
  private noHandSince: number | null = null;
  private focusSerial = 0;
  private ownedFocus: { id: string; serial: number } | null = null;
  private lastFeedback: GestureFeedback | null = null;
  private observations: { at: number; pose: Pose; extended: boolean[]; curled: boolean[]; pinchRatio: number;
    pinchEligible: boolean; geometry: HandFeatures['geometry']; palmInArea: boolean; pointerInArea: boolean;
    feedback: GestureFeedback | null; candidateId: string | null; lockedId: string | null;
    rotationReady: boolean; layout: string; transitioning: boolean; needsNeutral: boolean;
    releaseObserved: boolean; consumedReleasePose: Pose | null; layoutEvidenceMs: number }[] = [];

  constructor(readonly coordinator: InputCoordinator, private readonly surface: GestureSurface) {
    coordinator.onInterrupt = () => this.interrupt();
  }

  reset(session: number) {
    this.session = session; this.lastFrame = -1; this.lastSample = -Infinity; this.lastValid = -Infinity; this.lastReceived = -Infinity;
    this.previous = null; this.acquiredAt = null; this.tracking = 'NO_HAND'; this.latched = null;
    this.lastLayout = -Infinity; this.interrupt(); this.needsNeutral = false;
    this.observations = [];
  }

  interrupt() {
    this.releaseObserved = false; this.releaseSince = null; this.pinchSince = null; this.releaseFocusSince = null;
    this.ownedFocus = null; this.focusSerial++; this.cursor = null; this.palm = null;
    this.layoutEvidence.reset(); this.cursorFilter.reset(); this.palmFilter.reset(); this.latched = null;
    this.needsNeutral = true; this.neutralSince = null; this.consumedReleasePose = null; this.noHandSince = null;
    this.clearCandidate();
    this.publish({ tracking: this.tracking, pose: 'UNKNOWN', message: '请先分开拇指与食指，指向照片以准备', cursor: null });
  }

  private clearCandidate() {
    this.candidate = null; this.locked = null; this.pinchTarget = null; this.rotationBase = null;
    this.coordinator.clearFeedback();
  }

  private clearTimers() {
    this.pinchSince = null; this.pinchTarget = null; this.releaseSince = null; this.releaseFocusSince = null;
    this.layoutEvidence.reset(); this.cursorFilter.reset(); this.palmFilter.reset(); this.neutralSince = null;
    this.coordinator.observeNeutral(false, this.lastValid);
  }

  tick(now: number) {
    // Sample timestamps establish gesture continuity in processHands. A fresh
    // result can already be 120ms old: expiring it against that same clock here
    // would erase every dwell while the next valid result is still in flight.
    if (now - this.lastReceived <= C.continuityMs) return;
    const gap = now - this.lastValid;
    this.clearTimers(); this.coordinator.clearFeedback(); this.rotationBase = null;
    this.candidate = null; this.locked = null;
    this.tracking = this.previous ? 'LOST' : 'NO_HAND';
    if (gap > C.clearLostMs) {
      this.previous = null; this.acquiredAt = null; this.cursor = null; this.palm = null;
      this.releaseObserved = false;
    }
    if (gap > C.returnLostMs && this.ownedFocus) this.finishFocus(now, '追踪丢失，照片已安全归位');
    this.publish({ tracking: this.tracking, pose: 'UNKNOWN',
      message: this.tracking === 'LOST' ? '追踪暂停，请调整手的位置' : '请将一只手完整放入取景区', cursor: null });
  }

  process(frame: GestureFrame, now: number) {
    if (frame.session !== this.session || frame.frame <= this.lastFrame || frame.sampledAt <= this.lastSample
      || now - frame.sampledAt > C.maxResultAgeMs || frame.sampledAt > now + 1) return;
    if (frame.hands.length || frame.sampledAt - this.lastSample > C.continuityMs) this.noHandSince = null;
    this.lastFrame = frame.frame; this.lastSample = frame.sampledAt;
    const hands = frame.hands.map((hand) => extractFeatures(hand, frame.width, frame.height))
      .filter((hand): hand is HandFeatures => Boolean(hand));
    this.processHands(hands, frame.sampledAt, now, frame.hands.length === 0);
    if (this.previous && this.lastValid === frame.sampledAt) {
      const hand = this.previous, state = this.coordinator.scene.state;
      this.observations.push({ at: frame.sampledAt, pose: hand.pose, extended: hand.extended, curled: hand.curled,
        pinchRatio: hand.pinchRatio, pinchEligible: hand.pinchEligible, geometry: hand.geometry,
        palmInArea: Boolean(mirrorToArea(hand.palm)), pointerInArea: Boolean(mirrorToArea(hand.tip)), feedback: this.lastFeedback,
        candidateId: this.candidate?.id ?? null, lockedId: this.locked?.id ?? null,
        rotationReady: Boolean(this.rotationBase), layout: state.layout,
        transitioning: state.transitioning, needsNeutral: this.needsNeutral,
        releaseObserved: this.releaseObserved, consumedReleasePose: this.consumedReleasePose,
        layoutEvidenceMs: this.layoutEvidence.duration(hand.pose) });
      if (this.observations.length > 240) this.observations.shift();
    }
  }

  private processHands(hands: HandFeatures[], at: number, now: number, noHands: boolean) {
    if (at - this.lastValid > C.clearLostMs) {
      this.previous = null; this.acquiredAt = null; this.releaseObserved = false;
    }
    const hand = associateHand(hands, this.previous);
    if (!hand) {
      this.clearTimers(); this.clearCandidate(); this.acquiredAt = null;
      // A confirmed withdrawal ends the previous release gesture. Invalid
      // geometry, ambiguous hands and missing/stale results are not neutral.
      if (noHands) {
        this.noHandSince ??= at;
        if (at - this.noHandSince >= C.neutralMs) {
          this.needsNeutral = false; this.consumedReleasePose = null; this.latched = null;
        }
      }
      this.tracking = this.previous ? 'LOST' : 'NO_HAND';
      this.publish({ tracking: this.tracking, pose: 'UNKNOWN',
        message: hands.length > 1 ? '请保留一只控制手，避免双手交叉' : '请将一只手完整放入取景区', cursor: null });
      this.tick(now); return;
    }
    const delta = at - this.lastValid;
    if (delta > C.continuityMs) {
      const captured = this.acquiredAt !== null && this.lastValid - this.acquiredAt >= C.acquireMs;
      this.clearTimers(); this.clearCandidate(); this.cursor = null; this.palm = null;
      // Pending decisions never bridge a gap. An already captured, associated
      // hand need not repeat initial acquisition after every short timing gap.
      if (!captured) this.acquiredAt = null;
    }
    this.previous = hand; this.lastValid = at; this.lastReceived = now; this.acquiredAt ??= at;
    const stable = at - this.acquiredAt >= C.acquireMs;
    this.tracking = stable ? 'TRACKING' : 'ACQUIRING';
    const mirroredPalm = { x: 1 - hand.palm.x, y: hand.palm.y };
    this.cursor = this.cursorFilter.update(hand.tip, at);
    this.palm = this.palmFilter.update(mirroredPalm, at);
    this.pinch = Number.isFinite(delta) && delta <= C.continuityMs
      ? smooth(this.pinch, hand.pinchRatio, delta, C.smoothingMs.pinch) : hand.pinchRatio;
    const state = this.coordinator.scene.state;
    const inputNeutral = (hand.pose === 'POINT' || hand.pose === 'UNKNOWN') && hand.pinchRatio >= C.pinchExit;
    // A fresh layout pose after the return animation ends the consumed release.
    // Holding that release, or changing it during the animation, stays consumed.
    const freshLayoutPose = this.consumedReleasePose !== null && hand.pose !== this.consumedReleasePose
      && (hand.pose === 'OPEN' || hand.pose === 'FIST') && this.coordinator.scene.canBrowse && !state.transitioning;
    this.coordinator.observeNeutral(inputNeutral, at);
    const neutral = inputNeutral || freshLayoutPose;
    if (neutral) {
      this.neutralSince ??= at;
      if (at - this.neutralSince >= C.neutralMs) { this.needsNeutral = false; this.consumedReleasePose = null; }
    } else this.neutralSince = null;
    if (hand.pinchRatio >= C.pinchExit) {
      this.releaseSince ??= at;
      if (at - this.releaseSince >= C.pinchReleaseMs) this.releaseObserved = true;
    } else this.releaseSince = null;
    if (this.ownedFocus && (!this.coordinator.gestureFocus || this.coordinator.gestureFocus.session !== this.ownedFocus.serial)) {
      this.ownedFocus = null; this.releaseObserved = false; this.needsNeutral = true;
      this.neutralSince = null; this.consumedReleasePose = null;
    }
    this.layoutEvidence.observe(hand, at);
    const allowed = this.coordinator.allowsGesture(now);
    if (!stable || !allowed) {
      this.clearCandidate(); this.pinchSince = null;
      // Acquisition can gather evidence, but blocked input never stores a command.
      if (!allowed) this.layoutEvidence.reset();
      const gate = this.coordinator.getDiagnostics(now);
      const blocked = gate.blocked.includes('window-blur') ? '窗口未激活，请返回相册窗口'
        : gate.blocked.includes('form') || gate.blocked.includes('control') ? '正在编辑设置或输入，请结束编辑后继续'
          : gate.blocked.length ? '操作暂停，请先完成文件选择或照片导入'
            : gate.manualPauseRemainingMs > 0 ? '键鼠优先；操作结束 2 秒后交还手势'
              : '请先分开拇指与食指，指向照片后继续';
      this.feedback(hand.pose, stable ? blocked : '正在稳定捕获，请稍候'); return;
    }
    if (this.ownedFocus) {
      const release = hand.pinchRatio >= C.pinchExit || hand.pose === 'FIST' || hand.pose === 'OPEN';
      if (release) {
        this.releaseFocusSince ??= at;
        if (at - this.releaseFocusSince >= C.pinchReleaseMs) { this.finishFocus(at, '照片归位'); return; }
      } else this.releaseFocusSince = null;
      this.feedback('PINCH', '保持捏合查看 · 松开归位', true); return;
    }
    if (hand.pose !== 'UNKNOWN' && hand.pose !== this.latched) this.latched = null;
    if (!this.coordinator.scene.canBrowse || state.transitioning || state.photoMode === 'RETURNING') {
      this.clearCandidate(); this.pinchSince = null;
      // Consume blocked gestures instead of storing them for the end of an animation.
      if (hand.pose === 'OPEN' || hand.pose === 'FIST') {
        this.latched = hand.pose;
        if (this.consumedReleasePose !== null) this.consumedReleasePose = hand.pose;
      }
      this.feedback(hand.pose, state.photoMode === 'FOCUS' ? '当前照片由键鼠查看，请使用原入口返回'
        : state.transitioning && hand.pose === 'OPEN' && state.layout === 'SCATTER' ? '正在展开 · 保持张掌，结束后平移旋转'
          : state.transitioning && hand.pose === 'FIST' && state.layout === 'TREE' ? '正在收拢 · 保持握拳，结束后平移旋转'
            : '请等待动画完成'); return;
    }
    const mapped = mirrorToArea(this.cursor);
    const point = mapped ? this.surface.map(mapped) : null;
    const pinching = hand.pinchEligible && hand.pinchRatio <= C.pinchEnter && this.pinch <= C.pinchEnter + C.pinchFilteredTolerance;
    if (!pinching) { this.pinchSince = null; this.pinchTarget = null; }
    if ((hand.pose === 'OPEN' || hand.pose === 'FIST') && (this.candidate || this.locked)) this.clearCandidate();
    // A stable candidate survives the short approach movement, with visibility
    // checked again at its original ray before a pinch is committed.
    if (this.candidate && at - this.candidate.since >= C.candidateMs
      && at - this.candidate.lastPointAt <= C.candidateLockMs && !this.locked
      && hand.pinchEligible && hand.pose !== 'OPEN' && hand.pose !== 'FIST' && hand.pinchRatio < C.pinchApproach) {
      this.locked = { id: this.candidate.id, at, point: this.candidate.point };
    }
    if (this.locked && ((!this.pinchTarget && at - this.locked.at > C.candidateLockMs) || !point)) this.clearCandidate();
    if (pinching) {
      this.rotationBase = null; this.coordinator.pause('rotation', false);
      if (this.pinchSince === null) {
        this.pinchSince = at;
        // The approach window limits when a pinch may START. Once it starts
        // within that window, reserve its target for the separate 100ms
        // confirmation; uneven but continuous samples must not race expiry.
        this.pinchTarget = this.releaseObserved && this.locked ? { id: this.locked.id, point: this.locked.point } : null;
      }
      if (at - this.pinchSince >= C.pinchEnterMs) {
        const target = this.pinchTarget;
        if (this.releaseObserved && target && point && this.coordinator.scene.pickPhoto(target.point.x, target.point.y) === target.id) {
          const serial = ++this.focusSerial;
          if (this.coordinator.focusPhoto(target.id, serial, now)) {
            this.ownedFocus = { id: target.id, serial }; this.releaseObserved = false; this.releaseFocusSince = null;
            this.surface.command?.('focus', at, target.id); this.clearCandidate();
            this.feedback('PINCH', '保持捏合查看 · 松开归位', true); return;
          }
        }
        this.releaseObserved = false; this.pinchTarget = null;
      }
      this.feedback('PINCH', this.locked ? '捏住查看' : '先分开拇指和食指呈 C 形，移动光标选中照片，再捏合'); return;
    }
    this.pinchSince = null;
    if (hand.pose === 'POINT' && point && hand.pinchRatio >= C.pinchApproach) this.locked = null;
    if (hand.pose === 'POINT' && point && hand.pinchRatio >= C.pinchExit && !this.locked) {
      this.locked = null; this.rotationBase = null; this.coordinator.pause('rotation', false);
      this.coordinator.hoverAt(point.x, point.y);
      const id = this.coordinator.scene.pickPhoto(point.x, point.y);
      if (!id) { this.candidate = null; this.coordinator.pause('candidate', false); }
      else if (this.candidate?.id !== id) this.candidate = { id, since: at, lastPointAt: at, point };
      else { this.candidate.point = point; this.candidate.lastPointAt = at; }
      this.coordinator.pause('candidate', Boolean(id));
      const progress = this.candidate ? Math.min(1, (at - this.candidate.since) / C.candidateMs) : 0;
      this.publish({ tracking: this.tracking, pose: 'POINT', message: id
        ? (progress === 1 ? '已选中 · 捏住查看' : '保持指向，正在确认照片') : '指向可见照片的正面',
      cursor: { ...point, progress, candidate: Boolean(id), holding: false } }); return;
    }
    const approaching = this.candidate && !this.locked && hand.pose === 'UNKNOWN' && hand.pinchEligible && point
      && at - this.candidate.since >= C.candidateMs && at - this.candidate.lastPointAt <= C.candidateLockMs
      && this.coordinator.scene.pickPhoto(this.candidate.point.x, this.candidate.point.y) === this.candidate.id;
    if (approaching) {
      this.rotationBase = null; this.coordinator.pause('rotation', false);
      this.feedback(hand.pose, '目标已确认 · 靠近拇指与食指，再捏住查看'); return;
    }
    if (!this.locked) { this.candidate = null; this.coordinator.pause('candidate', false); this.coordinator.scene.clearPointer(); }
    const poseDuration = this.layoutEvidence.duration(hand.pose);
    if ((hand.pose === 'OPEN' || hand.pose === 'FIST') && !this.needsNeutral && this.latched !== hand.pose
      && poseDuration >= (hand.pose === 'OPEN' ? C.openMs : C.fistMs)) {
      this.latched = hand.pose;
      if (at - this.lastLayout >= C.layoutCooldownMs) {
        const layout = hand.pose === 'OPEN' ? 'SCATTER' : 'TREE';
        if (this.coordinator.layout(layout, now)) { this.lastLayout = at; this.surface.command?.(layout, at); }
      }
    }
    const rotationPose = (hand.pose === 'OPEN' && this.coordinator.scene.state.layout === 'SCATTER')
      || (hand.pose === 'FIST' && this.coordinator.scene.state.layout === 'TREE');
    if (rotationPose && !this.needsNeutral && !this.coordinator.scene.state.transitioning
      && poseDuration >= (hand.pose === 'OPEN' ? C.openMs : C.fistMs) && mirrorToArea(hand.palm)) {
      this.coordinator.pause('rotation', true);
      if (this.rotationBase) {
        const dx = this.palm.x - this.rotationBase.x, dy = this.palm.y - this.rotationBase.y;
        if (Math.abs(dx) > C.rotationMaxStep || Math.abs(dy) > C.rotationMaxStep) this.rotationBase = { ...this.palm };
        else if (Math.abs(dx) >= C.rotationDeadzone || Math.abs(dy) >= C.rotationDeadzone) {
          const factor = C.radiansPerWidth / CONFIG.interaction.rotateSpeed;
          this.coordinator.scene.rotate(dx * factor, dy * factor); this.rotationBase = { ...this.palm };
          this.surface.command?.('rotate', at);
        }
      } else this.rotationBase = { ...this.palm };
      this.feedback(hand.pose, hand.pose === 'OPEN' ? '张掌平移旋转 · 手停则停' : '握拳平移旋转树形 · 手停则停'); return;
    }
    this.rotationBase = null; this.coordinator.pause('rotation', false);
    const extendedCount = hand.extended.filter(Boolean).length;
    const unknown = hand.extended[0] && extendedCount < 3 ? '食指保持伸直，其余三指向掌心收起，拇指分开'
      : hand.pinchEligible && extendedCount >= 2 && hand.pinchRatio <= C.geometry.aimMaxPinchRatio
        ? '分开拇指与食指呈 C 形，看到光标后对准照片'
      : extendedCount >= 3 && !hand.geometry.thumbOpen ? '已看到手部，请将拇指向外打开'
      : extendedCount > 0 ? `已看到手部，${extendedCount}/4根手指伸展；请伸直其余手指`
        : '已看到手部，请张开五指或伸出食指';
    this.feedback(hand.pose, this.needsNeutral ? (this.consumedReleasePose !== null
      ? '松手只归位 · 换个手势，或收手后重新入镜' : '先分开手指并指向照片，再继续操作')
      : rotationPose && !mirrorToArea(hand.palm) ? '请将掌心移回预览的虚线框内，再平移旋转'
        : this.locked ? '目标已锁定 · 继续捏合查看'
          : hand.pose === 'POINT' && !point ? '请将食指尖移回虚线框内，并避开界面面板'
            : hand.pose === 'OPEN' ? '张掌展开' : hand.pose === 'FIST' ? '握拳收拢' : hand.pose === 'UNKNOWN' ? unknown : '指向选图 · 张掌展开 · 握拳收拢');
  }

  private finishFocus(at: number, message: string) {
    const owned = this.ownedFocus;
    if (owned && this.coordinator.returnPhoto(owned.serial, owned.id)) this.surface.command?.('return', at, owned.id);
    this.ownedFocus = null; this.releaseObserved = false; this.releaseFocusSince = null;
    this.needsNeutral = true; this.neutralSince = null;
    // A lost hand was holding the owned pinch. Its new layout pose can prepare
    // recovery even when tracking expiry has already cleared the previous hand.
    this.consumedReleasePose = this.previous?.pose ?? 'PINCH';
    this.layoutEvidence.reset(); this.clearCandidate();
    this.publish({ tracking: this.tracking, pose: 'UNKNOWN', message, cursor: null });
  }

  private feedback(pose: Pose, message: string, holding = false) {
    const normalized = this.cursor && mirrorToArea(this.cursor);
    const target = this.locked ?? (pose === 'UNKNOWN' ? this.candidate : null);
    const point = target?.point ?? (normalized && this.surface.map(normalized));
    this.publish({ tracking: this.tracking, pose, message,
      cursor: point && (pose === 'POINT' || pose === 'PINCH' || target) ? { ...point, progress: holding || target ? 1 : 0,
        candidate: Boolean(this.candidate || this.locked), holding } : null });
  }

  private publish(value: GestureFeedback) { this.lastFeedback = value; this.surface.feedback(value); }

  getDiagnostics(now: number) {
    return { tracking: this.tracking, pose: this.previous?.pose ?? 'UNKNOWN', needsNeutral: this.needsNeutral,
      consumedReleasePose: this.consumedReleasePose, latchedPose: this.latched,
      layoutEvidence: this.layoutEvidence.getDiagnostics(),
      releaseObserved: this.releaseObserved, candidateId: this.candidate?.id ?? null,
      lockedId: this.locked?.id ?? null, feedback: this.lastFeedback, rotationReady: Boolean(this.rotationBase),
      pinchConfirmingId: this.pinchTarget?.id ?? null,
      focusedId: this.ownedFocus?.id ?? null,
      lastSampleAgeMs: Number.isFinite(this.lastValid) ? now - this.lastValid : null,
      lastResultAgeMs: Number.isFinite(this.lastReceived) ? now - this.lastReceived : null,
      observations: [...this.observations] };
  }
}
