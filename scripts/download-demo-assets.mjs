import { mkdir, writeFile, access } from 'node:fs/promises';
import catalog from '../src/photos/catalog.json' with { type: 'json' };

const files = catalog.map(({ id, source, width, height }) => ({
  path: `public/photos/${id}.jpg`,
  url: `https://images.unsplash.com/photo-${source}?auto=format&fit=crop&w=${width}&h=${height}&q=85&fm=jpg`,
}));
files.push(
  {
    path: 'public/fonts/cormorant-garamond-latin.ttf',
    url: 'https://fonts.gstatic.com/s/cormorantgaramond/v21/co3umX5slCNuHLi8bLeY9MK7whWMhyjypVO7abI26QOD_s06GnM.ttf',
  },
  {
    path: 'public/fonts/OFL.txt',
    url: 'https://raw.githubusercontent.com/google/fonts/main/ofl/cormorantgaramond/OFL.txt',
  },
);

await Promise.all(['public/photos', 'public/fonts'].map((path) => mkdir(path, { recursive: true })));
const failures = [];
for (let start = 0; start < files.length; start += 3) {
  const results = await Promise.allSettled(files.slice(start, start + 3).map(async (file) => {
    if (!process.argv.includes('--force')) {
      try { await access(file.path); return; } catch { /* Download missing files. */ }
    }
    const response = await fetch(file.url, { signal: AbortSignal.timeout(45000) });
    if (!response.ok) throw new Error(`${file.path}: HTTP ${response.status}`);
    const data = new Uint8Array(await response.arrayBuffer());
    if (file.path.endsWith('.jpg') && !(data[0] === 0xff && data[1] === 0xd8)) {
      throw new Error(`${file.path}: expected JPEG`);
    }
    await writeFile(file.path, data);
    console.log(`${file.path}: ${(data.length / 1024).toFixed(0)} KiB`);
  }));
  for (const result of results) if (result.status === 'rejected') failures.push(result.reason.message);
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
}
