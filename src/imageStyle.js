import * as T from 'three';

// Sample only the pixels inside the chosen outline, in source UV space.
export function imageStyle(img,poly){
 const c=document.createElement('canvas');c.width=c.height=96;
 const g=c.getContext('2d');
 if(poly){
   g.beginPath();for(const [x,y] of poly)g.lineTo(x*96,y*96);g.clip();
 }
 g.drawImage(img,0,0,96,96);
 const data=g.getImageData(0,0,96,96).data;
 const bins=new Map();
 let n=0,sum=0,squares=0,edges=0,sat=0,axis=0;
 const light=i=>(data[i]*.299+data[i+1]*.587+data[i+2]*.114)/255;
 for(let i=0;i<data.length;i+=4){
   if(data[i+3]<100)continue;
   const r=data[i],b=data[i+2],a=data[i+1],l=light(i);
   const s=(Math.max(r,a,b)-Math.min(r,a,b))/255;
   n++;sum+=l;squares+=l*l;sat+=s;
   const key=(r>>6)*16+(a>>6)*4+(b>>6);
   const bin=bins.get(key)||[0,0,0,0,0];
   bin[0]+=r;bin[1]+=a;bin[2]+=b;bin[3]++;bin[4]+=(.25+s*4)*(.45+Math.sin(Math.PI*l));
   bins.set(key,bin);
   if(i%384&&i>=384&&data[i-1]&&data[i-381]){
     const dx=Math.abs(l-light(i-4)),dy=Math.abs(l-light(i-384));
     edges+=dx+dy;axis+=Math.abs(dx-dy);
   }
 }
 if(!n)throw Error('Empty selection');
 const ordered=[...bins.values()].sort((a,b)=>b[4]-a[4]);
 const color=bin=>new T.Color().setRGB(...bin.slice(0,3).map(v=>v/bin[3]/255),T.SRGBColorSpace);
 const base=color(ordered[0]),accent=color(ordered.find(v=>Math.abs(color(v).r-base.r)+Math.abs(color(v).g-base.g)+Math.abs(color(v).b-base.b)>.32)||ordered[1]||ordered[0]);
 const mean=sum/n,contrast=Math.sqrt(Math.max(0,squares/n-mean*mean));
 const detail=T.MathUtils.clamp((edges/n-.035)*6,0,1);
 const angular=T.MathUtils.clamp((axis/(edges||1)-.46)*4+detail*.5,0,1);
 const metalness=T.MathUtils.clamp(.32+contrast*2.2-sat/n*1.8,.08,.93);
 const roughness=.16+.36*detail+.12*mean;
 const name=metalness>.66?'Alloy':roughness>.43?'Stoneware':sat/n>.2?'Enamel':'Glaze';
 return {base,accent,mean,detail,angular,metalness,roughness,name};
}

export function tint(geo,style){
 const p=geo.attributes.position,colors=new Float32Array(p.count*3),col=new T.Color();
 for(let i=0;i<p.count;i++){
   const f=.5+.5*Math.sin(p.getY(i)*3+p.getX(i)*2+p.getZ(i)*4);
   col.copy(style.base).lerp(style.accent,f*f*.88).multiplyScalar(1.18).toArray(colors,i*3);
 }
 geo.setAttribute('color',new T.BufferAttribute(colors,3));
}
