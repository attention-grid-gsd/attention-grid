import './composer.css';
import { imageUrl, allImagesById, loadMostContext } from './mostView.js';
import { loadManifest } from './images.js';
import { drawnTo } from './ranknet.js';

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
  const img = picture(item);
  const n = layers.length;
  active = { item, img, width:100, height:100, focusX:50, focusY:50, mask:'Rectangle',
    opacity:100, hue:0, saturation:100, brightness:100, blend:'Normal',
    x: [50,28,73,27,71,50][n%6], y: [62,32,89,90,30,60][n%6],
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

function picture(item) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = img.onerror = () => { if (layers.some(l => l.img===img)) refresh(); };
  img.src = imageUrl(item);
  return img;
}
function outline(g,l) {
  const w=l.size*l.width/100, h=l.size*l.height/100;
  g.beginPath();
  if (l.mask==='Ellipse') g.ellipse(0,0,w/2,h/2,0,0,2*Math.PI);
  else g.rect(-w/2,-h/2,w,h);
  return [w,h];
}
function render(target, editing) {
  const g = target.getContext('2d');
  g.setTransform(target.width/100,0,0,target.height/125,0,0);
  g.fillStyle = el('paper').value;
  g.fillRect(0,0,100,125);
  for (const l of layers) {
    if (!l.img.naturalWidth) continue;
    g.save();
    g.translate(l.x,l.y);
    g.rotate(rad(l.angle));
    const [w,h] = outline(g,l);
    g.clip();
    g.globalAlpha=l.opacity/100;
    g.globalCompositeOperation=l.blend==='Normal'?'source-over':l.blend.toLowerCase();
    g.filter='hue-rotate('+l.hue+'deg) saturate('+l.saturation+'%) brightness('+l.brightness+'%)';
    g.drawImage(l.img,-w/2-(l.size-w)*l.focusX/100,-h/2-(l.size-h)*l.focusY/100,l.size,l.size);
    g.restore();
  }
  if (editing && active) {
    const {x,y,angle,size} = active;
    g.save();
    g.translate(x,y); g.rotate(rad(angle));
    g.strokeStyle = '#214bff'; g.lineWidth = .45;
    outline(g,active); g.stroke();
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
  for (const key of controls) {
    el(key).value = active[key];
    if(el(key+'-out')) el(key+'-out').value=active[key]+(key==='angle'||key==='hue'?'°':'%');
  }
  suggestions();
  el('caption').textContent = active.item.credit || active.item.id;
  el('undo').disabled = !history.length;
  el('lower').disabled = active === layers[0];
  el('raise').disabled = active === layers.at(-1);
  const failed = layers.some(l => l.img.complete && !l.img.naturalWidth);
  el('png').disabled = layers.some(l => !l.img.naturalWidth);
  el('sculpture').disabled = el('png').disabled;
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
const controls=['mask','blend'];
for (const [group,defs] of Object.entries({
  transform:[['size','Size',10,150],['angle','Rotation',-180,180],['width','Crop width',10,100],['height','Crop height',10,100],['focusX','Focus X',0,100],['focusY','Focus Y',0,100]],
  colour:[['opacity','Opacity',0,100],['hue','Hue',-180,180],['saturation','Saturation',0,200],['brightness','Brightness',20,180]]
})) for (const [key,label,min,max] of defs) {
  controls.push(key);
  el(group).insertAdjacentHTML('beforeend','<label>'+label+'<input aria-label="'+label+'" id="'+key+'" type="range" min="'+min+'" max="'+max+'"><output id="'+key+'-out"></output></label>');
}
for (const id of [...controls,'paper']) {
  const input = el(id);
  input.onpointerdown = remember;
  input.onkeydown = e => { if (/^(Arrow|Page|Home|End)/.test(e.key) && !e.repeat) remember(); };
  input.oninput = () => {
    if (id !== 'paper') active[id] = input.type==='range' ? +input.value : input.value;
    if(el(id+'-out')) el(id+'-out').value=input.value+(id==='angle'||id==='hue'?'°':'%');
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
    const u=(dx*c+dy*s)*200/l.size/l.width, v=(dy*c-dx*s)*200/l.size/l.height;
    return l.mask==='Ellipse' ? u*u+v*v<=1 : Math.max(Math.abs(u),Math.abs(v))<=1;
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
  if(model) return model.png();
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

let context, ranked=[], revision=0;
// '#build=' (from "Build your own" next to a visitor's composite): {k: kept ids, l: let-go ids}. The poster
// starts from the images they kept; RankNet, trained on their session, suggests found images to swap in.
const build = (() => { try { return location.hash.startsWith('#build=') ? JSON.parse(decodeURIComponent(location.hash.slice(7))) : null; } catch { return null; } })();
const personal = location.hash.startsWith('#rank=') || !!build;
function assets() {
  return context ||= Promise.all([loadManifest().then(allImagesById),loadMostContext({withFragments:false})]);
}
async function suggestions() {
  const seq=++revision;
  if (!dialog.open || !active) return;
  const box=el('choices'), mode=el('method').value;
  box.textContent='Finding alternatives…';
  try {
    const [all,ctx]=await assets();
    if(seq!==revision) return;
    const v=ctx?.imageVectors.get(active.item.id);
    if(!v) throw Error();
    let choices=ranked;
    if(mode!=='rank') {
      const scores=[];
      for(const [id,vec] of ctx.imageVectors) {
        if(!all[id] || selected(id)) continue;
        let dot=0;
        for(let i=0;i<v.length;i++) dot+=v[i]*vec[i];
        scores.push({id,dot});
      }
      choices=scores.sort((a,b)=>mode==='near'?b.dot-a.dot:a.dot-b.dot).map(x=>all[x.id]);
    }
    box.replaceChildren();
    for(const item of choices.filter(i=>!selected(i.id)).slice(0,4)) {
      const b=document.createElement('button'), img=new Image();
      img.src=imageUrl(item); img.alt='';
      b.title='Replace with '+(item.title || item.creator || item.id);
      b.setAttribute('aria-label',b.title);
      b.append(img);
      b.onclick=()=>{remember();active.item=item;active.img=picture(item);refresh();};
      box.append(b);
    }
    if(!box.childElementCount) box.textContent='No more matches.';
  } catch { if(seq===revision) box.textContent='No embeddings available. You can still edit manually.'; }
}
el('method').onchange=suggestions;

async function startRanked() {
  const btn=el('ai-start');
  btn.disabled=true;
  try {
    const [all,ctx]=await assets();
    let ids;
    const found=[...ctx.pool].filter(([,pool])=>pool==='found').map(([id])=>id);
    if(build) {
      const items=[...(build.k||[]).map(id=>({id,kept:true})),...(build.l||[]).map(id=>({id,kept:false}))];
      ids=drawnTo(items,ctx.imageVectors,found,{zoneOf:ctx.zoneOf,n:30,seed:'build'})?.top.map(x=>x.id)||[];
    } else if(personal) {
      ids=JSON.parse(decodeURIComponent(location.hash.slice(6)));
    } else {
      const data=await fetch('/demo/visitors.json').then(r=>r.json());
      const rows=data.v_most_exposures;
      const items=rows.filter(r=>r.session_key===rows[0].session_key).map(r=>({id:r.image_id,kept:r.attended}));
      ids=drawnTo(items,ctx.imageVectors,found,{zoneOf:ctx.zoneOf,n:30,seed:'studio-demo'}).top.map(x=>x.id);
    }
    ranked=[...new Set(ids)].filter(id=>ctx.pool.get(id)==='found' && all[id]).map(id=>all[id]);
    const keptItems=build?(build.k||[]).map(id=>all[id]).filter(Boolean):[];
    if(!ranked.length && !keptItems.length) throw Error();
    el('rank-note').textContent=build?'What you kept · RankNet suggests swaps':personal?'Your RankNet picks · editable layout':'Simulated visitor · RankNet demo';
    el('method').options[2].disabled=false;
    el('method').options[2].textContent=personal?'RankNet · Your picks':'RankNet · Demo picks';
    el('method').value='rank';
    for(const item of (keptItems.length?keptItems:ranked).slice(0,6)) {
      if(!selected(item.id) && layers.length<12) collect(item,redraw);
    }
    if(!dialog.open) dialog.showModal();
    refresh();
  } catch { el('picked').textContent='RankNet unavailable. Select images manually.'; }
  finally {btn.disabled=false;}
}
el('ai-start').onclick=startRanked;
if(personal) {
  el('ai-start').textContent=build?'My kept images':'My RankNet picks';
  startRanked();
}

let model;
function exitModel() {
  model?.dispose(); model=null; el('poster-title').textContent='My poster';
  el('model').hidden=el('print-options').hidden=true;
  poster.hidden=el('edits').hidden=false;
  el('sculpture').textContent='Sculpture';
  el('stl').disabled=true;
  el('notice').textContent='';
}
dialog.addEventListener('close',exitModel);
el('sculpture').onclick=async()=>{
  if(model) return exitModel();
  el('sculpture').disabled=true;
  try {
    const {buildPreview}=await import('./sculptureView.js');
    if(!dialog.open) return;
    el('model').hidden=el('print-options').hidden=false;
    dialog.scrollTop=0; el('print-options').parentElement.scrollTop=0;
    poster.hidden=el('edits').hidden=true;
    el('sculpture').textContent='Edit poster';
    el('poster-title').textContent='Attention Sculpture'; model=await buildPreview(el('model'),layers,ranked,assets); if(!dialog.open) return exitModel();
    el('stl').disabled=false;
  } catch(e) { exitModel();el('notice').textContent='Sculpture failed to load. Try again.';console.warn(e); }
  finally {el('sculpture').disabled=false;}
};
