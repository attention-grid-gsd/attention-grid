import './composer.css';
import { tileUrl } from './images.js';

const el = id => document.getElementById(id);
const dialog = el('studio'), poster = el('poster');
let layers = [], active, redraw, drag;
const history = [];
const rad = a => a * Math.PI / 180;
export const selected = id => layers.some(l => l.item.id === id);

function remember() {
  history.push({ layers: layers.map(l => ({ ...l })), id: active?.item.id, paper: el('paper').value });
  if (history.length > 25) history.shift();
  el('undo').disabled = false;
}

export function collect(item, draw) {
  redraw = draw;
  if (selected(item.id)) return remove(layers.find(l => l.item.id === item.id));
  if (layers.length >= 12) {
    el('picked').textContent = '12 / 12 · Remove one first';
    return;
  }
  remember();
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = img.onerror = refresh;
  img.src = tileUrl(item);
  const n = layers.length;
  active = { item, img, x: [50,28,73,27,71,50][n%6], y: [62,32,89,90,30,60][n%6],
    size: n ? 43 : 63, angle: [0,-9,7,4,-6,12][n%6] };
  layers.push(active);
  refresh();
}

function remove(l) {
  remember();
  layers.splice(layers.indexOf(l),1);
  if (l === active) active = layers.at(-1);
  if (!active && dialog.open) dialog.close();
  refresh();
}

function render(target, editing) {
  const g = target.getContext('2d');
  g.setTransform(20,0,0,20,0,0);
  g.fillStyle = el('paper').value;
  g.fillRect(0,0,100,125);
  for (const l of layers) {
    if (!l.img.naturalWidth) continue;
    g.save();
    g.translate(l.x,l.y);
    g.rotate(rad(l.angle));
    g.drawImage(l.img,-l.size/2,-l.size/2,l.size,l.size);
    g.restore();
  }
  if (editing && active) {
    const {x,y,angle,size} = active;
    g.save();
    g.translate(x,y); g.rotate(rad(angle));
    g.strokeStyle = '#214bff'; g.lineWidth = .45;
    g.strokeRect(-size/2,-size/2,size,size);
    g.restore();
  }
}

function preview() {
  if (dialog.open) render(poster,true);
}

function refresh() {
  const n = layers.length;
  el('picked').textContent = n + ' / 12';
  el('compose').disabled = !n;
  for (const id of ['palette','layers']) {
    const list = el(id);
    list.replaceChildren();
    for (const l of layers) {
      const b = document.createElement('button');
      const name = l.item.title || l.item.creator || l.item.id;
      b.title = (id === 'palette' ? 'Remove ' : 'Select ') + name;
      b.setAttribute('aria-label',b.title);
      b.classList.toggle('current',l === active);
      b.append(l.img.cloneNode());
      b.onclick = () => {
        if (id === 'palette') remove(l);
        else { active = l; refresh(); }
      };
      list.append(b);
    }
  }
  redraw?.();
  if (!active) return;
  el('scale').value = active.size;
  el('angle').value = active.angle;
  el('caption').textContent = active.item.credit || active.item.id;
  el('undo').disabled = !history.length;
  el('lower').disabled = active === layers[0];
  el('raise').disabled = active === layers.at(-1);
  const failed = layers.some(l => l.img.complete && !l.img.naturalWidth);
  el('png').disabled = layers.some(l => !l.img.naturalWidth);
  el('notice').textContent = failed ? 'Image unavailable. Remove it or try again.' : el('png').disabled ? 'Loading images…' : '';
  preview();
}

el('compose').onclick = () => { dialog.showModal(); refresh(); };
el('back').onclick = () => dialog.close();
el('remove').onclick = () => remove(active);
el('undo').onclick = () => {
  const last = history.pop();
  if (!last) return;
  layers = last.layers;
  active = layers.find(l => l.item.id === last.id);
  el('paper').value = last.paper;
  if (!active) dialog.close();
  refresh();
};
for (const id of ['lower','raise']) el(id).onclick = () => {
  remember();
  layers.splice(layers.indexOf(active),1);
  if (id === 'lower') layers.unshift(active);
  else layers.push(active);
  refresh();
};
for (const id of ['scale','angle','paper']) {
  const input = el(id);
  input.onpointerdown = remember;
  input.onkeydown = e => { if (e.key.startsWith('Arrow') && !e.repeat) remember(); };
  input.oninput = () => {
    if (id !== 'paper') active[id === 'scale' ? 'size' : 'angle'] = +input.value;
    preview();
  };
}

function point(e) {
  const r = poster.getBoundingClientRect();
  return [(e.clientX-r.left)*100/r.width,(e.clientY-r.top)*125/r.height];
}
poster.onpointerdown = e => {
  if (drag || e.button !== 0) return;
  const [x,y] = point(e);
  const hit = [...layers].reverse().find(l => {
    const c = Math.cos(rad(l.angle)), s = Math.sin(rad(l.angle));
    const dx = x-l.x, dy = y-l.y;
    return Math.max(Math.abs(dx*c+dy*s),Math.abs(dy*c-dx*s)) <= l.size/2;
  });
  if (!hit) return;
  active = hit;
  drag = { id:e.pointerId, dx:x-hit.x, dy:y-hit.y };
  poster.setPointerCapture(e.pointerId);
  refresh();
};
poster.onpointermove = e => {
  if (e.pointerId !== drag?.id) return;
  if (!drag.saved) { remember(); drag.saved = true; }
  const [x,y] = point(e);
  active.x = Math.max(0,Math.min(100,x-drag.dx));
  active.y = Math.max(0,Math.min(125,y-drag.dy));
  preview();
};
poster.onlostpointercapture = () => { drag = null; };
el('png').onclick = () => {
  const out = poster.cloneNode();
  render(out,false);
  out.toBlob(blob => {
    if (!blob) { el('notice').textContent = 'Export failed. Try again.'; return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'my-attention-poster.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href),30000);
  });
};
