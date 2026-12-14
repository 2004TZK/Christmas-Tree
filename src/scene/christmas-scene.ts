import {
  ACESFilmicToneMapping, AmbientLight, CanvasTexture, DirectionalLight, Group,
  MathUtils, PerspectiveCamera, PMREMGenerator, Quaternion, Raycaster, Scene, SRGBColorSpace,
  Vector2, Vector3, WebGLRenderer,
} from 'three';
import type { Texture } from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { CONFIG } from '../config';
import type { LayoutMode, PhotoMode, QualityMode } from '../config';
import type { LoadedPhoto } from '../types';
import { Ornaments } from './ornaments';
import { TreeParticles } from './particles';
import { PhotoCards } from './photo-cards';
import type { PhotoCard } from './photo-cards';
import { layoutProgress } from './layouts';
import { Snowfall } from './snow';

export interface SceneState {
  layout: LayoutMode;
  autoRotate: boolean;
  transitioning: boolean;
  photoCount: number;
  photoMode: PhotoMode;
  selectedId: string | null;
  focusId: string | null;
  photoAnimating: boolean;
  focusedTitle: string;
  focusedIndex: number;
  panelVisible: boolean;
  quality: QualityMode;
}

interface CardMotion {
  kind: 'focus' | 'return';
  elapsed: number;
  position: Vector3;
  rotation: Quaternion;
  scale: Vector3;
  nextId?: string;
}

export class ChristmasScene {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(CONFIG.camera.fov, 1, CONFIG.camera.near, CONFIG.camera.far);
  private readonly subject = new Group();
  private readonly particles = new TreeParticles();
  private readonly ornaments = new Ornaments();
  private readonly snow = new Snowfall();
  private photos: PhotoCards;
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly output: OutputPass;
  private readonly dim: ShaderPass;
  private readonly foreground = new Scene();
  private readonly focusRoot = new Group();
  private readonly raycaster = new Raycaster();
  private readonly environment;
  private readonly background: CanvasTexture;
  private readonly resizeObserver: ResizeObserver;
  private layout: LayoutMode = 'TREE';
  private progress = 0;
  private velocity = 0;
  private autoRotate = true;
  private rotationPaused = false;
  private transitioning = false;
  private time = 0;
  private previousTime = 0;
  private animationId = 0;
  private disposed = false;
  private selectedId: string | null = null;
  private focusCard: PhotoCard | null = null;
  private motion: CardMotion | null = null;
  private panelVisible = true;
  private quality: QualityMode = 'STANDARD';
  private dragging = false;
  private resumeAt = 0;
  private zoomFactor = 1;
  private viewMotion: { elapsed: number; yaw: number; pitch: number; zoom: number } | null = null;
  private pointer: Vector2 | null = null;
  private lastPickTime = 0;
  private glow: number = CONFIG.bloom.strength;
  private contextLost = false;
  private readonly frameTimes: number[] = [];

