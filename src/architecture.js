import * as T from 'three';

// Weighted Hough transform on a square thumbnail. Use only edges with
// compatible normals, so scattered texture cannot swamp long lines.
export function axes(img){
 const c=document.createElement('canvas');c.width=c.height=80;
 const g=c.getContext('2d');g.drawImage(img,0,0,80,80);
 const rgba=g.getImageData(0,0,80,80).data;
 const grey=Float32Array.from({length:6400},(_,i)=>(
   .3*rgba[4*i]+.59*rgba[4*i+1]+.11*rgba[4*i+2])/255);
 const bins=Array.from({length:36},(_,i)=>({
   x:Math.cos(i*Math.PI/36),y:Math.sin(i*Math.PI/36),votes:new Float32Array(121)
 }));
 for(let y=1;y<79;y++)for(let x=1;x<79;x++){
   const i=y*80+x,dx=grey[i+1]-grey[i-1],dy=grey[i+80]-grey[i-80];
   const weight=Math.hypot(dx,dy);if(weight<.095)continue;
   const k=Math.round(Math.atan2(dy,dx)*36/Math.PI);
   for(let j=-2;j<=2;j++){
     const b=bins[(k+j+72)%36];
     b.votes[60+Math.round((x-40)*b.x+(y-40)*b.y)]+=Math.min(.55,weight);
   }
 }
 function peak(test){
   let best=null;
   for(const b of bins)if(test(b))b.votes.forEach((value,i)=>{
     if(value>1&&value>(best?.value||0))best={x:b.x,y:b.y,r:(i-60)/40,value};
   });
   return best;
 }
 const v=peak(b=>Math.abs(b.x)>.94),h=peak(b=>b.y>.94);
 const d=peak(b=>b.y>.38&&Math.abs(b.x)>.38);
 const clamp=x=>Math.max(-1,Math.min(1,x));
 return {column:v?clamp(v.r/v.x):0,level:h?clamp(-h.r/h.y):0,
   slope:d?d.x/d.y:0,lean:v?v.y/v.x:0};
}


