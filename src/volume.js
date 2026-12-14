import {imageStyle,tint} from './imageStyle.js';
import * as T from 'three';
import {MarchingCubes} from 'three/addons/objects/MarchingCubes.js';

export function volumeFactory(){
  const n=80, mid=n/2, mc=new MarchingCubes(n,new T.MeshStandardMaterial(),false,false,65000);
  mc.isolation=.001;
  const c=document.createElement('canvas');c.width=c.height=n;
  const g=c.getContext('2d',{willReadFrequently:true});
  return (img,poly)=>{
    const style=imageStyle(img,poly);const w=img.naturalWidth,h=img.naturalHeight;
    const bounds=poly||[[0,0],[1,1]];
    const span=k=>{const v=bounds.map(p=>p[k]);return [Math.min(...v),Math.max(...v)]};
    const [x,X]=span(0),[y,Y]=span(1);
    const scale=(n-14)/Math.max((X-x)*w,(Y-y)*h);
    const W=w*scale,H=h*scale,a=mid-W*(x+X)/2,b=mid-H*(y+Y)/2;
    g.clearRect(0,0,n,n);g.drawImage(img,a,b,W,H);
    const rgb=g.getImageData(0,0,n,n).data;
    const light=i=>(rgb[i*4]*.3+rgb[i*4+1]*.6+rgb[i*4+2]*.1)/255;
    g.clearRect(0,0,n,n);g.fillStyle='white';g.beginPath();
    if(poly){
      for(const [u,v] of poly)g.lineTo(a+u*W,b+v*H);
      g.fill();
    }else{
      const levels=[];
      for(let i=0;i<n*n;i++)if(rgb[4*i+3]) levels.push(light(i));
      const threshold=levels.sort((a,b)=>a-b)[Math.floor(levels.length*.51)];
      for(let i=0;i<n*n;i++)if(rgb[4*i+3]&&light(i)>=threshold)g.fillRect(i%n,Math.floor(i/n),1,1);
    }
    function blur(r){
      const tmp=document.createElement('canvas');tmp.width=tmp.height=n;
      const ctx=tmp.getContext('2d');ctx.filter='blur('+r+'px)';ctx.drawImage(c,0,0);
      return ctx.getImageData(0,0,n,n).data;
    }
    const edge=blur(1.65-style.angular),body=blur(5),core=blur(11);
    mc.reset();
    for(let j=0;j<n;j++)for(let i=0;i<n;i++){
      const p=i+(n-1-j)*n,q=p*4+3;
      const d=(edge[q]*.45+body[q]*.34+core[q]*.21)/255-.41;
      const bend=(1-style.angular)*(3*Math.sin(i*.14+j*.07)+1.8*Math.cos(j*.23))+light(p)*(1+3*style.detail);
      const depth=30-14*style.angular-4*style.mean;
      for(let z=0;z<n;z++)mc.field[i+j*n+z*n*n]=d-Math.abs((z-mid-bend)/depth)**(2+style.angular*4);
    }
    mc.update();
    if(!mc.count||mc.count>65000*3)throw Error('Choose a larger outline');
    const geo=new T.BufferGeometry();
    for(const key of ['position','normal'])geo.setAttribute(key,new T.BufferAttribute(mc.geometry.attributes[key].array.slice(0,mc.count*3),3));
    const pos=geo.attributes.position,uv=[];
    for(let i=0;i<pos.count;i++)uv.push((mid+pos.getX(i)*mid-a)/W,1-(mid-1-pos.getY(i)*mid-b)/H);
    geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
    geo.center();const size=geo.boundingBox.getSize(new T.Vector3());
    const s=2/Math.max(size.x,size.y,size.z);
    geo.scale(s,s,s);geo.userData.style=style;tint(geo,style);return geo;
  };
}
