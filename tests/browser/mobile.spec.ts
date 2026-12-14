import { expect, test, type Page } from '@playwright/test';

test.use({ hasTouch:true, viewport:{width:360,height:800} });
const a = 'tests/fixtures/photo1-landscape.jpg';
const b = 'tests/fixtures/photo2-portrait.jpg';
const bad = 'tests/fixtures/broken.jpg';
async function add(page:Page, photos:string[]) {
  await page.locator('#files').setInputFiles(photos);
  await expect(page.locator('#cancel')).toHaveText('取消');
}
async function chooseFirstBatch(page:Page, photos:string[]) {
  const picker = page.waitForEvent('filechooser');
  await page.locator('#make').click();
  await (await picker).setFiles(photos);
  await expect(page.locator('#cancel')).toHaveText('取消');
}
async function make(page:Page) {
  await chooseFirstBatch(page,[a,b]);
  await page.locator('#done').click();
  await expect(page.locator('#view')).toBeVisible();
}

test('touch entry stays private through edits, rotation, draft, focus and postcard',async({page}) => {
  // Serve the exact built HTML so local HTTP filters cannot inject scripts into the fixture.
  await page.route('**/?renderer=2d', route => route.fulfill({path:'dist/index.html',contentType:'text/html'}));
  const requests:string[]=[];
  page.on('request',r => {
    const url = new URL(r.url());
    if (/^https?:/.test(url.protocol)) requests.push(r.method()+' '+url.origin+url.pathname);
  });
  await page.goto('/?renderer=2d');
  await expect(page.locator('#app')).toHaveAttribute('data-renderer','2d');
  await chooseFirstBatch(page,[a,b,bad]);
  await expect(page.locator('#editor')).not.toContainText('祝福');
  await expect(page.locator('#editor').getByRole('textbox')).toHaveCount(0);
  await expect(page.locator('#progress')).toContainText('成功 2，失败 1');
  await page.locator('#rows .row').last().getByText('设封面').click();
  await page.locator('#remember').check();
  await page.locator('#done').click();
  await expect(page.locator('#status')).toHaveText('已保存在本机');
  await expect(page.locator('#greeting')).toHaveText('愿所有美好如期而至');
  await page.locator('#settings').click();
  await page.locator('#editGreeting').click();
  await page.locator('#message').fill('祝你圣诞快乐🎄'.repeat(8));
  await page.locator('#applyGreeting').click();
  const greeting = '祝你圣诞快乐🎄'.repeat(5) + '祝';
  await expect(page.locator('#greeting')).toHaveText(greeting);
  await page.setViewportSize({width:800,height:360});
  await page.locator('#layout').click();
  await expect(page.locator('#layout')).toHaveText('聚合');
  await page.locator('#list').click();
  await page.locator('#grid button').first().click();
  await page.locator('#prev').click();
  await expect(page.locator('#viewer img')).toHaveAttribute('alt','照片 2/2');
  await page.locator('#return').click();
  await page.setViewportSize({width:320,height:568});
  await page.locator('#edit').click();
  await page.locator('#rows .row').last().getByText('删除').click();
  await expect(page.locator('#rows')).toContainText('★ 封面');
  await page.locator('#cancel').click();
  await page.locator('#export').click();
  await expect.poll(() => page.locator('#preview img').evaluate((img:HTMLImageElement)=>img.naturalWidth), { timeout: 15000 }).toBe(720);
  await page.locator('#shot').click();
  await page.locator('#preview img').click();
  await page.locator('#closeCard').click();
  await page.reload();
  await expect(page.locator('img[src]')).toHaveCount(0);
  await page.locator('#restore').click();
  await expect(page.locator('#greeting')).toHaveText(greeting);
  await page.locator('#edit').click();
  await expect(page.locator('#count')).toHaveText('已选 2/12');
  await page.locator('#cancel').click();
  await page.locator('#settings').click();
  page.once('dialog',d=>d.accept());
  await page.locator('#clear').click();
  await expect(page.locator('#status')).toHaveText('已清除本机作品');
  await page.reload();
  await expect(page.locator('#make')).toBeVisible();
  await expect(page.locator('#restore')).toBeHidden();
  for (const r of requests) {
    expect(r).toMatch(/^GET http:\/\/127\.0\.0\.1:\d+\//);
    expect(r).not.toMatch(/photos\/|mediapipe|models\/|wasm|renderer-.*js/);
  }
});

test('unsupported WebGL keeps batches atomic and counts successful files before excess',async({page})=>{
  await page.addInitScript(()=>{
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(type:string,...args:unknown[]) {
      return type === 'webgl2' ? null : (get as any).call(this,type,...args);
    } as typeof get;
  });
  await page.goto('/');
  await expect(page.locator('#app')).toHaveAttribute('data-renderer','2d');
  await chooseFirstBatch(page,Array(10).fill(a));
  await add(page,[bad,b,a,a]);
  await expect(page.locator('#progress')).toContainText('成功 2，失败 1，超量 1');
  await expect(page.locator('#count')).toHaveText('已选 12/12');
  await page.locator('#done').click();
  await page.locator('#export').click();
  await expect(page.locator('#preview')).toBeVisible();
});

test('3D accepts edits before loading and preserves them after context loss',async({page})=>{
  let resume!:()=>void;
  const wait = new Promise<void>(resolve=> { resume=resolve; });
  await page.route('**/renderer-*.js',async route=>{await wait; await route.continue();});
  await page.goto('/?mode=mobile',{waitUntil:'domcontentloaded'});
  await make(page);
  resume();
  await expect(page.locator('#app')).toHaveAttribute('data-renderer','3d',{timeout:15000});
  await expect(page.locator('canvas')).toHaveCount(1);
  await page.locator('canvas').evaluate(c=>c.dispatchEvent(new Event('webglcontextlost',{cancelable:true})));
  await expect(page.locator('#app')).toHaveAttribute('data-renderer','2d');
  await page.locator('#list').click();
  await expect(page.locator('#grid img')).toHaveCount(2);
});

test('cancel discards a partial batch and denied storage leaves export available',async({page})=>{
  await page.addInitScript(()=>{
    const encode = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function(callback,type,quality) {
      encode.call(this,blob=>setTimeout(()=>callback(blob),80),type,quality);
    };
    IDBObjectStore.prototype.put = () => { throw new DOMException('full','QuotaExceededError'); };
  });
  await page.goto('/?renderer=2d');
  await chooseFirstBatch(page,[a]);
  await page.locator('#files').setInputFiles([a,b,b,a]);
  await expect(page.locator('#progress')).toContainText('2/4');
  await page.locator('#cancel').click();
  await expect(page.locator('#progress')).toContainText('取消');
  await expect(page.locator('#count')).toHaveText('已选 1/12');
  await add(page,[bad]);
  await expect(page.locator('#count')).toHaveText('已选 1/12');
  await add(page,[a]);
  await expect(page.locator('#count')).toHaveText('已选 2/12');
  await page.locator('#remember').check();
  await page.locator('#done').click();
  await expect(page.locator('#status')).toContainText('存储不可用');
  await page.locator('#export').click();
  await expect(page.locator('#preview')).toBeVisible();
});

test('pinch ending on a photo suppresses the tap and the next single tap opens it',async({page})=>{
  await page.goto('/?renderer=2d');
  await chooseFirstBatch(page,[a]);
  await page.locator('#done').click();
  await expect(page.locator('#view')).toBeVisible();
  const box = (await page.locator('canvas').boundingBox())!;
  const x = box.x+box.width/2;
  const y = box.y+box.height/2+Math.min(box.width/0.8,box.height)*0.08;
  const session = await page.context().newCDPSession(page);
  const first = {x,y,id:1};
  await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[first]});
  await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[first,{x:x+50,y,id:2}]});
  await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[first,{x:x+90,y,id:2}]});
  await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await expect(page.locator('#focus')).toBeHidden();
  await page.touchscreen.tap(x,y);
  await expect(page.locator('#focus')).toBeVisible();
  await expect(page.locator('#next')).toBeDisabled();
});