export function architecture(view,parts){
 const el=id=>document.getElementById(id);
 const root=new T.Group();view.scene.add(root);
 const v=(x,y,z)=>new T.Vector3(x,y,z);
 const mat=(color,metalness,roughness)=>new T.MeshStandardMaterial({color,metalness,roughness});
 const cast=mat(0xffffff,.02,.88),iron=mat(0x454344,.78,.34),brass=mat(0xae6133,.67,.36),zinc=mat(0xb4b1a8,.7,.33);
 // Fine mineral grain and sparse pores, stable between edits.
 let seed=27;
 const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
 const bytes=new Uint8Array(256*256*4);
 for(let i=0;i<bytes.length;i+=4){
   const n=rand()<.024?100+70*rand():205+50*rand();
   bytes.set([n,n,n,255],i);
 }
 const grain=new T.DataTexture(bytes,256,256);
 grain.wrapS=grain.wrapT=T.RepeatWrapping;grain.magFilter=T.LinearFilter;
 grain.generateMipmaps=true;grain.minFilter=T.LinearMipmapLinearFilter;grain.needsUpdate=true;
 cast.map=cast.bumpMap=grain;cast.bumpScale=.014;
 const obj=new T.Object3D(),up=v(0,1,0);
 function batch(g,m,max){
   const b=new T.InstancedMesh(g,m,max);b.count=0;b.frustumCulled=false;
   b.castShadow=b.receiveShadow=true;root.add(b);return b;
 }
 const blocks=batch(new T.BoxGeometry(),cast,180),bars=batch(new T.BoxGeometry(),iron,1200);
 const tubes=batch(new T.CylinderGeometry(.5,.5,1,16),zinc,500);
 const rails=batch(new T.CylinderGeometry(.5,.5,1,10),brass,420);
 const batches=[blocks,bars,tubes,rails];
 function beam(b,a,end,w,d=w){
   const vec=end.clone().sub(a),length=vec.length();if(length<.001)return;
   obj.position.lerpVectors(a,end,.5);obj.scale.set(w,length,d);
   obj.quaternion.setFromUnitVectors(up,vec.normalize());obj.updateMatrix();
   b.setMatrixAt(b.count++,obj.matrix);
 }
 function box(b,x,y,z,w,h,d){beam(b,v(x,y-h/2,z),v(x,y+h/2,z),w,d)}
 const cache=new WeakMap();
 function read(p){
   if(!cache.has(p.img))cache.set(p.img,axes(p.img));
   return cache.get(p.img);
 }
 const details=new T.Group();root.add(details);
 const lamps=[0,1].map(()=>{const l=new T.PointLight(0xffa548,4.4,1.95);root.add(l);return l});
 let signature='';
 function update(){
   const type=el('structure').value;
   root.visible=el('composition').selectedIndex===1&&type!=='Off';if(!root.visible)return;
   const mixed=type==='Atelier',mono=type==='Solid color',steel=type==='Steel';
   const color=new T.Color(el('structure-color').value);
   cast.color.copy(color);cast.metalness=steel?.78:0;cast.roughness=steel?.36:mono?.53:.89;
   cast.bumpScale=mono||steel?0:.018;
   if(cast.map!==(mono?null:grain)){cast.map=mono?null:grain;cast.needsUpdate=true}
   iron.color.set(mono?color:0x413e3a);brass.color.set(mono?color:0xb16a3a);zinc.color.set(mono?color:0xaaa69f);
   for(const m of [iron,brass,zinc])m.metalness=mono?0:.7;
   const k=+el('gauge').value/67;
   for(const b of batches)b.count=0;
   const order=parts.slice().sort((a,b)=>a.y-b.y);
   const levels=Math.min(4,Math.ceil(order.length/2));
   const decks=Array.from({length:levels},(_,i)=>{
     const pair=order.slice(Math.floor(i*order.length/levels),Math.floor((i+1)*order.length/levels));
     const a=read(pair[0]),b=read(pair.at(-1));
     const y=i===0?-2.83:-2.83+i*5.65/levels+.12*a.level;
     return {a,b,y,pair,side:i%2?1:-1};
   });
   const top=levels===1?Math.min(2.86,order.at(-1).y+order.at(-1).size+.38):2.82;
   const bottom=-2.92;
   function truss(x,z,y,h){
     const r=.083*k;
     for(const dx of [-r,r])for(const dz of [-r,r])box(bars,x+dx,y+h/2,z+dz,.024*k,h,.024*k);
     const count=Math.max(1,Math.ceil(h/.28));
     for(let i=0;i<count;i++){
       const a=y+i*h/count,b=a+h/count,s=i%2?1:-1;
       beam(bars,v(x-r*s,a,z+r),v(x+r*s,b,z+r),.014*k);
       beam(bars,v(x+r,a,z+r*s),v(x+r,b,z-r*s),.014*k);
       box(bars,x,a,z,r*2+.025,.015,r*2+.025);
     }
   }
   function pipe(a,b,d){
     beam(tubes,a,b,d);
     for(const t of [.06,.11,.89,.94]){
       beam(rails,a.clone().lerp(b,t-.009),a.clone().lerp(b,t+.009),d*1.46);
     }
   }
   function fence(a,b){
     const count=Math.ceil(a.distanceTo(b)/.37),h=.24;
     for(let i=0;i<=count;i++){
       const p=a.clone().lerp(b,i/count);beam(bars,p,p.clone().add(v(0,h,0)),.015*k);
     }
     for(const y of [.105,h])beam(rails,a.clone().add(v(0,y,0)),b.clone().add(v(0,y,0)),.016*k);
   }
   const sig=JSON.stringify([decks.map(d=>[d.y,d.a,d.b]),top,k,type]);
   const rebuild=sig!==signature;
   if(rebuild){
     signature=sig;details.children.forEach(m=>m.geometry.dispose());details.clear();seed=219;
   }
   // Broken wall returns. Each edge has a coarse fracture and smaller chips.
   function wall(x,y,z,w,h,side){
     if(!rebuild||h<.2)return;
     const s=new T.Shape();s.moveTo(0,0);s.lineTo(0,h);
     for(let j=40;j>=0;j--){
       const t=j/40;
       const width=w*(.78+.16*Math.sin(7*t)+.12*Math.cos(15*t)+(rand()-.5)*.2);
       s.lineTo(side*width,h*t);
     }
     s.closePath();
     const m=new T.Mesh(new T.ExtrudeGeometry(s,{depth:.16*k,bevelSegments:2,bevelSize:.009,bevelThickness:.012}),cast);
     m.position.set(x,y,z);m.castShadow=m.receiveShadow=true;details.add(m);
   }

   for(const s of [-1,1]){
     const x=s*1.52+.19*decks[0].a.column;
     box(blocks,x,(top+bottom)/2,-.89,.19*k,top-bottom,.31);
     pipe(v(x+s*.16,bottom,-.7),v(x+s*.16,top+.08,-.7),.074*k);
   }
   decks.forEach(({a,b,y,pair,side},i)=>{
     const ceiling=decks[i+1]?.y??top,h=ceiling-y;
     const x=side*(1.49+.15*a.column),z=.83+b.level*.18;
     const depth=1.98+.28*a.level;
     const thick=(steel?.068:mixed?.14:.19)*k;
     box(blocks,.09*b.column,y,-.13,3.66,thick,depth);
     box(bars,0,y-thick/2,-.34,3.65,.07,.13);
     const deck=y+thick/2;
     wall(-side*1.79,deck,-.97,1.7+.37*a.column,h-thick,side);
     if(!steel)wall(-side*1.77,deck,.59,.82+.2*b.column,h-thick,side);
          const col=-side*1.69;
     box(blocks,col,y+h/2,-.71,.17*k,h,.43);
     box(blocks,col,ceiling-h*.13,-.12,.17*k,h*.26,1.52);
     box(blocks,col,y+h*.095,-.12,.17*k,h*.19,1.52);
     const face=col-side*.12*k;
     for(let j=0;j<3;j++){
       const py=deck+.18+.086*j;
       pipe(v(face,py,-.84),v(face,py,.58),.044*k);
     }
     for(let j=0;j<9;j++)box(bars,col,y+h*.46,-.5+j*.12,.034,h*.59,.022);
     if(rebuild){
       for(let j=0;j<3;j++){
         const path=new T.QuadraticBezierCurve3(v(-1.27,ceiling-.04,.93),v(-.22,ceiling-.78-j*.19,1.24),v(.56+j*.21,ceiling-.045,.93));
         const cord=new T.Mesh(new T.TubeGeometry(path,36,.009*k,6,false),iron);
         cord.castShadow=true;details.add(cord);
       }
     }
     truss(x,z,y,h);
     const out=side*(2.07+.12*b.column);
     box(bars,(out+x)/2,y,z*.38,Math.abs(out-x)+.13,.064,1.62);
     for(let j=0;j<13;j++)box(bars,(out+x)/2,y+.047,-.38+j*.119,Math.abs(out-x),.014,.017);
     fence(v(out,y+.04,-.48),v(out,y+.04,1.13));
     fence(v(out,y+.04,1.13),v(x,y+.04,1.13));
     const front=depth/2-.13;
     pipe(v(-1.69,y,front+.066),v(1.69,y,front+.066),.061*k);
     const dx=side*(.55+.18*a.column);
     fence(v(dx,deck,front),v(side*1.49,deck,front));
     if(h>.55){
       const span=Math.min(.95,h*.65),panelX=-side*1.1;
       for(let j=0;j<=10;j++){
         box(bars,panelX+(j-5)*.073,deck+span/2,front+.014,.011*k,span,.018);
         box(bars,panelX,deck+span*j/10,front+.014,.74,.011*k,.018);
       }
       if(i<2)lamps[i].position.set(panelX,deck+.27,front-.11);
       const run=side*.65;
       beam(bars,v(x,y,z),v(x-run,y+Math.min(h,.2+.46*Math.abs(a.slope)),z-.45),.032*k);
     }
     for(const p of pair){
       const axis=read(p);
       const mount=v(p.x+.32*axis.column,deck,p.z);
       beam(steel?bars:blocks,mount,p.mesh.position,.09*k);
       beam(tubes,v(p.x,ceiling,-.28),p.mesh.position,.018*k);
     }
   });
   for(let i=0;i<2;i++)lamps[i].visible=i<levels&&mixed;
   const last=decks.at(-1);
   box(blocks,-last.side*.49,top,-.24,2.73,.126*k,1.52);
   for(const z of [-.75,-.51])pipe(v(-1.65,top+.12,z),v(1.62,top+.12,z),.078*k);
      const screen=last.side*1.27;
   box(bars,last.side*1.51,top,.34,.76,.085,1.32);
   for(let j=0;j<12;j++)box(bars,screen,top-.41,-.92+j*.112,.072,.83,.029*k);
   for(const y of [top,top-.82])box(bars,screen,y,-.3,.09,.055,1.37);
   for(const b of batches)b.instanceMatrix.needsUpdate=true;
 }
 const ids=['structure','structure-color','gauge'];
 for(const id of ids)el(id).oninput=()=>{update();view.draw()};
 const connect=view.connect;
 view.connect=list=>{connect(list);update()};
 return ()=>{grain.dispose();for(const b of batches)b.dispose();for(const id of ids)el(id).oninput=null};
}
