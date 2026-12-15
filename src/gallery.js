import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
export function gallery(host){
 const renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
 const canvas=renderer.domElement;
 host.replaceChildren(canvas);
 renderer.toneMapping=T.ACESFilmicToneMapping;
 renderer.shadowMap.enabled=true;
 renderer.shadowMap.type=T.PCFShadowMap;
 const scene=new T.Scene(),camera=new T.PerspectiveCamera(17,1,.05,150);
 const controls=new OrbitControls(camera,canvas);
 controls.maxPolarAngle=Math.PI/2+.13;controls.minDistance=3;controls.maxDistance=55;
 const walls=[]; const draw=()=>{for(const wall of walls)wall.visible=camera.position.z>-.2; renderer.render(scene,camera)};
 const resize=()=>{
   if(!host.clientWidth)return;
   camera.aspect=host.clientWidth/host.clientHeight;
   camera.position.set(6,3.6,21.6).multiplyScalar(Math.max(1,.84/camera.aspect));
   camera.updateProjectionMatrix();
   renderer.setPixelRatio(Math.min(2,devicePixelRatio+1));
   renderer.setSize(host.clientWidth,host.clientHeight,false);controls.update();draw();
 };
 const observer=new ResizeObserver(resize);
 observer.observe(host);controls.addEventListener('change',draw);
 const studio=new T.Scene();
 studio.background=new T.Color(0x14121a);
 function panel(x,y,z,w,h,color,intensity){
   const m=new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshBasicMaterial({color:new T.Color(color).multiplyScalar(intensity),side:T.DoubleSide}));
   m.position.set(x,y,z);m.lookAt(0,0,0);studio.add(m);
 }
 panel(-4,3,2,3,8,0xfff4e6,6);panel(4,1,1,1,9,0xd6e5ff,5);
 panel(0,5,-2,9,3,0xffffff,4);panel(2,-3,2,5,.6,0xff9056,4);
 panel(-2,-1,-4,4,6,0xffdfc1,2);panel(1,1,5,4,2,0xffffff,1.4);
 const pm=new T.PMREMGenerator(renderer),env=pm.fromScene(studio,.025);
 scene.environment=env.texture;scene.environmentIntensity=.66;scene.background=new T.Color(0xe0e0e0);
 pm.dispose();studio.children.forEach(m=>{m.geometry.dispose();m.material.dispose()});
 function mesh(geo,color,x,y,z,metalness=.05,roughness=.73,parent=scene){
   const m=new T.Mesh(geo,new T.MeshStandardMaterial({color,metalness,roughness}));
   m.position.set(x,y,z);m.receiveShadow=m.castShadow=true;parent.add(m);return m;
 }
 const box=(w,h,d)=>new T.BoxGeometry(w,h,d);
 const floor=mesh(box(600,.2,600),0xdedede,0,-3.02,0);
 floor.castShadow=false;
 const occlusion=document.createElement('canvas');occlusion.width=occlusion.height=256;
 const ctx=occlusion.getContext('2d'),grad=ctx.createRadialGradient(128,128,0,128,128,128);
 grad.addColorStop(0,'#0005');grad.addColorStop(.55,'#0002');grad.addColorStop(1,'#0000');
 ctx.fillStyle=grad;ctx.fillRect(0,0,256,256);
 const shade=new T.Mesh(new T.PlaneGeometry(5,3),new T.MeshBasicMaterial({transparent:true,map:new T.CanvasTexture(occlusion),depthWrite:false}));
 shade.rotation.x=-Math.PI/2;shade.position.y=-2.914;scene.add(shade);
 const frame=new T.Group();scene.add(frame);
 const links=[];
 function connect(parts){
   for(let i=1;i<parts.length;i++){
     const a=parts[i-1].mesh,b=parts[i].mesh;
     const style=b.geometry.userData.style;
     const start=a.position.clone(),end=b.position.clone();
     const control=start.clone().lerp(end,.5);
     control.x+=(i%2?1:-1)*(1.2+style.detail);
     control.y-=1.25-style.angular;
     control.z-=.7;
     const curve=new T.QuadraticBezierCurve3(start,control,end);
     const wire=new T.TubeGeometry(curve,40,.012,6,false);
     const link=links[i];
     if(!link)links[i]=mesh(wire,style.accent,0,0,0,.64,.26,frame);
     else{link.geometry.dispose();link.geometry=wire;link.material.color.copy(style.accent)}
   }
 }
 const key=new T.SpotLight(0xfff8ee,190,45,1.38,.93);
 key.position.set(-3.6,7,4);key.castShadow=true;key.shadow.mapSize.set(2048,2048);key.shadow.normalBias=.006;key.shadow.focus=.39;key.shadow.radius=3;
 scene.add(key,new T.HemisphereLight(0xeef2ff,0xe3cdc2,.49));
 resize();
  function exportPNG(done){
   const size=renderer.getSize(new T.Vector2()),ratio=renderer.getPixelRatio(),aspect=camera.aspect;
   renderer.setPixelRatio(1);renderer.setSize(1800,2200,false);
   camera.aspect=1800/2200;camera.updateProjectionMatrix();draw();
   canvas.toBlob(done);
   renderer.setPixelRatio(ratio);renderer.setSize(size.x,size.y,false);
   camera.aspect=aspect;camera.updateProjectionMatrix();draw();
 }
 return {scene,camera,canvas,draw,frame,connect,exportPNG,dispose(){
   observer.disconnect();controls.dispose();key.shadow.dispose();
   scene.traverse(m=>{if(m.isMesh){m.geometry.dispose();m.material.map?.dispose();m.material.dispose()}});
   env.dispose();renderer.dispose();canvas.remove();
 }};
}
