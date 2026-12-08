import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { sortPhotoFiles } from '../src/photos/import';
import { validateImage } from '../src/photos/images';

const fixture = (name: string) => new File([readFileSync(`tests/fixtures/${name}`)], name);

test('photo filenames sort naturally and ties retain selection order', () => {
  const files = ['photo10.jpg', 'photo2.jpg', 'photo02.jpg', 'photo1.jpg'].map((name) => new File([], name));
  assert.deepEqual(sortPhotoFiles(files).map((file) => file.name),
    ['photo1.jpg', 'photo2.jpg', 'photo02.jpg', 'photo10.jpg']);
  assert.equal(files[0].name, 'photo10.jpg');
});

test('format validation accepts static fixtures and rejects corrupt or animated inputs', async () => {
  for (const name of ['photo1-landscape.jpg', 'photo4-alpha.png', 'photo10-square.webp']) {
    await validateImage(fixture(name));
  }
  for (const name of ['broken.jpg', 'unsupported.gif', 'animated.webp', 'animated.png']) {
    await assert.rejects(validateImage(fixture(name)));
  }
});

test('APNG animation detection skips large ancillary chunks before animation metadata', async () => {
  const animated = readFileSync('tests/fixtures/animated.png');
  const ancillary = Buffer.alloc(300000 + 12);
  ancillary.writeUInt32BE(300000, 0);
  ancillary.write('tEXt', 4, 'ascii');
  const file = new File([animated.subarray(0, 33), ancillary, animated.subarray(33)], 'large-metadata.png');
  await assert.rejects(validateImage(file), /动态 PNG/);
});
