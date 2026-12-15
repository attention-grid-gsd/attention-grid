import {pose,collage} from './assemblage.js';
import {architecture} from './architecture.js';
import * as T from 'three';
import {STLExporter} from 'three/addons/exporters/STLExporter.js';
import {loadFragments} from './embeddings.js';
import {imageUrl} from './mostView.js';
import {gallery} from './gallery.js';
import {volumeFactory} from './volume.js';

const el=id=>document.getElementById(id);
const finishes=[[0xe2dcd7,1,.135],[0xf9e9d9,.09,.38],[0xdf8c60,.93,.19],[0x302b31,.72,.22],[0xffffff,.05,.47]];
function save(blob,name){
 const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name==='png'?'attention-sculpture.png':'attention-sculpture.'+name;a.click();
 setTimeout(()=>URL.revokeObjectURL(a.href),5000);
}
export async function buildPreview(host,layers,ranked,assets){
 const [frags,[all]]=await Promise.all([loadFragments().catch(()=>null),assets().catch(()=>[{}])]);
 const pool=[...ranked,...Object.values(all).filter(i=>frags?.byImage.has(i.id)),...Object.values(all).filter(i=>!frags?.byImage.has(i.id)&&!ranked.some(r=>r.id===i.id))];
 const view=gallery(host),volume=volumeFactory(),parts=[];
 let index=0,page=0,alive=true;
 const trace=el('trace'),ctx=trace.getContext('2d');
 const tip=t=>el('tip').textContent=t||'Drag on the image to trace your own object.';
 const current=()=>parts[index];
 const abstract=()=>el('composition').selectedIndex===0;
 const visible=p=>abstract()?p.art:p.mesh;
 const snapshot=p=>Object.fromEntries(['x','y','z','size','turn','roll'].map(key=>[key,p[key]]));
 function finish(p){
   const style=p.mesh.geometry.userData.style;
   const [color,metalness,roughness]=p.finish?finishes[p.finish-1]:[0xffffff,style.metalness,style.roughness];
   p.mesh.material.dispose();
   p.mesh.material=new T.MeshStandardMaterial({color,metalness,roughness,vertexColors:!p.finish,map:p.finish===5?p.texture:null});if(p.art)collage(p,p.slot);
 }
 function source(p,item,img){
   const polys=(frags?.byImage.get(item.id)||[]).slice().sort((a,b)=>b.area-a.area).map(f=>f.poly);
   const options=[...polys,null];
   let geo,choice=0;
   for(;choice<options.length;choice++){
     try{geo=volume(img,options[choice]);break}catch(error){if(!options[choice])throw error}
   }
   if(!geo)throw Error('No usable outline');
   p.mesh.geometry.dispose();p.mesh.geometry=geo;p.texture?.dispose();
   const texture=new T.Texture(img);texture.colorSpace=T.SRGBColorSpace;texture.needsUpdate=true;
   Object.assign(p,{item,img,texture,options,choice});finish(p);
 }
 function position(p){
   p.mesh.position.set(p.x,p.y,p.z);p.mesh.scale.setScalar(p.size);
   p.mesh.rotation.set(0,p.turn*Math.PI/180,p.roll*Math.PI/180);
   p.art.position.copy(p.mesh.position);p.art.scale.copy(p.mesh.scale);p.art.rotation.copy(p.mesh.rotation);
   p.art.visible=abstract();p.mesh.visible=!abstract();
 }
 try{
   layers.forEach(({item,img},i)=>{
     const t=layers.length===1?.5:i/(layers.length-1),angle=i*2.4;
     const mesh=new T.Mesh();mesh.castShadow=mesh.receiveShadow=true;
     const size=layers.length===1?2.32:Math.min(1.58,2.98/Math.sqrt(layers.length))*(i%3===1?1.15:.91);
     const p={mesh,size,x:Math.sin(angle)*.67,y:(t-.5)*(5.44-size*1.8),z:Math.cos(angle)*.49,turn:Math.sin(angle)*38,roll:Math.cos(angle)*19,finish:0};
     source(p,item,img);
     const style=p.mesh.geometry.userData.style;
     if(layers.length>1){
       p.x=(i%2?1:-1)*(.42+style.detail*.62);
       p.roll*=1-style.angular;p.turn*=1-style.angular*.65;
       const floors=Math.min(4,Math.ceil(layers.length/2));
       const floor=Math.ceil((i+1)*floors/layers.length)-1;
       const slot=i-Math.floor(floor*layers.length/floors);
       const count=Math.floor((floor+1)*layers.length/floors)-Math.floor(floor*layers.length/floors);
       const pitch=5.65/floors;
       p.y=-2.83+pitch*(floor+.5)+slot*.025;
       p.x=(slot-(count-1)/2)*(count===3?.93:1.33);
       p.z=.13+Math.cos(angle)*.23;
       p.size=Math.min(p.size*(.85+style.mean*.23),pitch*.43,count===3?.54:.86);
     }
     p.art=new T.Group();p.slot=i;p.form=0;
     p.layouts=[pose(i,layers.length),snapshot(p)];
     Object.assign(p,p.layouts[el('composition').selectedIndex]);
     collage(p,i);position(p);parts.push(p);view.scene.add(mesh,p.art);
   });
 }catch(e){view.dispose();throw e}
 const disposeStructure=architecture(view,parts); const sliders=[];
 el('adjust').replaceChildren();
 for(const [key,title,min,max,step] of [['size','Size',.1,3,.01],['x','Horizontal',-3,3,.01],['y','Height',-3,3,.01],['z','Depth',-2,2,.01],['turn','Turn',-180,180,1],['roll','Tilt',-180,180,1]]){
   const label=document.createElement('label'),input=document.createElement('input'),out=document.createElement('output');
   Object.assign(input,{type:'range',min,max,step});input.setAttribute('aria-label',title);
   label.append(title,input,out);el('adjust').append(label);
   const sync=()=>{input.value=current()[key];out.value=step===1?input.value+'°':Number(input.value).toFixed(2)};
   sliders.push(sync);
   input.oninput=()=>{const p=current();p[key]=+input.value;position(p);view.connect(parts);sync();view.draw()};
 }
 function coords(){
   const {img}=current(),s=Math.min(460/img.naturalWidth,310/img.naturalHeight);
   const w=img.naturalWidth*s,h=img.naturalHeight*s;
   return [(460-w)/2,(310-h)/2,w,h];
 }
 function paint(poly=current().options[current().choice]){
   const [x,y,w,h]=coords();
   ctx.clearRect(0,0,460,310);ctx.drawImage(current().img,x,y,w,h);
   if(!poly)return;
   ctx.beginPath();for(const [u,v] of poly)ctx.lineTo(x+w*u,y+h*v);
   ctx.closePath();ctx.fillStyle='#ffdc6044';ctx.strokeStyle='#fff27a';ctx.lineWidth=3;ctx.fill();ctx.stroke();
 }
 function apply(choice,poly){
   const p=current();
   try{
     const geo=volume(p.img,poly);p.mesh.geometry.dispose();p.mesh.geometry=geo;
     p.options[choice]=poly;p.choice=choice;finish(p);select(index);
   }catch{paint();el('fragment').selectedIndex=p.choice;tip('Try a larger, wider outline.')}
 }
 let path;
 function point(e){
   const r=trace.getBoundingClientRect(),[x,y,w,h]=coords(),clamp=v=>Math.min(1,Math.max(0,v));
   return [clamp(((e.clientX-r.left)*460/r.width-x)/w),clamp(((e.clientY-r.top)*310/r.height-y)/h)];
 }
 trace.onpointerdown=e=>{trace.setPointerCapture(e.pointerId);path=[point(e)]};
 trace.onpointermove=e=>{if(path){path.push(point(e));paint(path)}};
 trace.onpointercancel=()=>{path=null;paint()};
 trace.onpointerup=()=>{
   if(path?.length>4)apply(current().options.indexOf(null)+1,path);
   else paint();path=null;
 };
 el('fragment').onchange=e=>{const i=e.target.selectedIndex;apply(i,current().options[i])};
 el('metal').onchange=e=>{current().finish=e.target.selectedIndex;finish(current());select(index)};
 el('frame').checked=!abstract();view.frame.visible=!abstract();el('frame').onchange=e=>{view.frame.visible=e.target.checked;view.draw()};

 function thumb(box,item,title,click){
   const b=document.createElement('button'),img=new Image();
   img.src=imageUrl(item);img.alt=title+(item.title||item.id);b.title=img.alt;b.append(img);b.onclick=click;el(box).append(b);return b;
 }
 function swaps(){
   el('swaps').replaceChildren();
   const list=pool.filter(i=>!parts.some(p=>p.item.id===i.id));
   if(page>=list.length)page=0;
   el('swap-label').textContent=ranked.includes(list[page])?'Replace · RankNet picks':'Replace · Image library';
   for(const item of list.slice(page,page+6)){
     thumb('swaps',item,'Replace with ',async()=>{
       const p=current(),img=new Image();img.src=imageUrl(item);p.pending=img;
       try{
         await img.decode();if(!alive||p.pending!==img||current()!==p)return;
         source(p,item,img);select(index);
       }catch{tip('Could not build this piece. Try another image.')}
     });
   }
 }
 el('more-picks').onclick=()=>{page+=6;swaps()};
 function select(i){
   index=i;view.connect(parts);const p=current();tip();paint();sliders.forEach(sync=>sync());
   el('parts').replaceChildren();
   parts.forEach((q,j)=>thumb('parts',q.item,'Piece '+(j+1)+' · ',()=>select(j)).setAttribute('aria-pressed',String(i===j)));
   el('metal').selectedIndex=p.finish;
   el('form').selectedIndex=p.form;
   el('building').hidden=abstract();el('form-row').hidden=!abstract();
   const style=p.mesh.geometry.userData.style;
   el('surface').textContent=abstract()&&!p.finish?'Photo cutout · sampled palette':p.finish?'Manual finish · choose From image to restore':'Auto · '+style.name+' · #'+style.base.getHexString()+' / #'+style.accent.getHexString();
   el('fragment').replaceChildren(...p.options.map((poly,k)=>new Option(!poly?'Light regions':k>p.options.indexOf(null)?'Your outline':'Object '+(k+1))));
   el('fragment').selectedIndex=p.choice;swaps();view.draw();
 }
 let down;
 view.canvas.onpointerdown=e=>down=[e.clientX,e.clientY];
 view.canvas.onpointerup=e=>{
   if(!down||Math.hypot(e.clientX-down[0],e.clientY-down[1])>4)return;
   const r=view.canvas.getBoundingClientRect(),ray=new T.Raycaster();
   ray.setFromCamera({x:2*(e.clientX-r.left)/r.width-1,y:1-2*(e.clientY-r.top)/r.height},view.camera);
   const hit=ray.intersectObjects(parts.map(visible),true)[0];
   if(hit)select(parts.findIndex(p=>visible(p)===hit.object||p.art===hit.object.parent));
 };
 el('form').onchange=e=>{const p=current();p.form=e.target.selectedIndex;collage(p,p.slot);select(index)};
 el('composition').onchange=e=>{
   const mode=e.target.selectedIndex;
   for(const p of parts){p.layouts[1-mode]=snapshot(p);Object.assign(p,p.layouts[mode]);position(p)}
   el('frame').checked=view.frame.visible=!abstract();select(index);
 };
 select(0);
 el('stl').onclick=()=>{
   const obj=visible(current()).clone();obj.position.set(0,0,0);obj.scale.multiplyScalar(30);obj.updateMatrixWorld();
   save(new Blob([new STLExporter().parse(obj,{binary:true})]),'stl');
 };
 return {png(){view.exportPNG(blob=>save(blob,'png'))},dispose(){
   alive=false;el('form').onchange=el('composition').onchange=null;disposeStructure();view.dispose();parts.forEach(p=>p.texture.dispose());
   for(const id of ['trace','frame','metal','fragment','more-picks','stl']){const node=el(id);node.replaceWith(node.cloneNode(true))}
   for(const id of ['adjust','parts','swaps'])el(id).replaceChildren();
 }};
}
