import './mobile.css';
import { flat, type Renderer } from './fallback';
import { characters, commit, defaultGreeting, edit, limit, repairCover, validDraft, type TreeWork } from './model';
import { markup, photoURL, release, wipe } from './view';
import { batch, examples } from './import';
import { draft } from './storage';
import { postcard, imageOf } from './art';
import { touch } from './touch';
import type { LayoutMode } from '../config';
import type { mobileGestures } from './gestures';
import type { GestureScene } from '../interaction/coordinator';

export function start() {
  const root = document.querySelector<HTMLElement>('#app')!;
  root.classList.add('mobile');
  root.innerHTML = markup;
  const get = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>('#' + id)!;
  const button = (id: string) => get<HTMLButtonElement>(id);
  const input = (id: string) => get<HTMLInputElement>(id);
  const dialog = (id: string) => get<HTMLDialogElement>(id);
  const status = get('status');
  const notice = (message: string) => { status.textContent = message; };
  const life = new AbortController();
  const { signal } = life;
  const stage = get('stage');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const editor = dialog('editor'), viewer = dialog('focus'), preview = dialog('preview');
  const remember = input('remember'), files = input('files'), message = input('message');
  const power = input('power');
  let work: TreeWork | null = null, saved: TreeWork | null = null, copy = edit(null);
  let demo = false, dirty = false, exists = false, storing = false;
  let job: AbortController | undefined, renderer: Renderer | undefined;
  let surface = new AbortController(), reset = () => {};
  let renderRevision = 0;
  let gestures: ReturnType<typeof mobileGestures> | undefined;
  let emptyLayout: LayoutMode = 'TREE';
  const layout = () => work?.layout ?? emptyLayout;

  function pause() {
    renderer?.pause?.(document.hidden || !!root.querySelector('dialog[open]') || !!job);
  }
  function show(id: string) {
    if (id !== 'focus' && gestures) gestures.stop();
    reset();
    dialog(id).showModal();
    pause();
  }
  function close(id: string) {
    dialog(id).close();
    pause();
  }
  function hint() {
    notice(renderer?.zoom ? '单指旋转 · 双指缩放' + (work ? ' · 点照片查看' : '') :
      work ? '平面模式 · 点照片查看' : '');
  }
  async function apply() {
    const token = ++renderRevision;
    try { await renderer?.apply(work, layout()); }
    catch {
      if (signal.aborted || token !== renderRevision) return;
      if (renderer?.zoom) void mount(true);
      else notice('无法显示部分照片，请尝试重新编辑。');
    }
  }
  async function mount(useFlat: boolean) {
    gestures?.dispose();
    gestures = undefined;
    button('gestureMenu').disabled = true;
    surface.abort();
    surface = new AbortController();
    const lifetime = surface.signal;
    renderRevision++;
    renderer?.dispose();
    renderer = undefined;
    reset = () => {};
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-label', '圣诞树');
    stage.replaceChildren(canvas);
    root.dataset.renderer = 'loading';
    button('switch').textContent = useFlat ? '重试 3D' : '切换平面模式';
    get('suggest').hidden = true;
    const fallback = () => {
      if (!lifetime.aborted) {
        void mount(true);
        notice('3D 暂不可用，已切换平面模式。');
      }
    };
    try {
      if (useFlat) renderer = flat(canvas);
      else {
        const context = canvas.getContext('webgl2', { alpha: true, antialias: false });
        if (!context) return fallback();
        canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); fallback(); }, { signal: lifetime });
        const { create3D } = await import('./renderer');
        if (lifetime.aborted) {
          context.getExtension('WEBGL_lose_context')?.loseContext();
          return;
        }
        renderer = create3D(canvas, context, action => {
          if (action === 'suggest') get('suggest').hidden = false;
          else {
            power.checked = true;
            renderer?.economy?.(true);
            notice('已自动切换省电模式');
          }
        }, fallback);
        renderer.economy?.(power.checked);
      }
      root.dataset.renderer = useFlat ? '2d' : '3d';
      button('gestureMenu').disabled = false;
      power.disabled = useFlat;
      reset = touch(canvas, renderer, focus, lifetime);
      pause();
      hint();
      await apply();
    } catch {
      if (lifetime.aborted) return;
      if (!useFlat) fallback();
      else {
        stage.textContent = '当前环境无法绘图，请使用系统浏览器重新打开。';
        const reload = document.createElement('button');
        reload.textContent = '重新打开';
        reload.onclick = () => location.reload();
        stage.append(reload);
      }
    }
  }

  function update() {
    get('home').hidden = !!work;
    get('view').hidden = !work;
    get('greeting').textContent = work?.greeting ?? defaultGreeting;
    get('layout').textContent = work?.layout === 'SCATTER' ? '聚合' : '散开';
    get('edit').textContent = demo ? '返回' : '编辑';
    get('export').hidden = get('share').hidden = demo;
    get('restore').hidden = !saved;
    get('make').textContent = saved ? '新建圣诞树' : '制作我的圣诞树';
    get('clear').hidden = !exists;
    hint();
    void apply();
  }

  let readable = true;
  const ready = draft('read').then(value => {
    if (signal.aborted) return;
    exists = value !== undefined;
    saved = validDraft(value);
    get('restore').hidden = !saved;
    get('clear').hidden = !exists;
    if (saved) get('make').textContent = '新建圣诞树';
    else if (exists) notice('本机草稿无法读取，新建作品不会自动覆盖。');
  }).catch(() => { readable = false; notice('本机存储不可用，仍可制作贺卡。'); });

  async function save(next: TreeWork | null) {
    storing = true;
    button('layout').disabled = button('edit').disabled = button('clear').disabled = button('done').disabled = true;
    try {
      if (next) await draft('write', next);
      else await draft('clear');
      if (signal.aborted) return;
      saved = next;
      exists = !!saved;
      dirty = !!work && !demo && work !== saved;
      get('restore').hidden = !saved;
      get('clear').hidden = !exists;
      get('make').textContent = saved ? '新建圣诞树' : '制作我的圣诞树';
      notice(next ? '已保存在本机' : '已清除本机作品');
    } catch {
      notice(next ? '本机空间不足或存储不可用，请先保存贺卡。' : '清除失败，请重试。');
    } finally {
      storing = false;
      if (!signal.aborted) {
        button('layout').disabled = button('edit').disabled = button('clear').disabled = false;
        if (editor.open) rows();
      }
    }
  }

  function rows() {
    const list = get('rows');
    wipe(list);
    const n = copy.photos.length;
    get('count').textContent = '已选 ' + n + '/12';
    button('done').disabled = !n || !!job || storing;
    button('add').disabled = n >= limit || !!job;
    get('cancel').textContent = job ? '取消导入' : '取消';
    copy.photos.forEach((p,i) => {
      const row = document.createElement('div');
      row.className = 'row';
      const image = new Image();
      image.alt = '照片 ' + (i+1);
      photoURL(image,p.preview);
      row.append(image);
      function action(label: string, change: () => void, disabled = false) {
        const b = document.createElement('button');
        b.textContent = label;
        b.disabled = disabled || !!job;
        b.onclick = () => { change(); repairCover(copy); rows(); };
        row.append(b);
      }
      action(p.id === copy.coverId ? '★ 封面' : '设封面', () => { copy.coverId = p.id; });
      function move(to: number) { copy.photos.splice(to, 0, ...copy.photos.splice(i, 1)); }
      action('上移', () => move(i-1), i === 0);
      action('下移', () => move(i+1), i === n-1);
      action('删除', () => copy.photos.splice(i, 1));
      list.append(row);
    });
  }
  function greeting() {
    const parts = characters(message.value);
    if (parts.length > 36) message.value = parts.slice(0,36).join('');
    get('length').textContent = Math.min(parts.length,36) + '/36';
  }
  message.oninput = e => { if (!(e as InputEvent).isComposing) greeting(); };
  message.addEventListener('compositionend', greeting);
  function begin() {
    copy = edit(work);
    remember.checked = !!work && work === saved;
    get('progress').textContent = '';
    rows();
    show('editor');
    get('add').focus();
  }
  get('make').onclick = () => {
    begin();
    files.click();
  };
  get('edit').onclick = () => {
    if (demo) { gestures?.stop(); demo = false; work = null; update(); }
    else begin();
  };
  get('add').onclick = () => files.click();
  function cancel() {
    if (job) { job.abort(); return; }
    if (editor.open) {
      wipe(get('rows'));
      copy = edit(null);
      close('editor');
    }
  }
  get('cancel').onclick = cancel;
  get('stop').onclick = cancel;
  async function load(selection: (File | string)[], sample = false) {
    if (!selection.length || job) return;
    const controller = job = new AbortController();
    const output = get(sample ? 'operation' : 'progress');
    if (sample) show('loading');
    else rows();
    try {
      const result = await batch(selection, sample ? limit : limit-copy.photos.length, controller.signal,
        n => { output.textContent = '正在处理 ' + n + '/' + selection.length; });
      if (controller.signal.aborted) return;
      if (sample) {
        if (!result.photos.length) { notice('示例加载失败，请重试。'); return; }
        demo = true;
        work = commit({ ...edit(null), photos: result.photos });
        update();
      } else {
        copy.photos.push(...result.photos);
        repairCover(copy);
        output.textContent = result.message;
      }
    } catch { output.textContent = '本次导入已取消'; }
    finally {
      job = undefined;
      if (!signal.aborted) {
        if (sample) close('loading');
        else rows();
      }
    }
  }
  files.onchange = () => {
    const selection = Array.from(files.files ?? []);
    files.value = '';
    void load(selection);
  };
  get('demo').onclick = () => load(examples(),true);
  get('done').onclick = async () => {
    if (remember.checked) await ready;
    if (signal.aborted || !editor.open || job || !copy.photos.length || storing) return;
    if (remember.checked && readable && exists && !confirm('确定用这棵树覆盖本机草稿？')) return;
    const clear = !remember.checked && !!work && saved === work && confirm('不再记住这棵树。是否同时清除已有草稿？');
    work = commit(copy);
    dirty = true;
    cancel();
    update();
    if (remember.checked && !readable) notice('本机空间不足或存储不可用，请先保存贺卡。');
    else if (remember.checked) await save(work);
    else if (clear) await save(null);
    else notice('仅本次打开有效，离开前请保存贺卡。');
  };
  get('restore').onclick = async () => {
    if (!saved || job) return;
    const controller = job = new AbortController();
    get('operation').textContent = '正在检查本机草稿';
    show('loading');
    const next = edit(saved);
    next.photos = [];
    for (const photo of saved.photos) {
      try {
        await imageOf(photo.preview);
        await imageOf(photo.display);
        next.photos.push(photo);
      } catch { /* Skip damaged photos. */ }
      if (controller.signal.aborted) break;
    }
    job = undefined;
    if (signal.aborted) return;
    close('loading');
    if (controller.signal.aborted) return;
    if (!next.photos.length) { notice('草稿照片无法读取，请新建作品。'); return; }
    repairCover(next);
    work = saved = next;
    update();
  };
  function setLayout(next: LayoutMode) {
    if (storing || layout() === next) return;
    if (!work) {
      emptyLayout = next;
      void apply();
      return;
    }
    const remembered = work === saved;
    work = { ...work, layout: next };
    if (remembered) {
      dirty = true;
      void save(work);
    }
    update();
  }
  get('layout').onclick = () => setLayout(layout() === 'TREE' ? 'SCATTER' : 'TREE');

  let index = 0;
  const large = viewer.querySelector('img')!, card = preview.querySelector('img')!;
  function focus(i: number) {
    if (!work || !work.photos[i]) return;
    index = i;
    photoURL(large, work.photos[i].display);
    large.alt = '照片 ' + (i+1) + '/' + work.photos.length;
    button('prev').disabled = button('next').disabled = work.photos.length === 1;
    if (!viewer.open) show('focus');
  }
  function next(direction: number) {
    const count = work?.photos.length ?? 0;
    if (count > 1) focus((index+direction+count)%count);
  }
  function leaveFocus() { release(large); close('focus'); }
  const help = dialog('gestureHelp');
  get('gestureMenu').onclick = async () => {
    if (gestures?.active) { gestures.stop(); return; }
    const support = get('gestureSupport');
    const enable = button('enableGesture');
    enable.disabled = true;
    get('rotateGuide').hidden = !renderer?.rotate;
    show('gestureHelp');
    if (!window.isSecureContext) {
      support.textContent = '手机摄像头需要 HTTPS 链接。当前 HTTP 页面可继续触摸操作。';
      return;
    }
    if (!navigator.mediaDevices || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined'
      || typeof createImageBitmap === 'undefined') {
      support.textContent = '当前环境不支持手势识别，请使用系统浏览器打开或继续触摸操作。';
      return;
    }
    const lifetime = surface.signal;
    support.textContent = '正在准备手势控制…';
    try {
      const { mobileGestures } = await import('./gestures');
      if (lifetime.aborted || !help.open) return;
      gestures ??= mobileGestures(root, {
        get state(): GestureScene['state'] {
          return { layout: layout(), autoRotate: !!renderer?.rotate && !reducedMotion.matches,
            transitioning: !!renderer?.transitioning, photoMode: viewer.open ? 'FOCUS' : 'BROWSE',
            focusId: viewer.open ? work?.photos[index]?.id ?? null : null };
        },
        get canBrowse() { return !storing && !job && !root.querySelector('dialog[open]'); },
        get photoIds() { return work?.photos.map(p => p.id) ?? []; },
        getPhoto: id => work?.photos.find(p => p.id === id),
        focusPhoto: id => focus(work?.photos.findIndex(p => p.id === id) ?? -1),
        returnPhoto: leaveFocus,
        setLayout,
        rotate: (x,y) => renderer?.rotate?.(x,y),
      }, () => power.checked || !renderer?.rotate);
      enable.disabled = false;
      support.textContent = '首次开启需加载约 19 MB 识别资源，建议使用 Wi-Fi。';
    } catch {
      support.textContent = '手势组件加载失败，请返回后重试。';
    }
  };
  get('cancelGesture').onclick = () => close('gestureHelp');
  get('enableGesture').onclick = () => {
    close('gestureHelp');
    gestures?.start();
  };
  get('stopFocusGesture').onclick = () => gestures?.stop();
  get('prev').onclick = () => next(-1);
  get('next').onclick = () => next(1);
  get('return').onclick = leaveFocus;
  let swipe: PointerEvent | undefined;
  const area = get('viewer');
  area.onpointerdown = e => { swipe = e.isPrimary ? e : undefined; };
  area.onpointercancel = () => { swipe = undefined; };
  area.onpointerup = e => {
    if (!swipe || swipe.pointerId !== e.pointerId) return;
    const dx = e.clientX-swipe.clientX, dy = e.clientY-swipe.clientY;
    swipe = undefined;
    if (Math.abs(dx)>=40 && Math.abs(dx)>=1.5*Math.abs(dy)) next(dx<0 ? 1 : -1);
    else if (e.target === area && Math.hypot(dx,dy)<8) leaveFocus();
  };
  const leaveList = () => { wipe(get('grid')); close('gallery'); };
  get('closeList').onclick = leaveList;
  get('list').onclick = () => {
    work?.photos.forEach((p,i) => {
      const b = document.createElement('button'), image = new Image();
      image.alt = '照片 ' + (i+1);
      photoURL(image,p.preview);
      b.append(image);
      b.onclick = () => { leaveList(); focus(i); };
      get('grid').append(b);
    });
    show('gallery');
  };

  get('export').onclick = async () => {
    if (!work || demo || job) return;
    const controller = job = new AbortController();
    get('operation').textContent = '图片会包含你选中的封面照片和祝福';
    show('loading');
    try {
      const blob = await postcard(work);
      if (!controller.signal.aborted) {
        photoURL(card,blob);
        close('loading');
        show('preview');
      }
    } catch { notice('生成失败，请缩短祝福或换一张封面后重试。'); }
    finally {
      job = undefined;
      if (!signal.aborted) {
        if (dialog('loading').open) close('loading');
        pause();
      }
    }
  };
  function leaveCard() {
    release(card);
    preview.classList.remove('shot');
    close('preview');
  }
  get('closeCard').onclick = leaveCard;
  get('shot').onclick = () => preview.classList.add('shot');
  card.onclick = () => preview.classList.remove('shot');

  get('settings').onclick = () => {
    get('editGreeting').hidden = !work || demo || storing;
    show('options');
  };
  get('editGreeting').onclick = () => {
    if (!work || demo || storing) return;
    message.value = work.greeting;
    greeting();
    close('options');
    show('greetingEditor');
  };
  get('cancelGreeting').onclick = () => close('greetingEditor');
  get('applyGreeting').onclick = () => {
    if (!work || demo || storing) return;
    close('greetingEditor');
    const next = commit({ ...work, greeting: message.value });
    if (next.greeting === work.greeting) return;
    const remembered = work === saved;
    work = next;
    dirty = true;
    get('greeting').textContent = work.greeting;
    if (remembered) void save(work);
  };
  get('back').onclick = () => close('options');
  get('clear').onclick = async () => {
    if (storing || !confirm('确定清除本机草稿？当前页面仍可继续欣赏。')) return;
    close('options');
    await save(null);
  };
  get('desktop').onclick = () => {
    if (confirm('切换前请保存贺卡，未保存的作品将丢失。继续切换？')) {
      dirty = false;
      location.search = 'mode=desktop';
    }
  };
  power.onchange = () => renderer?.economy?.(power.checked);
  get('switch').onclick = () => {
    close('options');
    void mount(root.dataset.renderer !== '2d');
  };
  get('suggest').onclick = () => mount(true);
  const exits: Record<string, () => void> = {
    gestureHelp: () => close('gestureHelp'),
    options: () => close('options'), editor: cancel, greetingEditor: () => close('greetingEditor'),
    focus: leaveFocus, gallery: leaveList,
    preview: leaveCard, loading: cancel,
  };
  root.querySelectorAll('dialog').forEach(d => {
    d.oncancel = e => { e.preventDefault(); exits[d.id](); };
  });
  document.addEventListener('visibilitychange', () => { swipe = undefined; pause(); }, { signal });
  window.addEventListener('beforeunload', e => {
    if (dirty || editor.open) { e.preventDefault(); e.returnValue = true; }
  }, { signal });
  function fit() {
    const viewport = window.visualViewport;
    if (!viewport || viewport.scale !== 1) return;
    const panel = dialog('greetingEditor');
    panel.style.maxHeight = viewport.height*0.8 + 'px';
    panel.style.bottom = Math.max(0,innerHeight-viewport.height-viewport.offsetTop) + 'px';
    if (document.activeElement === message) message.scrollIntoView({ block: 'nearest' });
  }
  window.visualViewport?.addEventListener('resize', fit, { signal });
  update();
  root.dataset.ready = 'true';
  const flatOnly = new URLSearchParams(location.search).get('renderer') === '2d';
  // Give the editor a chance to paint before the browser allocates WebGL.
  const startup = requestAnimationFrame(() => {
    setTimeout(() => {
      if (!signal.aborted && !stage.childElementCount) void mount(flatOnly);
    }, 0);
  });

  function dispose() {
    if (signal.aborted) return;
    life.abort();
    cancelAnimationFrame(startup);
    job?.abort();
    gestures?.dispose();
    surface.abort();
    renderer?.dispose();
    renderer = undefined;
    wipe(root);
    root.classList.remove('mobile');
    delete root.dataset.ready;
  }
  window.addEventListener('pagehide', e => { if (!e.persisted) dispose(); }, { signal });
  return dispose;
}
