
import { BufferGeometry, Float32BufferAttribute } from 'three';

const tau=2*Math.PI;
const bell=x=>Math.exp(-x*x);
const clamp=x=>Math.max(0,Math.min(1,x));
const smooth=x=>clamp(x)**2*(3-2*clamp(x));

// Each horizontal section is a positive radial function around a common axis.
// Rings share indices at the seam. Caps have opposite winding.
export function sculpture(features,turn=95,strength=75) {
  const points=[],colours=[],faces=[],N=192,H=160;
  const twist=turn*tau/360, power=strength/100;
  const total=features.reduce((s,f)=>s+f.weight,0)||1;
  const tone=features.reduce((s,f)=>s+f.light*f.weight,0)/total;
  const phase=features.reduce((s,f)=>s+Math.sin(f.angle)*f.weight,0)/total;
  const folds=3+Math.min(4,Math.floor(features.length/3));
  for(let j=0;j<=H;j++){
    const t=j/H, base=smooth((t-.025)/.19), tip=smooth((t-.79)/.21);
    const neck=.27*bell((t-.56-.08*phase)/.135);
    const body=21+10*bell((t-.28)/.19)+7*bell((t-.75)/.145)-23*neck;
    const radius=(22*(1-base)+base*body)*(1-.74*tip);
    const curl=twist*(t-.28)+.28*Math.sin(t*tau+phase);
    for(let i=0;i<N;i++){
      const theta=tau*i/N, a=theta-curl;
      let lift=0,weight=.06,red=.036,green=.032,blue=.025;
      for(const f of features){
        const angular=Math.cos(a-f.angle);
        const impact=f.weight*bell((t-f.z)/.21)*Math.exp(3.5*(angular-1));
        lift+=impact*(1.5-f.light);
        const mix=.014*f.weight+impact;
        weight+=mix;
        red+=mix*f.rgb[0];green+=mix*f.rgb[1];blue+=mix*f.rgb[2];
      }
      const wave=folds*a+tone*3+1.2*Math.sin(t*5);
      const flute=.18*Math.cos(wave)+.055*Math.sin(2*wave)+.028*Math.cos(6*wave);
      const r=radius*(1+base*power*(flute+.53*Math.tanh(lift)+.16*Math.sin(2*a+phase)));
      const sway=base*power*(7*Math.sin(t*tau+phase)+6*t*phase);
      points.push(sway+r*Math.cos(theta),base*power*6*Math.sin(t*5+tone)+r*Math.sin(theta),120*t);
      colours.push(red/weight,green/weight,blue/weight);
      if(j<H){
        const u=j*N+i,v=j*N+(i+1)%N;
        faces.push(u,v,u+N,v,v+N,u+N);
      }
    }
  }
  for(const j of [0,H]){
    const center=points.length/3;
    for(const arr of [points,colours]){
      for(let k=0;k<3;k++){
        let sum=0;
        for(let i=0;i<N;i++)sum+=arr[3*(j*N+i)+k];
        arr.push(sum/N);
      }
    }
    for(let i=0;i<N;i++){
      const u=j*N+i,v=j*N+(i+1)%N;
      if(j)faces.push(center,u,v);else faces.push(center,v,u);
    }
  }
  const geo=new BufferGeometry();
  geo.setAttribute('position',new Float32BufferAttribute(points,3));
  geo.setAttribute('color',new Float32BufferAttribute(colours,3));
  geo.setIndex(faces);geo.computeVertexNormals();geo.computeBoundingBox();
  return geo;
}

