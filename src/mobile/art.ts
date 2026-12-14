import { characters, type TreeWork } from './model';
import { jpeg } from './import';

type Pen = CanvasRenderingContext2D;
export async function imageOf(blob: Blob) {
  const image = new Image();
  const url = URL.createObjectURL(blob);
  try {
    image.src = url;
    await image.decode();
    return image;
  } finally { URL.revokeObjectURL(url); }
}

export function frame(c: Pen, image: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const k = Math.min(w / image.naturalWidth, h / image.naturalHeight);
  const width = image.naturalWidth * k, height = image.naturalHeight * k;
  const edge = Math.max(2, Math.min(w, h) * 0.035);
  const left = x - width / 2, top = y - height / 2;
  c.fillStyle = '#ffe4a3';
  c.fillRect(left - edge, top - edge, width + 2 * edge, height + 2 * edge);
  c.drawImage(image, left, top, width, height);
  return { left: left - edge, top: top - edge, right: left + width + edge, bottom: top + height + edge };
}

export function lights(c: Pen, width: number, height: number, tree = true) {
  let seed = 1225;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  c.save();
  function dot(x: number, y: number, r: number, color: string) {
    c.fillStyle = color;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
  }
  for (let i = 0; i < 130; i++) dot(random()*width, random()*height, random()*1.4, '#fff4d684');
  if (tree) {
    const size = Math.min(width / 0.8, height);
    c.translate(width/2, (height-size)/2);
    c.scale(size / 500, size / 500);
    // Reuse a small halo instead of running a separate blur for every light.
    const halo = document.createElement('canvas');
    halo.width = halo.height = 40;
    const glow = halo.getContext('2d')!;
    const gold = glow.createRadialGradient(20,20,0,20,20,20);
    gold.addColorStop(0,'#ffb63588');
    gold.addColorStop(1,'#ffb63500');
    glow.fillStyle = gold;
    glow.fillRect(0,0,40,40);
    for (let i = 0; i < 1150; i++) {
      const t = Math.sqrt(random());
      const x = (random() - 0.5)*350*t, y = 60+395*t;
      if (i%3 === 0) c.drawImage(halo,x-8,y-8,16,16);
      dot(x, y, i%23 ? random()*2 : 5,
        i%23 ? (i%3 ? '#ffc364af' : '#ffefb2') : '#ce3545');
    }
    for (let row = 1; row <= 5; row++) {
      for (let i = -30; i <= 30; i++) {
        const x = i/30;
        const y = 55+row*74+row*(1-x*x)*8;
        c.drawImage(halo,x*row*34-7,y-7,14,14);
        dot(x*row*34, y, 1.9, '#fff3bc');
      }
    }
    halo.width = 0;
    c.shadowColor = '#ffb635';
    c.shadowBlur = size / 70;
    c.beginPath();
    for (let i=0; i<10; i++) {
      const angle = Math.PI*i/5, radius = i%2 ? 12 : 26;
      c.lineTo(Math.sin(angle)*radius, 41-Math.cos(angle)*radius);
    }
    c.fillStyle = '#ffe496';
    c.fill();
  }
  c.restore();
}

export function wrap(text: string, width: number, measure: (value: string) => number) {
  const lines = [''];
  for (const char of characters(text)) {
    const index = lines.length - 1;
    if (measure(char) > width) throw new Error('文字过宽');
    if (measure(lines[index] + char) > width) lines.push(char);
    else lines[index] += char;
  }
  return lines;
}

export async function postcard(work: TreeWork) {
  const photo = await imageOf(work.photos.find(p => p.id === work.coverId)!.display);
  for (const width of [720, 540]) {
    const canvas = document.createElement('canvas');
    try {
      canvas.width = width;
      canvas.height = width*16/9;
      const c = canvas.getContext('2d')!;
      c.scale(width/720, width/720);
      const sky = c.createRadialGradient(360, 600, 0, 360, 600, 730);
      sky.addColorStop(0, '#234c65');
      sky.addColorStop(1, '#04132a');
      c.fillStyle = sky;
      c.fillRect(0, 0, 720, 1280);
      c.strokeStyle = '#ddbb79';
      c.strokeRect(28, 28, 664, 1224);
      c.fillStyle = '#ffdf9c';
      c.textAlign = 'center';
      c.font = 'italic 68px Georgia, serif';
      c.fillText('Merry Christmas', 360, 150, 620);
      c.font = '24px serif';
      c.fillText('✦   圣 诞 快 乐   ✦', 360, 210);
      c.save();
      c.translate(0, 230);
      lights(c, 720, 765);
      c.restore();
      frame(c, photo, 360, 686, 414, 405);
      for (let size = 42; size >= 26; size -= 2) {
        c.font = size + 'px sans-serif';
        const lines = wrap(work.greeting, 624, s => c.measureText(s).width);
        if (lines.length * size * 1.4 > 214) continue;
        lines.forEach((line, i) => c.fillText(line, 360, 1126 + (i-(lines.length-1)/2)*size*1.4));
        return await jpeg(canvas, 0.88);
      }
      throw new Error('请缩短祝福语');
    } catch (error) { if (width === 540) throw error; }
    finally { canvas.width = 0; }
  }
  throw new Error('生成失败');
}
