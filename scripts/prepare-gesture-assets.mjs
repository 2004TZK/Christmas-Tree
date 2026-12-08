import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// Maintenance only. The application never downloads resources from these URLs.
const root = resolve(import.meta.dirname, '..');
const version = '0.10.32';
const packageRoot = resolve(root, 'node_modules/@mediapipe/tasks-vision');
const pkg = JSON.parse(await readFile(resolve(packageRoot, 'package.json'), 'utf8'));
if (pkg.version !== version) throw new Error(`Expected tasks-vision ${version}, got ${pkg.version}`);
const wasmRoot = resolve(root, 'public/mediapipe/wasm');
await mkdir(wasmRoot, { recursive: true });
await mkdir(resolve(root, 'public/models'), { recursive: true });
const resources = [];
async function record(path, source, license, adaptation) {
  const bytes = await readFile(resolve(root, path));
  resources.push({ path, source, license, bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'), ...(adaptation ? { adaptation } : {}) });
}
for (const stem of ['vision_wasm_internal', 'vision_wasm_nosimd_internal']) {
  for (const extension of ['js', 'wasm']) {
    const path = `public/mediapipe/wasm/${stem}.${extension}`;
    await copyFile(resolve(packageRoot, `wasm/${stem}.${extension}`), resolve(root, path));
    await record(path, `https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-${version}.tgz#wasm/${stem}.${extension}`, 'Apache-2.0');
  }
  // MediaPipe's module-worker hook expects self.import(). Export the unchanged
  // Emscripten factory so module scoping and repeated worker sessions work.
  const loader = await readFile(resolve(wasmRoot, `${stem}.js`), 'utf8');
  const path = `public/mediapipe/wasm/${stem}.mjs`;
  await writeFile(resolve(root, path), `const dbg = (...args) => console.debug(...args);\n${loader}\nexport default ModuleFactory;\n`);
  await record(path, `${stem}.js (same directory)`, 'Apache-2.0', 'Provide dbg to avoid a legacy block-scoped logging fallback under ESM strict mode; append default export for self.import. Factory source is unchanged.');
}
const modelPath = resolve(root, 'public/models/hand_landmarker-float16-v1.task');
const modelSource = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
try { await readFile(modelPath); } catch {
  const response = await fetch(modelSource);
  if (!response.ok) throw new Error(`Model download failed: ${response.status}`);
  await writeFile(modelPath, Buffer.from(await response.arrayBuffer()));
}
await record('public/models/hand_landmarker-float16-v1.task', modelSource, 'Apache-2.0');
const licensePath = resolve(root, 'public/mediapipe/LICENSE.txt');
try { await readFile(licensePath); } catch {
  const response = await fetch('https://raw.githubusercontent.com/google-ai-edge/mediapipe/v0.10.32/LICENSE');
  if (!response.ok) throw new Error(`License download failed: ${response.status}`);
  await writeFile(licensePath, await response.text());
}
await writeFile(resolve(root, 'public/mediapipe/resources.json'), JSON.stringify({
  dependency: '@mediapipe/tasks-vision', version, model: 'hand_landmarker/float16/1',
  licenseFile: 'public/mediapipe/LICENSE.txt', resources,
}, null, 2) + '\n');
console.log(`Prepared ${resources.length} local gesture resources; manifest: public/mediapipe/resources.json`);
