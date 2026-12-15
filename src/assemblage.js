import * as T from 'three';
import {axes} from './architecture.js';

const layouts=[
 [0,-1.67,0,1.24,16,-8],[-1.03,-.46,.16,1.22,-12,21],
 [.87,-.32,-.22,1.29,38,-17],[-.04,.46,.58,1.27,9,-9],
 [-.82,1.44,-.28,1.04,35,16],[.71,1.61,.02,1.06,-13,-6]
];
export function pose(i,n){
 const [x,y,z,size,turn,roll]=layouts[i%6];
 if(n===1)return {x:0,y:0,z:0,size:2.22,turn:12,roll:-8};
  if(n===2)return {x:i?.48:-.48,y:i?.81:-.81,z:i?.2:-.25,size:1.57,turn,roll};
 if(n===3)return {x:[-.35,-.72,.71][i],y:[-1.3,.6,.84][i],z,size:1.39,turn,roll};
 const small=n<6;
 return {x:i<6?x:1.38*Math.cos(i*2.4),y:i<6?(small?y-layouts[n-1][1]/2+.72:y):1.95*Math.sin(i*2.4),
 z:i<6?z:-.76,size:i<6?size*(n<4?1.12:1):.69,turn,roll};
}

export function release(group){
 group.traverse(m=>{if(m.isMesh){m.geometry.dispose();m.material.dispose()}});
 group.clear();
}
export function collage(p,i){
 const group=p.art;release(group);
 const st=p.mesh.geometry.userData.style,axis=axes(p.img);
 const paper=0xeeeae0,ink=0x202025;
 const tone=st.base.clone().lerp(st.accent,.35);
 const mineral=st.accent.clone().lerp(new T.Color(0x83a8ab),.49);
 const poly=p.options[p.choice];
 const kind=(p.form||i%3+1)-1;
 const a=axis.column*.32,b=axis.level*.26;
 const manual=p.finish>0&&p.finish!==5;
 function add(g,color,z=0,print=false,metal=0){
   const material=manual?p.mesh.material.clone():new T.MeshStandardMaterial({
     color:print?0xffffff:color,map:print?p.texture:null,roughness:metal?.24:.68,metalness:metal
   });
   const m=new T.Mesh(g,material);m.castShadow=m.receiveShadow=true;m.position.z=z;group.add(m);return m;
 }
 function cut(points,color,z,depth,print=false,hole=false){
   const s=new T.Shape(points.map(([x,y])=>new T.Vector2(x,y)));
   if(hole){
     const h=new T.Path();h.absellipse(0,.14,.19,.32,0,Math.PI*2,false);s.holes.push(h);
   }
   const g=new T.ExtrudeGeometry(s,{depth,bevelSize:.006,bevelThickness:.006,bevelSegments:2});
   if(print||p.finish===5){
     const pos=g.attributes.position,uv=g.attributes.uv;
     g.computeBoundingBox();const box=g.boundingBox,span=box.getSize(new T.Vector3());
     const range=k=>poly? [Math.min(...poly.map(v=>v[k])),Math.max(...poly.map(v=>v[k]))]:[.08,.92];
     const [x,X]=range(0),[y,Y]=range(1);
     for(let j=0;j<pos.count;j++){
       uv.setXY(j,x+(X-x)*(pos.getX(j)-box.min.x)/span.x,1-Y+(Y-y)*(pos.getY(j)-box.min.y)/span.y);
     }
   }
   return add(g,color,z,print||p.finish===5);
 }
 const shapes=[
   [[-.68,-.94],[.58,-.76],[.34,.08],[.76,.81],[-.33+a,1.09],[-.67,.36]],
   [[-.86,-.47],[-.21,-1],[.84,-.53],[.32,.04],[.65,.96],[-.26,.74+b],[-.83,.19]],
   [[-.66,-.79],[.32,-.92],[.79,-.19],[.35,.21],[.92,.71],[-.32,.93],[-.73,.14+b]]
 ];
 const slab=cut(shapes[kind],i%2?mineral:paper,-.3,.22+st.detail*.18,false,kind===0);
 slab.rotation.y=-.24+axis.lean;
 const u=poly?.map(pt=>pt[0]),v=poly?.map(pt=>pt[1]);
 const normalize=(val,arr)=>(val-Math.min(...arr))/(Math.max(...arr)-Math.min(...arr)||1)-.5;
 const image=poly?poly.map(([x,y])=>[1.46*normalize(x,u),-1.65*normalize(y,v)]):
   [[-.72,-.72],[.45+a,-.48],[.69,.58+b],[.04,.93],[-.54,.56],[-.32+a,.03]];
 const face=cut(image,paper,.09,.078,true);
 face.rotation.y=kind===1?.6:-.32;face.position.x=kind===0?-.28:.12;
 const wing=cut([[-.17,-.67],[.68,-.48],[.45,.38+b],[-.2,.8]],i%2?paper:tone,.13,.055);
 wing.position.x=.32;wing.rotation.y=.96+axis.lean;
 if(kind===0){
   if(i===3){const fin=cut([[-.39,-1.22],[.36,-.77],[.15,1.17],[-.26,.74]],paper,.36,.11,false,true);fin.rotation.y=.85;fin.position.x=.17}
   const rim=add(new T.TorusGeometry(.58,.045,12,80,Math.PI*1.64),mineral,.38,false,.81);
   rim.scale.y=i===3?1.78:1.34;rim.rotation.set(.23,.46,.67);
   for(let j=0;j<5;j++){
     const strip=add(new T.BoxGeometry(.35,.036,.04),ink,.43);
     strip.position.set(.39,-.46+j*.079,.38-j*.009);strip.rotation.z=.21;
   }
 }else if(kind===1){
   const count=10+Math.round(st.detail*9);
   for(let j=0;j<count;j++){
     const t=j/count,angle=1.02+t*2.93;
          const width=1.64/count;
     const fan=cut([[-.36,-width*.38],[.34,-width],[.34,width],[-.36,width*.38]],j%4?paper:tone,.18,.052);
     fan.position.set(-.17+.72*Math.cos(angle),.7*Math.sin(angle),.09+t*.5);
     fan.rotation.set(.29,.12,angle,'ZXY');
   }
 }else{
   const path=new T.CatmullRomCurve3([[-1,.35,-.34],[-.45,.87,.18],[.65,.68,.31],[.86,.06,-.09],[.24,-.68,.29],[-.52,-.38,.54]].map(pt=>new T.Vector3(...pt)));
   add(new T.TubeGeometry(path,72,.073+st.detail*.048,14,false),mineral,0,false,.91);
   const blade=cut([[-.54,-.7],[.44,-.46],[.1,.51]],ink,.31,.035);
   blade.rotation.y=-.57;
 }
}
