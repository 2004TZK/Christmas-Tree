import { AdditiveBlending, BufferAttribute, BufferGeometry, Points, ShaderMaterial } from 'three';
import { CONFIG } from '../config';
import { seededRandom } from './layouts';

export class Snowfall {
  readonly points: Points<BufferGeometry, ShaderMaterial>;

  constructor(count: number = CONFIG.snow.count) {
    const { width, height, depth, seed } = CONFIG.snow;
    const random = seededRandom(seed);
    const positions = new Float32Array(count * 3);
    const params = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions.set([(random() - 0.5) * width, (random() - 0.5) * height,
        (random() - 0.5) * depth], i * 3);
      params.set([0.2 + random() * 0.5, 0.02 + random() * 0.055, random() * Math.PI * 2], i * 3);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    geometry.setAttribute('aParams', new BufferAttribute(params, 3));
    const material = new ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uScale: { value: 1000 }, uHeight: { value: height } },
      vertexShader: `
        attribute vec3 aParams;
        uniform float uTime;
        uniform float uScale;
        uniform float uHeight;
        varying float vAlpha;
        void main() {
          vec3 p = position;
          p.y = mod(p.y + uHeight * 0.5 - uTime * aParams.x, uHeight) - uHeight * 0.5;
          p.x += sin(uTime * 0.16 + aParams.z) * 0.5;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(aParams.y * uScale / max(1.0, -mv.z), 1.0, 6.0);
          vAlpha = 0.26 + aParams.x * 0.48;
        }
      `,
      fragmentShader: `
        varying float vAlpha;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          if (r > 1.0) discard;
          gl_FragColor = vec4(0.68, 0.82, 1.0, (1.0 - smoothstep(0.1, 1.0, r)) * vAlpha);
        }
      `,
      transparent: true, blending: AdditiveBlending, depthWrite: false,
    });
    this.points = new Points(geometry, material);
    this.points.name = 'environment-snow';
    this.points.frustumCulled = false;
  }

  update(time: number) { this.points.material.uniforms.uTime.value = time; }
  resize(scale: number) { this.points.material.uniforms.uScale.value = scale; }
  setCount(count: number) { this.points.geometry.setDrawRange(0, count); }
  dispose() { this.points.geometry.dispose(); this.points.material.dispose(); }
}