  constructor(
    private readonly container: HTMLElement,
    photos: LoadedPhoto[],
    private readonly onStateChange: (state: SceneState) => void,
    private readonly onGraphicsError: (message: string) => void = () => {},
  ) {
    this.renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = CONFIG.renderer.exposure;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, CONFIG.renderer.maxPixelRatio));
    this.renderer.domElement.setAttribute('aria-label', '圣诞粒子相册，可用鼠标或方向键浏览照片');
    this.renderer.domElement.tabIndex = 0;
    this.renderer.domElement.setAttribute('aria-describedby', 'scene-help');
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestored);
    this.container.append(this.renderer.domElement);

    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1024;
    const context = canvas.getContext('2d')!;
    const gradient = context.createRadialGradient(440, 440, 30, 512, 512, 720);
    gradient.addColorStop(0, '#153858');
    gradient.addColorStop(0.55, '#0a2340');
    gradient.addColorStop(1, '#040e20');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 1024, 1024);
    this.background = new CanvasTexture(canvas);
    this.background.colorSpace = SRGBColorSpace;
    this.scene.background = this.background;

    const generator = new PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.environment = generator.fromScene(room, 0.04);
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = 0.65;
    room.dispose();
    generator.dispose();
    const key = new DirectionalLight('#fff0cc', 2.1);
    key.position.set(-4, 6, 9);
    const fill = new DirectionalLight('#90bdec', 1.2);
    fill.position.set(7, 2, -3);
    this.scene.add(new AmbientLight('#d6e5ff', 0.65), key, fill);

    this.photos = new PhotoCards(photos);
    this.particles.setCount(CONFIG.quality.STANDARD.particles);
    this.snow.setCount(CONFIG.quality.STANDARD.snow);
    this.subject.add(this.particles.points, this.ornaments.group, this.photos.group);
    this.subject.name = 'christmas-subject';
    this.scene.add(this.subject, this.snow.points);
    const frontLight = new DirectionalLight('#fff0cc', 2.1);
    frontLight.position.set(-4, 6, 9);
    this.foreground.add(this.focusRoot, frontLight, new AmbientLight('#ffffff', 1.1));
    this.foreground.environment = this.environment.texture;
    this.foreground.environmentIntensity = 0.65;

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new Vector2(1, 1),
      CONFIG.bloom.strength, CONFIG.bloom.radius, CONFIG.bloom.threshold);
    this.composer.addPass(this.bloom);
    this.dim = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, brightness: { value: 1 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform sampler2D tDiffuse; uniform float brightness; varying vec2 vUv; void main() { vec4 c = texture2D(tDiffuse, vUv); gl_FragColor = vec4(c.rgb * brightness, c.a); }',
    });
    this.composer.addPass(this.dim);
    this.output = new OutputPass();
    this.composer.addPass(this.output);

    this.resizeObserver = new ResizeObserver(this.resize);
    this.resizeObserver.observe(container);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.resize();
    this.emitState();
    this.animationId = requestAnimationFrame(this.animate);
  }

  get state(): SceneState {
    return { layout: this.layout, autoRotate: this.autoRotate,
      transitioning: this.transitioning, photoCount: this.photos.cards.length,
      photoMode: this.focusCard ? (this.motion?.kind === 'return' ? 'RETURNING' : 'FOCUS')
        : (this.selectedId ? 'HOVER' : 'BROWSE'),
      selectedId: this.selectedId, focusId: this.focusCard?.id ?? null,
      photoAnimating: Boolean(this.motion), focusedTitle: this.focusCard?.photo.title ?? '',
      focusedIndex: this.focusCard ? this.photos.cards.indexOf(this.focusCard) + 1 : 0,
      panelVisible: this.panelVisible, quality: this.quality };
  }

  get canvas() { return this.renderer.domElement; }
  get photoIds() { return this.photos.cards.map((card) => card.id); }
  get canBrowse() { return !this.focusCard && !this.viewMotion && !this.contextLost; }
  getPhoto(id: string) { return this.photos.cards.find((card) => card.id === id)?.photo; }

  setLayout(layout: LayoutMode) {
    if (this.focusCard || this.viewMotion || this.contextLost) return;
    this.changeLayout(layout);
  }

  private changeLayout(layout: LayoutMode) {
    if (this.layout === layout) return;
    this.clearPointer();
    this.layout = layout;
    this.transitioning = true;
    // Keep both position and velocity when the target changes mid-flight.
    this.emitState();
  }

  setAutoRotate(enabled: boolean) {
    this.autoRotate = enabled;
    this.emitState();
  }

  setRotationPaused(paused: boolean) { this.rotationPaused = paused; }

  setGlow(strength: number) {
    this.glow = MathUtils.clamp(strength, 0, 1.5);
    this.bloom.strength = this.quality === 'LOW' ? this.glow * 0.25 : this.glow;
  }

  setPanelVisible(visible: boolean) {
    this.panelVisible = visible;
    this.emitState();
    this.resize();
  }

  setQuality(quality: QualityMode) {
    this.quality = quality;
    const settings = CONFIG.quality[quality];
    this.particles.setCount(settings.particles);
    this.snow.setCount(settings.snow);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, CONFIG.renderer.maxPixelRatio) * settings.renderScale);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.setGlow(this.glow);
    this.resize();
    this.emitState();
  }

  setThumbnail(id: string, texture: Texture) {
    const card = this.photos.cards.find((item) => item.id === id);
    if (!card) { texture.dispose(); return; }
    const old = card.photo.texture;
    card.photo.texture = texture;
    if (card.face.material.map === old) card.face.material.map = texture;
    old.dispose();
  }

  setFocusTexture(id: string, texture: Texture) {
    if (this.focusCard?.id === id && this.motion?.kind !== 'return') this.focusCard.face.material.map = texture;
  }

  restoreThumbnail() {
    if (this.focusCard) this.focusCard.face.material.map = this.focusCard.photo.texture;
  }

  replacePhotos(photos: LoadedPhoto[]) {
    this.clearPointer();
    this.motion = null;
    this.restoreThumbnail();
    if (this.focusCard) this.photos.group.attach(this.focusCard.group);
    this.focusCard = null;
    this.subject.remove(this.photos.group);
    this.photos.dispose();
    this.photos = new PhotoCards(photos);
    this.subject.add(this.photos.group);
    this.photos.update(this.progress, this.time);
    this.emitState();
  }

  rotate(x: number, y: number) {
    if (!this.canBrowse) return;
    this.subject.rotation.y += x * CONFIG.interaction.rotateSpeed;
    this.subject.rotation.x = MathUtils.clamp(this.subject.rotation.x + y * CONFIG.interaction.rotateSpeed,
      -CONFIG.interaction.maxPitch, CONFIG.interaction.maxPitch);
  }

  zoom(delta: number) {
    if (!this.canBrowse) return;
    this.zoomFactor = MathUtils.clamp(this.zoomFactor * Math.exp(MathUtils.clamp(delta, -200, 200) * 0.0015),
      CONFIG.interaction.minZoom, CONFIG.interaction.maxZoom);
    this.resize();
  }

  setDragging(dragging: boolean) {
    this.dragging = dragging;
    if (dragging) this.clearPointer();
    else this.resumeAt = this.time + CONFIG.interaction.resumeDelay;
  }

  hoverAt(x: number, y: number) {
    this.pointer = new Vector2(x, y);
    if (this.canBrowse && !this.transitioning && !this.dragging) this.select(this.pickPhoto(x, y));
  }

  clearPointer() { this.pointer = null; this.select(null); }

  private select(id: string | null) {
    if (this.selectedId === id) return;
    this.selectedId = id;
    this.photos.highlight(id);
    this.canvas.style.cursor = id ? 'pointer' : '';
    this.emitState();
  }

  private rayAt(x: number, y: number) {
    const rect = this.canvas.getBoundingClientRect();
    this.raycaster.setFromCamera(new Vector2((x - rect.left) / rect.width * 2 - 1,
      -(y - rect.top) / rect.height * 2 + 1), this.camera);
  }

  pickPhoto(x: number, y: number): string | null {
    if (!this.canBrowse || this.transitioning || this.dragging) return null;
    this.scene.updateMatrixWorld(true);
    this.rayAt(x, y);
    const hit = this.raycaster.intersectObjects([this.photos.group, this.ornaments.group], true)[0];
    if (!hit) return null;
    return this.photos.cards.find((card) => card.face === hit.object || card.backFace === hit.object)?.id ?? null;
  }

  clickAt(x: number, y: number) {
    if (this.focusCard) {
      if (this.motion) return;
      this.foreground.updateMatrixWorld(true);
      this.rayAt(x, y);
      if (!this.raycaster.intersectObject(this.focusCard.group, true).length) this.returnPhoto();
    } else {
      const id = this.pickPhoto(x, y);
      if (id) this.focusPhoto(id);
    }
  }

  selectNext(direction: number) {
    this.pointer = null;
    if (this.focusCard) {
      if (this.motion || this.photos.cards.length < 2) return;
      const index = this.photos.cards.indexOf(this.focusCard);
      const next = this.photos.cards[(index + direction + this.photos.cards.length) % this.photos.cards.length];
      this.startReturn(next.id);
      return;
    }
    if (!this.canBrowse || this.transitioning || !this.photos.cards.length) return;
    const current = this.photos.cards.findIndex((card) => card.id === this.selectedId);
    const index = current < 0 ? (direction > 0 ? 0 : this.photos.cards.length - 1)
      : (current + direction + this.photos.cards.length) % this.photos.cards.length;
    this.select(this.photos.cards[index].id);
  }

  focusSelected() { if (this.selectedId) this.focusPhoto(this.selectedId); }

  focusPhoto(id: string) {
    if (!this.canBrowse || this.transitioning || this.dragging) return;
    const card = this.photos.cards.find((item) => item.id === id);
    if (!card) return;
    this.clearPointer();
    this.scene.updateMatrixWorld(true);
    this.focusRoot.attach(card.group);
    this.focusCard = card;
    this.motion = this.cardMotion('focus');
    this.emitState();
  }

  private cardMotion(kind: CardMotion['kind']): CardMotion {
    const group = this.focusCard!.group;
    return { kind, elapsed: 0, position: group.position.clone(), rotation: group.quaternion.clone(), scale: group.scale.clone() };
  }

  returnPhoto() {
    if (this.focusCard && this.motion?.kind !== 'return') this.startReturn();
  }

  private startReturn(nextId?: string) {
    this.restoreThumbnail();
    this.motion = { ...this.cardMotion('return'), nextId };
    this.emitState();
  }

  reset() {
    this.clearPointer();
    this.dragging = false;
    if (this.focusCard) this.startReturn();
    // Equivalent angle avoids a long reset spin after many automatic rotations.
    this.subject.rotation.y = Math.atan2(Math.sin(this.subject.rotation.y), Math.cos(this.subject.rotation.y));
    this.viewMotion = { elapsed: 0, yaw: this.subject.rotation.y, pitch: this.subject.rotation.x, zoom: this.zoomFactor };
    this.changeLayout('TREE');
    this.emitState();
  }

  private focusTransform(card: PhotoCard) {
    const { width, height } = this.container.getBoundingClientRect();
    const usableWidth = width - this.panelSpace(width);
    const top = height >= 900 ? 185 : 145;
    const bottom = 160;
    const usableHeight = Math.max(160, height - top - bottom);
    const distance = 9;
    const visibleHeight = 2 * distance * Math.tan(MathUtils.degToRad(this.camera.fov) / 2);
    const ndc = new Vector3(usableWidth / width - 1, 1 - (top + usableHeight / 2) / height * 2, 0.5);
    ndc.unproject(this.camera).sub(this.camera.position).normalize();
    const position = this.camera.position.clone().addScaledVector(ndc, -distance / ndc.z);
    const scale = Math.min(visibleHeight * this.camera.aspect * usableWidth / width * 0.65 / card.width,
      visibleHeight * usableHeight / height * 0.72 / card.height);
    return { position, rotation: this.camera.quaternion.clone(), scale: new Vector3().setScalar(scale) };
  }

  private returnTransform(card: PhotoCard) {
    const t = layoutProgress(this.progress, card.anchor.phase);
    const position = new Vector3().lerpVectors(card.anchor.tree, card.anchor.scatter, t);
    position.y += Math.sin(this.time * 0.45 + card.anchor.phase) * 0.04;
    this.subject.updateMatrixWorld(true);
    this.photos.group.localToWorld(position);
    const rotation = new Quaternion().slerpQuaternions(card.anchor.treeRotation, card.anchor.scatterRotation, t);
    rotation.premultiply(this.photos.group.getWorldQuaternion(new Quaternion()));
    return { position, rotation, scale: new Vector3(1, 1, 1) };
  }

  private updateCard(delta: number) {
    const card = this.focusCard;
    if (!card) return;
    const target = this.motion?.kind === 'return' ? this.returnTransform(card) : this.focusTransform(card);
    if (!this.motion) {
      card.group.position.copy(target.position);
      card.group.quaternion.copy(target.rotation);
      card.group.scale.copy(target.scale);
      return;
    }
    const motion = this.motion;
    motion.elapsed += delta;
    const progress = Math.min(1, motion.elapsed / CONFIG.interaction.focusDuration);
    const t = progress * progress * (3 - 2 * progress);
    card.group.position.lerpVectors(motion.position, target.position, t);
    card.group.quaternion.slerpQuaternions(motion.rotation, target.rotation, t);
    card.group.scale.lerpVectors(motion.scale, target.scale, t);
    if (progress < 1) return;
    this.motion = null;
    if (motion.kind === 'return') {
      this.photos.group.attach(card.group);
      card.group.scale.setScalar(1);
      this.focusCard = null;
      this.resumeAt = this.time + CONFIG.interaction.resumeDelay;
      if (motion.nextId) this.focusPhoto(motion.nextId);
    }
    this.emitState();
  }

  getDiagnostics() {
    const sum = this.frameTimes.reduce((total, time) => total + time, 0);
    return { ...this.state, zoom: this.zoomFactor, yaw: this.subject.rotation.y, pitch: this.subject.rotation.x,
      progress: this.progress, dragging: this.dragging, memory: { ...this.renderer.info.memory },
      fps: sum ? this.frameTimes.length / sum : 0, drawCalls: this.renderer.info.render.calls,
      particles: this.particles.points.geometry.drawRange.count, snow: this.snow.points.geometry.drawRange.count,
      canvas: { width: this.canvas.width, height: this.canvas.height }, contextLost: this.contextLost };
  }

  private panelSpace(width: number) { return this.panelVisible && width >= 1000 ? 326 : 0; }

  private emitState() { this.onStateChange(this.state); }

  private readonly resize = () => {
    const { width, height } = this.container.getBoundingClientRect();
    if (!width || !height) return;
    const panelSpace = this.panelSpace(width);
    this.camera.aspect = width / height;
    const fov = MathUtils.degToRad(CONFIG.camera.fov);
    const safeHeight = Math.max(height * 0.5, height - 270);
    const verticalDistance = 12.8 / (2 * Math.tan(fov / 2)) * height / safeHeight;
    const horizontalDistance = 15 / (2 * Math.tan(fov / 2) * (width - panelSpace) / height);
    this.camera.position.set(0, 0.25, Math.max(CONFIG.camera.distance, verticalDistance, horizontalDistance) * this.zoomFactor);
    this.camera.lookAt(0, 0.25, 0);
    this.camera.setViewOffset(width, height, panelSpace / 2, -10, width, height);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.composer.setSize(width, height);
    const scale = height * this.renderer.getPixelRatio() / (2 * Math.tan(fov / 2));
    this.particles.resize(scale);
    this.snow.resize(scale);
  };

  private readonly onVisibilityChange = () => {
    this.previousTime = 0;
    if (document.hidden) {
      this.dragging = false;
      this.clearPointer();
      cancelAnimationFrame(this.animationId);
    } else if (!this.disposed && !this.contextLost) {
      this.animationId = requestAnimationFrame(this.animate);
    }
  };

  private readonly onContextLost = (event: Event) => {
    event.preventDefault();
    this.contextLost = true;
    cancelAnimationFrame(this.animationId);
    this.onGraphicsError('图形连接已中断。请刷新页面恢复；个人图片需要重新选择。');
  };

  private readonly onContextRestored = () => {
    this.onGraphicsError('图形连接已恢复，请刷新页面重新初始化相册。');
  };

  private readonly animate = (timestamp: number) => {
    if (this.disposed || this.contextLost) return;
    const rawDelta = this.previousTime ? (timestamp - this.previousTime) / 1000 : 0;
    const delta = Math.min(rawDelta, CONFIG.animation.maxDelta);
    // Timed interactions follow elapsed foreground time even below 20 FPS.
    // Particle drift stays bounded separately; visibility resets previousTime.
    const motionDelta = Math.min(rawDelta, 0.25);
    this.previousTime = timestamp;
    this.time += delta;
    if (rawDelta > 0) {
      this.frameTimes.push(rawDelta);
      if (this.frameTimes.length > 120) this.frameTimes.shift();
    }
    if (this.transitioning) {
      const target = this.layout === 'TREE' ? 0 : 1;
      const omega = 8 / CONFIG.animation.transition;
      const displacement = this.progress - target;
      const c = this.velocity + omega * displacement;
      const decay = Math.exp(-omega * motionDelta);
      this.progress = target + (displacement + c * motionDelta) * decay;
      this.velocity = (this.velocity - omega * c * motionDelta) * decay;
      if (Math.abs(this.progress - target) < 0.003 && Math.abs(this.velocity) < 0.02) {
        this.progress = target;
        this.velocity = 0;
        this.transitioning = false;
        this.emitState();
      }
    }
    if (this.viewMotion) {
      const motion = this.viewMotion;
      motion.elapsed += motionDelta;
      const p = Math.min(1, motion.elapsed / CONFIG.interaction.focusDuration);
      const t = p * p * (3 - 2 * p);
      this.subject.rotation.set(motion.pitch * (1 - t), motion.yaw * (1 - t), 0);
      this.zoomFactor = MathUtils.lerp(motion.zoom, 1, t);
      this.resize();
      if (p === 1) { this.viewMotion = null; this.resumeAt = this.time + CONFIG.interaction.resumeDelay; }
    }
    if (this.autoRotate && !this.rotationPaused && !this.focusCard && !this.dragging
      && !this.viewMotion && this.time >= this.resumeAt) this.subject.rotation.y += delta * CONFIG.animation.autoRotate;
    this.particles.update(this.progress, this.time);
    this.ornaments.update(this.progress, this.time);
    this.photos.update(this.progress, this.time, this.focusCard?.id);
    this.updateCard(motionDelta);
    this.snow.update(this.time);
    this.dim.uniforms.brightness.value = MathUtils.damp(this.dim.uniforms.brightness.value,
      this.focusCard ? 0.42 : 1, 7, delta);
    if (this.pointer && this.canBrowse && !this.transitioning && !this.dragging && this.time - this.lastPickTime > 0.08) {
      this.lastPickTime = this.time;
      this.select(this.pickPhoto(this.pointer.x, this.pointer.y));
    }
    this.composer.render();
    if (this.focusCard) {
      this.renderer.autoClear = false;
      this.renderer.clearDepth();
      this.renderer.render(this.foreground, this.camera);
      this.renderer.autoClear = true;
    }
    this.animationId = requestAnimationFrame(this.animate);
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.animationId);
    this.resizeObserver.disconnect();
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.particles.dispose();
    this.ornaments.dispose();
    this.snow.dispose();
    this.photos.dispose();
    this.background.dispose();
    this.environment.dispose();
    this.bloom.dispose();
    this.output.dispose();
    this.dim.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
