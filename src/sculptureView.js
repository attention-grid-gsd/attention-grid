
import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { sculpture } from './sculpture.js';

function describe(l,rank){
  const c=document.createElement('canvas');c.width=c.height=32;
  const g=c.getContext('2d'), w=l.img.naturalWidth,h=l.img.naturalHeight;
  g.filter='hue-rotate('+l.hue+'deg) saturate('+l.saturation+'%) brightness('+l.brightness+'%)';
  g.drawImage(l.img,w*(100-l.width)*l.focusX/10000,h*(100-l.height)*l.focusY/10000,w*l.width/100,h*l.height/100,0,0,32,32);
  const data=g.getImageData(0,0,32,32).data;
  const rgb=[0,0,0];let mass=0;
  for(let i=0;i<data.length;i+=4){
    if(l.mask==='Ellipse' && Math.hypot((i/4)%32-15.5,Math.floor(i/128)-15.5)>16)continue;
    const [r,g,b]=data.subarray(i,i+3);
    const weight=1+Math.pow((Math.max(r,g,b)-Math.min(r,g,b))/45,2);
    for(let k=0;k<3;k++)rgb[k]+=data[i+k]*weight;
    mass+=weight;
  }
  const color=new T.Color().setRGB(...rgb.map(v=>v/mass/255),T.SRGBColorSpace);
  const light=rgb.reduce((a,b)=>a+b)/(mass*765);
  const size=l.size/50*Math.sqrt(l.width*l.height)/100;
  return {z:.14+.72*(1-l.y/125),angle:(l.x/100-.5)*Math.PI*1.6-1.25+l.angle*Math.PI/180,
    weight:Math.min(2,size)*l.opacity/100*(rank<0?1:1+1/(1+rank*.35)),light,
    rgb:color.toArray(),hex:'#'+color.getHexString(),rank};
}

export function buildPreview(host,raster,layers,ranked,personal){
  const el=id=>document.getElementById(id);
  const features=layers.filter(l=>l.opacity>0).map(l=>describe(l,ranked.findIndex(r=>r.id===l.item.id)));
  const source=features.some(f=>f.rank>=0)?(personal?'Personal RankNet':'Simulated RankNet'):'Manual selection';
  el('origin').textContent=source+' · '+features.length+' visible layers';
  el('palette-strip').replaceChildren(...features.map(f=>{
    const s=document.createElement('span');s.style.background=f.hex;s.style.flexGrow=f.weight;return s;
  }));
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(35,1,1,1200);
  camera.up.set(0,0,1);
  camera.position.set(78,-235,119);
  const material=new T.MeshStandardMaterial({roughness:.68});
  const mesh=new T.Mesh(new T.BufferGeometry(),material);
  const sun=new T.DirectionalLight(0xfff6e4,2.65),rim=new T.DirectionalLight(0xe4edff,2.5);
  sun.position.set(-95,-88,120);rim.position.set(50,75,80);
  scene.add(mesh,sun,rim,new T.HemisphereLight(0xffffff,0xb3a898,1.45));
  const shadowCanvas=document.createElement('canvas');shadowCanvas.width=shadowCanvas.height=128;
  const ctx=shadowCanvas.getContext('2d'),grad=ctx.createRadialGradient(64,64,0,64,64,64);
  grad.addColorStop(0,'#0008');grad.addColorStop(1,'#0000');ctx.fillStyle=grad;ctx.fillRect(0,0,128,128);
  const texture=new T.CanvasTexture(shadowCanvas);
  const shadow=new T.Mesh(new T.PlaneGeometry(115,95),new T.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false}));
  shadow.position.z=-.1;scene.add(shadow);
  let renderer,controls,observer,frame;
  const draw=()=>renderer?.render(scene,camera);
  try {
    const canvas=document.createElement('canvas');
    const context=canvas.getContext('webgl2',{antialias:true});
    if(!context)throw Error('No WebGL');
    renderer=new T.WebGLRenderer({canvas,context});
    renderer.setClearColor(0xe9e9e7);
    renderer.setPixelRatio(Math.min(devicePixelRatio,2));
    host.replaceChildren(canvas);
    controls=new OrbitControls(camera,canvas);
    controls.target.set(0,0,60);controls.enablePan=false;
    controls.minDistance=100;controls.maxDistance=600;controls.update();
    controls.addEventListener('change',draw);
    observer=new ResizeObserver(()=>{
      const {clientWidth:x,clientHeight:y}=host;
      if(!x||!y)return;
      camera.aspect=x/y;
      camera.fov=Math.max(35,2*Math.atan(.24/camera.aspect)*180/Math.PI);
      camera.updateProjectionMatrix();renderer.setSize(x,y,false);draw();
    });
    observer.observe(host);
  } catch {
    host.replaceChildren(raster);
    el('notice').textContent='WebGL unavailable. Showing the source poster. STL export is still available.';
  }

  function rebuild(){
    frame=null;
    const finish=el('finish').value;
    material.vertexColors=finish==='Image colours';
    material.color.set(finish==='Bronze'?0xbd7944:finish==='Porcelain'?0xfff4e2:0xffffff);
    material.metalness=finish==='Bronze'?.45:0;
    material.needsUpdate=true;
    mesh.geometry.dispose();
    mesh.geometry=sculpture(features,+el('turn').value,+el('strength').value);
    const size=mesh.geometry.boundingBox.getSize(new T.Vector3());
    el('dimensions').textContent=size.toArray().map(v=>+v.toFixed(1)).join(' × ')+' mm';
    draw();
  }
  function update(){
    el('turn-value').value=el('turn').value+'°';
    el('strength-value').value=el('strength').value+'%';
    if(frame==null)frame=requestAnimationFrame(rebuild);
  }
  update();
  return {update,download(){
    if(frame!=null){cancelAnimationFrame(frame);rebuild();}
    const binary=new STLExporter().parse(mesh,{binary:true});
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([binary],{type:'model/stl'}));
    a.download='attention-sculpture-120mm.stl';a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  },dispose(){
    cancelAnimationFrame(frame);controls?.dispose();observer?.disconnect();renderer?.dispose();
    shadow.geometry.dispose();shadow.material.dispose();texture.dispose();
    mesh.geometry.dispose();material.dispose();host.replaceChildren();
  }};
}

