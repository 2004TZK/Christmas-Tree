import { mkdir, writeFile, access } from 'node:fs/promises';

// Explicit maintenance tool. Downloaded files are shipped with the project;
// the page never fetches Unsplash or Google Fonts at runtime.
const images = [
  ['winter-lights', '1512389142860-9c449e58a543', 640, 800],
  ['christmas-morning', '1482517967863-00e15c9b44be', 800, 600],
  ['little-gifts', '1512909006721-3d6018887383', 640, 800],
  ['golden-season', '1481277542470-605612bd2d61', 640, 640],
  ['december-evening', '1543589077-47d81606c1bf', 800, 600],
  ['festive-details', '1545048702-79362596cdc9', 640, 800],
  ['holiday-wishes', '1513885535751-8b9238bd345a', 640, 800],
  ['quiet-moments', '1490750967868-88aa4486c946', 800, 600],
  ['evergreen', '1473448912268-2022ce9509d8', 640, 800],
  ['into-the-woods', '1472396961693-142e6e269027', 800, 600],
  ['the-long-way-home', '1500530855697-b586d89ba3ee', 640, 640],
  ['a-place-to-remember', '1482192596544-9eb780fc7f66', 800, 600],
];

const files = images.map(([name, id, width, height]) => ({
  path: `public/photos/${name}.jpg`,
  url: `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=${width}&h=${height}&q=85&fm=jpg`,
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