test('demo loads on demand and never replaces the saved work', async({page})=>{
  await page.goto('/?renderer=2d');
  await chooseFirstBatch(page,[a]);
  await page.locator('#remember').check();
  await page.locator('#done').click();
  await expect(page.locator('#status')).toHaveText('已保存在本机');
  await page.reload();
  await page.locator('#demo').click();
  await expect(page.locator('#view')).toBeVisible({timeout:15000});
  await expect(page.locator('#export')).toBeHidden();
  await page.locator('#edit').click();
  await make(page);
  await page.reload();
  await page.locator('#restore').click();
  await page.locator('#list').click();
  await expect(page.locator('#grid img')).toHaveCount(1);
});

test('mobile JPEG orientation, transparent PNG, WebP and postcard cover survive compression', async({page}) => {
  await page.goto('/?renderer=2d');
  await chooseFirstBatch(page,['photo5-large.jpg','photo3-exif6.jpg','animated.png','photo4-alpha.png','photo10-square.webp','animated.webp']
    .map(name=>'tests/fixtures/'+name));
  await expect(page.locator('#progress')).toContainText('成功 4，失败 2');
  const rows = page.locator('#rows .row');
  await rows.nth(1).getByText('设封面').click();
  await rows.nth(1).getByText('上移').click();
  await page.locator('#remember').check();
  await page.locator('#done').click();
  await expect(page.locator('#status')).toHaveText('已保存在本机');
  const sizes = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve,reject)=>{
      const open = indexedDB.open('christmas-tree-mobile');
      open.onsuccess = () => resolve(open.result);
      open.onerror = reject;
    });
    const value = await new Promise<any>((resolve,reject)=>{
      const read = db.transaction('drafts').objectStore('drafts').get('current');
      read.onsuccess = () => resolve(read.result);
      read.onerror = reject;
    });
    db.close();
    const result = [];
    for (const photo of value.photos) {
      const image = await createImageBitmap(photo.display);
      const thumb = await createImageBitmap(photo.preview);
      result.push([image.width,image.height,Math.max(thumb.width,thumb.height),photo.id===value.coverId]);
      image.close();
      thumb.close();
    }
    return result;
  });
  expect(sizes).toEqual([[683,1024,256,true],[1024,768,256,false],[400,300,256,false],[900,900,256,false]]);
  for (let i=0;i<2;i++) {
    await page.locator('#export').click();
    await expect(page.locator('#preview')).toBeVisible();
    const corner = await page.locator('#preview img').evaluate(async (image:HTMLImageElement)=>{
      await image.decode();
      const c = document.createElement('canvas').getContext('2d')!;
      c.drawImage(image,242,500,1,1,0,0,1,1);
      return Array.from(c.getImageData(0,0,1,1).data);
    });
    expect(corner[1]).toBeGreaterThan(corner[0]);
    await page.locator('#closeCard').click();
    await expect(page.locator('#preview img')).not.toHaveAttribute('src',/^blob:/);
  }
});

