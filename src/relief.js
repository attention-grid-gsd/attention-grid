import { BufferGeometry, Float32BufferAttribute } from 'three';

// XY in mm, Z up. Image rows run top to bottom, opposite the mesh Y axis.
export function relief(pixels,w,h,depth,invert) {
  const points=[],faces=[],rim=[];
  const at=(i,j)=>j*w+i;
  for(let j=0;j<h;j++) for(let i=0;i<w;i++){
    const a=at(i,j),k=4*a;
    const light=(.2126*pixels[k]+.7152*pixels[k+1]+.0722*pixels[k+2])/255;
    points.push(100*i/(w-1)-50,62.5-125*j/(h-1),2+depth*(invert?1-light:light));
    if(i<w-1 && j<h-1) faces.push(a,a+w,a+1,a+1,a+w,a+w+1);
  }
  // Counterclockwise perimeter. One shared edge per side segment and cap triangle.
  for(let i=0;i<w-1;i++)rim.push(at(i,h-1));
  for(let j=h-1;j>0;j--)rim.push(at(w-1,j));
  for(let i=w-1;i>0;i--)rim.push(at(i,0));
  for(let j=0;j<h-1;j++)rim.push(at(0,j));
  const base=w*h, center=base+rim.length;
  rim.forEach((a,i)=>{
    const j=(i+1)%rim.length;
    points.push(points[a*3],points[a*3+1],0);
    faces.push(a,base+i,rim[j],rim[j],base+i,base+j,center,base+j,base+i);
  });
  points.push(0,0,0);
  const geo=new BufferGeometry();
  geo.setAttribute('position',new Float32BufferAttribute(points,3));
  geo.setIndex(faces);
  geo.computeVertexNormals();
  return geo;
}
