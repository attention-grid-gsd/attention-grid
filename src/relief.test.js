import test from 'node:test';
import assert from 'node:assert/strict';
import { Mesh } from 'three';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { relief } from './relief.js';

test('full print mesh is watertight with outward normals and positive base',()=>{
  const w=201,h=251;
  const data=Uint8Array.from({length:4*w*h},(_,i)=>Math.floor(i/4)%256);
  const geo=relief(data,w,h,6,false);
  const idx=geo.index.array, p=geo.attributes.position;
  const edges=new Map(), N=p.count;
  for(let i=0;i<idx.length;i+=3){
    for(let j=0;j<3;j++){
      const a=idx[i+j],b=idx[i+(j+1)%3];
      assert.notEqual(a,b);
      const key=Math.min(a,b)*N+Math.max(a,b);
      edges.set(key,(edges.get(key)||0)+(a<b?1:10));
    }
  }
  assert.ok([...edges.values()].every(v=>v===11));
  assert.equal(N-edges.size+idx.length/3,2);
  assert.equal(p.getZ(0),2);
  assert.equal(p.getZ(255),8);
  geo.computeBoundingBox();
  assert.deepEqual(geo.boundingBox.min.toArray(),[-50,-62.5,0]);
  assert.deepEqual(geo.boundingBox.max.toArray(),[50,62.5,8]);
  const file=new STLExporter().parse(new Mesh(geo),{binary:true});
  assert.equal(file.byteLength,84+50*idx.length/3);
  assert.ok(file.getFloat32(92,true)>0);
  assert.ok(file.getFloat32(file.byteLength-42,true)<0);
});
test('inverting dark pixels changes their height without moving the base',()=>{
  const g=relief(new Uint8Array(16),2,2,3,true);
  assert.equal(g.attributes.position.getZ(0),5);
  assert.equal(g.attributes.position.getZ(4),0);
});
