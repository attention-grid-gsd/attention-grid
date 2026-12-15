
import test from 'node:test';
import assert from 'node:assert/strict';
import { Mesh } from 'three';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { sculpture } from './sculpture.js';

const f={z:.6,angle:1,weight:1,light:.6,rgb:[.7,.1,.3]};
test('flat base, positive volume, outward caps and closed manifold at twist extremes',()=>{
  for(const turn of [-180,0,180]){
    const geo=sculpture([f,{...f,z:.3,angle:3}],turn,100);
    const idx=geo.index.array, p=geo.attributes.position;
    const edges=new Map(), N=p.count;
    let volume=0;
    for(let i=0;i<idx.length;i+=3){
      for(let j=0;j<3;j++){
        const a=idx[i+j],b=idx[i+(j+1)%3];
        assert.notEqual(a,b);
        const key=Math.min(a,b)*N+Math.max(a,b);
        edges.set(key,(edges.get(key)||0)+(a<b?1:10));
      }
      const a=idx[i],b=idx[i+1],c=idx[i+2];
      volume+=p.getX(a)*(p.getY(b)*p.getZ(c)-p.getZ(b)*p.getY(c))
        +p.getY(a)*(p.getZ(b)*p.getX(c)-p.getX(b)*p.getZ(c))
        +p.getZ(a)*(p.getX(b)*p.getY(c)-p.getY(b)*p.getX(c));
    }
    assert.ok(volume>0);
    assert.ok([...edges.values()].every(v=>v===11));
    assert.equal(N-edges.size+idx.length/3,2);
    assert.equal(geo.boundingBox.min.z,0);
    assert.equal(geo.boundingBox.max.z,120);
    const file=new STLExporter().parse(new Mesh(geo),{binary:true});
    assert.equal(file.byteLength,84+50*idx.length/3);
    assert.ok(file.getFloat32(file.byteLength-42,true)>0);
    assert.ok(file.getFloat32(file.byteLength-50*193+8,true)<0);
  }
});
test('changing layer position, colour luminance and rank weight changes shape',()=>{
  const original=sculpture([f]).attributes.position.array;
  for(const change of [{weight:2},{z:.3},{angle:3},{light:.1}]){
    const modified=sculpture([{...f,...change}]).attributes.position.array;
    assert.ok(modified.some((x,i)=>Math.abs(x-original[i])>.01));
  }
});

