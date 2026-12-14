import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { FrontSide, Texture } from 'three';
import { PhotoCards } from '../src/scene/photo-cards';
import catalog from '../src/photos/catalog.json';
import { lintSource } from '../scripts/lint.mjs';

test('shipped JPEGs, font, license and source records exist with varied aspect ratios', () => {
  assert.ok(catalog.length >= 12);
  assert.equal(new Set(catalog.map((entry) => entry.id)).size, catalog.length);
  for (const entry of catalog) {
    assert.match(entry.source, /^\d+-[a-f\d]+$/);
    const data = readFileSync(`public/photos/${entry.id}.jpg`);
    assert.equal(data.readUInt16BE(), 0xffd8);
    assert.ok(data.length < 1024 * 1024);
  }
  assert.ok(catalog.some((entry) => entry.width > entry.height));
  assert.ok(catalog.some((entry) => entry.width < entry.height));
  assert.ok(catalog.some((entry) => entry.width === entry.height));
  assert.ok(readFileSync('public/fonts/cormorant-garamond-latin.ttf').length > 1000);
  assert.match(readFileSync('public/fonts/OFL.txt', 'utf8'), /SIL OPEN FONT LICENSE/);
});

test('cards preserve extreme image aspects, photos on both sides and owned resource cleanup', () => {
  const photos = [[800, 600], [600, 800], [640, 640], [1, 10000], [10000, 1]].map(([width, height], i) => ({
    id: String(i), title: 'probe', filename: `${i}.jpg`, url: `/photos/${i}.jpg`, texture: new Texture(), width, height,
  }));
  const cards = new PhotoCards(photos);
  const disposedTextures = new Set();
  const geometries = new Set();
  for (const photo of photos) photo.texture.addEventListener('dispose', () => disposedTextures.add(photo.id));
  for (const card of cards.cards) {
    assert.equal(card.face.material.side, FrontSide);
    assert.equal(card.face.material.map, card.photo.texture);
    assert.equal(card.backFace.material, card.face.material);
    assert.equal(card.backFace.position.z, -card.face.position.z);
    assert.equal(card.backFace.rotation.y, Math.PI);
    assert.ok(Math.abs(card.face.geometry.parameters.width / card.face.geometry.parameters.height - card.photo.width / card.photo.height) < 1e-8);
    card.group.traverse((object: any) => {
      if (object.geometry) object.geometry.addEventListener('dispose', () => geometries.add(object.geometry));
    });
  }
  for (let cycle = 0; cycle < 20; cycle++) {
    cards.update(cycle % 2, cycle);
    for (const card of cards.cards) assert.ok(card.group.position.distanceTo(cycle % 2 ? card.anchor.scatter : card.anchor.tree) <= 0.040001);
  }
  cards.dispose();
  assert.equal(disposedTextures.size, photos.length);
  assert.equal(geometries.size, photos.length * 5);
});

test('local-only lint rejects direct, property, computed, dependency and module-boundary violations', () => {
  for (const text of ["fetch('/upload')", "window.fetch('/upload')", "navigator['sendBeacon']('/upload')",
    "navigator.mediaDevices.getUserMedia({video:true})", "new WebSocket('wss://example.com')",
    "import x from 'https://cdn.example.com/x'", "const image = 'C:/personal/photo.jpg'", "import x from 'express'",
    "await import('express')", "await import(`express`)", "const image = `https://cdn.example.com/x.png`"]) {
    assert.ok(lintSource('src/main.ts', text).length, text);
  }
  assert.ok(lintSource('src/ui/view.ts', "import { ChristmasScene } from '../scene/christmas-scene'").length);
  assert.equal(lintSource('src/ui/view.ts', "import type { SceneState } from '../scene/christmas-scene'").length, 0);
  assert.ok(lintSource('src/scene/layouts.ts', "import { view } from '../ui/view'").length);
  assert.equal(lintSource('src/gesture/landmarker.worker.ts', "type Hook = { import: (url: string) => Promise<void> }; worker.import = async (url) => { await import(url); const state = 'close'; };").length, 0);
  assert.equal(lintSource('src/main.ts', "await import('./config'); const state = 'close';").length, 0);
});
