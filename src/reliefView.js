import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { relief } from './relief.js';

export function buildPreview(host,raster){
  const el=id=>document.getElementById(id);
  const {width:w,height:h}=raster;
  const pixels=raster.getContext('2d').getImageData(0,0,w,h).data;
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(36,1,1,1200);
  camera.up.set(0,0,1);
  camera.position.set(78,-172,193);
  const material=new T.MeshStandardMaterial({color:0xe7d8bf,roughness:.87});
  const mesh=new T.Mesh(new T.BufferGeometry(),material);
  const light=new T.DirectionalLight(0xfff8ee,3);
  light.position.set(-95,60,55);
  scene.add(mesh,light,new T.AmbientLight(0xffffff,1));
  let renderer,controls,observer;
  const draw=()=>renderer?.render(scene,camera);
  try {
    const canvas=document.createElement('canvas');
    const context=canvas.getContext('webgl2',{antialias:true});
    if (!context) throw Error('No WebGL');
    renderer=new T.WebGLRenderer({canvas,context});
    renderer.setClearColor(0xe9e9e7);
    renderer.setPixelRatio(Math.min(devicePixelRatio,2));
    host.replaceChildren(canvas);
    controls=new OrbitControls(camera,canvas);
    controls.enablePan=false;controls.minDistance=70;controls.maxDistance=600;
    controls.addEventListener('change',draw);
    observer=new ResizeObserver(()=>{
      const {clientWidth:x,clientHeight:y}=host;
      if(!x||!y)return;
      camera.aspect=x/y;camera.updateProjectionMatrix();
      renderer.setSize(x,y,false);draw();
    });
    observer.observe(host);
  } catch {
    host.replaceChildren(raster);
    el('notice').textContent='WebGL unavailable. Showing the source poster. STL export is still available.';
  }
  function update(){
    const depth=+el('depth').value;
    el('depth-label').value=depth+' mm';
    mesh.geometry.dispose();
    mesh.geometry=relief(pixels,w,h,depth,el('invert').checked);
    draw();
  }
  update();
  return {update,download(){
    const binary=new STLExporter().parse(mesh,{binary:true});
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([binary],{type:'model/stl'}));
    a.download='attention-relief-100x125mm.stl';a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  },dispose(){
    controls?.dispose();observer?.disconnect();renderer?.dispose();
    mesh.geometry.dispose();material.dispose();host.replaceChildren();
  }};
}