test.describe('high density mobile screen', () => {
  test.use({ deviceScaleFactor: 3 });
  test('mobile cold start skips demos and gesture assets and resizes a single canvas', async({page})=>{
    const resources:string[]=[];
    page.on('request',r=>resources.push(new URL(r.url()).pathname));
    await page.addInitScript(()=>{
      Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:()=>{
        document.documentElement.dataset.camera='requested';
        throw Error('unexpected camera access');
      }});
    });
    await page.goto('/');
    await expect(page.locator('#app')).toHaveAttribute('data-renderer','3d',{timeout:15000});
    for (const [width,height] of [[320,568],[390,844],[430,932],[800,360],[360,800]]) {
      await page.setViewportSize({width,height});
      await expect(page.locator('#make')).toBeInViewport({ratio:1});
      await expect(page.locator('canvas')).toHaveCount(1);
      await expect.poll(()=>page.locator('canvas').evaluate((el:HTMLCanvasElement)=>
        el.height>0 && Math.abs(el.width - el.clientWidth *
          Math.min(2.5, Math.sqrt(1_600_000 / (el.clientWidth * el.clientHeight))))<1)).toBe(true);
    }
    expect(resources.filter(path=>/\/photos\/|mediapipe|models\/|wasm|landmarker/.test(path))).toEqual([]);
    await expect(page.locator('html')).not.toHaveAttribute('data-camera','requested');
    await page.locator('#settings').click();
    await page.locator('#power').check();
    await page.locator('#back').click();
    const width = () => page.locator('canvas').evaluate((el:HTMLCanvasElement)=>el.width);
    await expect.poll(width).toBe(450);
    await page.locator('#settings').click();
    await page.locator('#switch').click();
    await expect.poll(width).toBe(720);
  });
});
