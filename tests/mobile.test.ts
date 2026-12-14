import test from 'node:test';
import assert from 'node:assert/strict';
import { useMobile } from '../src/mobile/mode';
import { characters, commit, defaultGreeting, edit, validDraft } from '../src/mobile/model';
import { FrameMonitor, renderRatio } from '../src/mobile/quality';
import { pinch } from '../src/mobile/touch';
import { wrap } from '../src/mobile/art';
import { readFileSync } from 'node:fs';
import { decodeHint } from '../src/photos/prepare';

test('mobile rendering follows pixel density and limits large surfaces', () => {
  assert.equal(renderRatio(390,579,3,'normal'), 2.5);
  assert.equal(renderRatio(390,579,2,'normal'), 2);
  assert.equal(renderRatio(390,579,1,'normal'), 1);
  assert.equal(renderRatio(390,579,3,'economy'), 1.25);
  assert.equal(renderRatio(390,579,3,'flat'), 2);
  assert.ok(renderRatio(820,1150,3,'normal') ** 2 * 820 * 1150 <= 1_600_000);
});

test('large JPEGs request bounded decoding without resizing EXIF-rotated images twice', async () => {
  const hint = (name: string) => decodeHint(new Blob([readFileSync('tests/fixtures/'+name+'.jpg')]), 1024);
  assert.deepEqual(await hint('photo5-large'), { resizeWidth: 1024 });
  assert.deepEqual(await hint('photo2-portrait'), { resizeHeight: 1024 });
  assert.deepEqual(await hint('photo3-exif6'), {});
  assert.deepEqual(await hint('broken'), {});
});

test('mobile routing requires touch and respects explicit overrides', () => {
  assert.equal(useMobile(null,480,false,0,true),false);
  assert.equal(useMobile('desktop',390,true,5,false),false);
  assert.equal(useMobile('mobile',1100,false,0,true),true);
  assert.equal(useMobile('bad',820,false,5,false),true);
  assert.equal(useMobile(null,900,true,5,false),false);
});

test('editing leaves committed order intact and repairs deleted cover and damaged drafts', () => {
  const blob = new Blob(['test'], { type: 'image/jpeg' });
  const photos = ['a','b'].map(id => ({id,width:100,height:90,display:blob,preview:blob}));
  const work = commit({...edit(null),photos});
  assert.equal(work.greeting,defaultGreeting);
  const copy = edit(work);
  copy.photos.shift();
  assert.equal(commit(copy).coverId,'b');
  assert.equal(work.coverId,'a');
  assert.equal(validDraft({...work,version:2}),null);
  assert.equal(validDraft({...work,photos:[null,photos[1]]})?.coverId,'b');
  assert.throws(() => commit({...work,photos:[photos[0],photos[0]]}));
  assert.throws(() => commit(edit(null)));
});

test('greetings preserve emoji clusters across wrapping and clipping', () => {
  const text = '圣诞🎅🏽'.repeat(13);
  assert.equal(characters(text).length,39);
  const lines = wrap(text,5,s => characters(s).length);
  assert.equal(lines.join(''),text);
  assert.equal(lines.length,8);
});

test('frame monitor ignores warmup, interrupted windows and single slow windows', () => {
  const monitor = new FrameMonitor();
  const samples = (start:number, end:number, interval:number, low=false) => {
    const actions = [];
    for (let t=start;t<=end;t+=interval) {
      const action = monitor.sample(t,low);
      if (action) actions.push(action);
    }
    return actions;
  };
  assert.deepEqual(samples(0,6000,100),[]);
  assert.deepEqual(samples(6020,9000,20),[]);
  assert.deepEqual(samples(9100,12000,100),[]);
  monitor.reset();
  assert.deepEqual(samples(20000,29000,100),['economy']);
  assert.deepEqual(samples(30000,39000,100,true),['suggest']);
  assert.ok(pinch(100,120)<0 && pinch(120,100)>0);
});
