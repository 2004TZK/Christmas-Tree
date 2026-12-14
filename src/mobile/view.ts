export const markup = `
<header>
  <button id="settings" aria-label="设置">设置</button>
  <div class="kicker">✧　WINTER MEMORIES　✧</div>
  <h1>Merry Christmas</h1>
  <p id="greeting"></p>
</header>
<section id="stage" aria-label="圣诞相册"></section>
<footer>
  <p id="status" role="status"></p>
  <button hidden id="suggest">切换流畅的平面模式</button>
  <div id="home">
    <button hidden id="restore">继续上次作品</button>
    <div class="actions"><button id="make" class="primary">制作我的圣诞树</button><button id="demo">看示例</button></div>
    <small>照片仅在本机处理</small>
  </div>
  <div id="view" hidden>
    <div class="actions"><button id="edit">编辑</button><button id="layout">散开</button>
      <button id="list">照片列表</button><button id="export" class="primary">生成贺卡</button></div>
    <small id="share">转发网页让朋友也来做，分享贺卡让朋友看到你的作品</small>
  </div>
</footer>
<dialog id="editor">
  <h2>添加照片</h2>
  <section class="scroll">
    <input type="file" id="files" accept=".jpg,.jpeg,.png,.webp,.heic,.heif" multiple hidden>
    <button id="add">＋ 添加照片</button> <span id="count"></span>
    <small>照片仅在本机处理，可分批添加，最多 12 张。</small>
    <p id="progress" role="status"></p>
    <div id="rows"></div>
    <label class="check"><input type="checkbox" id="remember">记住这棵树</label>
    <small>仅保存在当前浏览器。清理微信缓存或换设备可能丢失草稿。</small>
  </section>
  <div class="actions"><button id="cancel">取消</button><button class="primary" id="done">完成</button></div>
</dialog>
<dialog id="options">
  <h2>相册设置</h2>
  <section class="scroll">
    <label class="check"><input id="power" type="checkbox">省电模式</label>
    <button id="switch"></button>
    <button id="editGreeting" hidden>修改祝福语</button>
    <button id="clear">清除本机作品</button>
    <button id="desktop">切换到桌面版</button>
  </section>
  <button class="primary" id="back">返回</button>
</dialog>
<dialog id="greetingEditor">
  <label>祝福语 <span id="length"></span><input id="message" placeholder="愿所有美好如期而至"></label>
  <div class="actions"><button id="cancelGreeting">取消</button><button class="primary" id="applyGreeting">确定</button></div>
</dialog>
<dialog id="gallery"><h2>照片列表</h2><section class="scroll" id="grid"></section><button id="closeList">返回</button></dialog>
<dialog id="focus" class="full">
  <section id="viewer"><img alt="当前照片" draggable="false"></section>
  <div class="actions"><button id="prev">上一张</button><button id="return">返回</button><button id="next">下一张</button></div>
</dialog>
<dialog id="preview" class="full">
  <img alt="圣诞贺卡">
  <section>
    <p>长按图片保存或转发。截图模式下轻点图片恢复按钮。</p>
    <small>在微信菜单转发网页，邀请朋友自己制作。想让朋友看到你的作品，请分享贺卡图片。</small>
    <div class="actions"><button id="shot">全屏截图</button><button id="closeCard">关闭预览</button></div>
  </section>
</dialog>
<dialog id="loading"><p id="operation" role="status"></p><button id="stop">取消</button></dialog>
`;

export function photoURL(image: HTMLImageElement, blob: Blob) {
  release(image);
  image.src = URL.createObjectURL(blob);
}
export function release(image: HTMLImageElement) {
  if (image.src.startsWith('blob:')) URL.revokeObjectURL(image.src);
  image.removeAttribute('src');
}
export function wipe(element: HTMLElement) {
  element.querySelectorAll('img').forEach(release);
  element.replaceChildren();
}
