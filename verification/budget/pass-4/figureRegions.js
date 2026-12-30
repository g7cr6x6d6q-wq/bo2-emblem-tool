// Source components, rather than hand-authored coordinates, drive coherent repairs.
export function componentRegion(points,Tp,res) {
  const coverage=new Uint8Array(res*res),rgb=[0,0,0];let x=0,y=0;
  for(const p of points){coverage[p]=1;x+=p%res;y+=Math.floor(p/res);for(let c=0;c<3;c++)rgb[c]+=Tp[p*3+c];}
  x/=points.length;y/=points.length;let xx=0,yy=0,xy=0;
  for(const p of points){const dx=p%res-x,dy=Math.floor(p/res)-y;xx+=dx*dx;yy+=dy*dy;xy+=dx*dy;}
  xx/=points.length;yy/=points.length;xy/=points.length;
  const root=Math.sqrt((xx-yy)**2/4+xy**2),scale=300/res;
  return {points,coverage,count:points.length,area:points.length/(res*res),x:(x+.5)*scale,y:(y+.5)*scale,
    rx:Math.sqrt((xx+yy)/2+root)*scale,ry:Math.sqrt(Math.max(.25,(xx+yy)/2-root))*scale,
    theta:.5*Math.atan2(2*xy,xx-yy),rgb:rgb.map(v=>v/points.length)};
}

export function connectedRegions(Tp,Ta,res,predicate) {
  const eligible=new Uint8Array(res*res),seen=new Uint8Array(res*res),regions=[];
  for(let p=0;p<eligible.length;p++)eligible[p]=+(Ta[p]>.9&&predicate(Tp.subarray(p*3,p*3+3),p%res,Math.floor(p/res)));
  for(let start=0;start<eligible.length;start++) {
    if(!eligible[start]||seen[start])continue;
    const points=[start];seen[start]=1;
    for(let k=0;k<points.length;k++) {
      const p=points[k],x=p%res,y=Math.floor(p/res);
      for(const q of [x>0?p-1:-1,x<res-1?p+1:-1,y>0?p-res:-1,y<res-1?p+res:-1])
        if(q>=0&&eligible[q]&&!seen[q]){seen[q]=1;points.push(q);}
    }
    if(points.length>=Math.max(4,res*res*.00035))regions.push(componentRegion(points,Tp,res));
  }
  return regions.sort((a,b)=>b.count-a.count);
}

export function figureRegion(Tp,Ta,res,scene) {
  return connectedRegions(Tp,Ta,res,(rgb,_x,y)=>Math.min(...rgb)>.4&&Math.max(...rgb)>.55
    &&Math.max(...rgb)-Math.min(...rgb)<.18&&y*300/res<scene.horizon)
    .find(region=>{const box=componentBox(region,res);return region.area>.012&&box.height>75&&box.height>box.width*1.25;})||null;
}

export function componentBox(region,res) {
  let x0=res,y0=res,x1=0,y1=0;
  for(const p of region.points){const x=p%res,y=Math.floor(p/res);x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);}
  const scale=300/res;
  return {left:x0*scale,top:y0*scale,width:(x1-x0+1)*scale,height:(y1-y0+1)*scale};
}

export function splitCoverage(mask,res,minSize=2) {
  const seen=new Uint8Array(mask.length),parts=[];
  for(let start=0;start<mask.length;start++)if(mask[start]>.5&&!seen[start]) {
    const points=[start];seen[start]=1;
    for(let i=0;i<points.length;i++){
      const p=points[i],x=p%res,y=Math.floor(p/res);
      for(const q of [x?p-1:-1,x+1<res?p+1:-1,y?p-res:-1,y+1<res?p+res:-1])
        if(q>=0&&!seen[q]&&mask[q]>.5){seen[q]=1;points.push(q);}
    }
    if(points.length>=minSize)parts.push(points);
  }
  return parts;
}

export function longestStroke(region,res) {
  const scale=300/res;let best=[];
  for(let angle=0;angle<180;angle+=3) {
    const theta=angle*Math.PI/180,c=Math.cos(theta),s=Math.sin(theta),bins=new Map();
    for(const p of region.points){const x=(p%res+.5)*scale,y=(Math.floor(p/res)+.5)*scale,bin=Math.round((-s*x+c*y)/scale);
      const values=bins.get(bin)||[];values.push(p);bins.set(bin,values);}
    for(const [bin,values]of bins) {
      const points=[...values,...(bins.get(bin-1)||[])];
      if(points.length>best.length)best=points;
    }
  }
  if(best.length<10)return null;
  // Reject short dense blobs; the proposal must actually be a long thin stroke.
  const points=best.map(p=>[(p%res+.5)*scale,(Math.floor(p/res)+.5)*scale]);
  let length=0;for(const a of points)for(const b of points)length=Math.max(length,Math.hypot(a[0]-b[0],a[1]-b[1]));
  return length>25?best:null;
}

export function sunRegions(Tp,Ta,res) {
  const yellow=connectedRegions(Tp,Ta,res,([r,g,b])=>r>.65&&g>.55&&b<.45&&r>b*1.7&&g>b*1.6);
  const sun=yellow.find(r=>{const box=componentBox(r,res);return r.area>.015&&(box.left<300/res||box.top<300/res);});
  if(!sun)return null;
  const rays=yellow.filter(r=>r!==sun&&r.count>res*res*.0006&&r.count<sun.count*.3
    &&Math.hypot(r.x-sun.x,r.y-sun.y)<150&&r.rx>r.ry*2);
  return rays.length>=2?{sun,rays}:null;
}

// Fit the visible arc, excluding the canvas clipping edges.
export function circleOnArc(region,res) {
  const rows=[],mask=region.coverage,scale=300/res;
  for(const p of region.points){const x=p%res,y=Math.floor(p/res);
    if(x<=1||y<=1||x>=res-2||y>=res-2)continue;
    if(!mask[p-1]||!mask[p+1]||!mask[p-res]||!mask[p+res])rows.push([(x+.5)*scale,(y+.5)*scale]);
  }
  if(rows.length<8)return null;
  const matrix=Array.from({length:3},()=>[0,0,0,0]);
  for(const [x,y]of rows){const a=[x,y,1],b=-(x*x+y*y);for(let i=0;i<3;i++){for(let j=0;j<3;j++)matrix[i][j]+=a[i]*a[j];matrix[i][3]+=a[i]*b;}}
  for(let i=0;i<3;i++){
    let pivot=i;for(let j=i+1;j<3;j++)if(Math.abs(matrix[j][i])>Math.abs(matrix[pivot][i]))pivot=j;
    [matrix[i],matrix[pivot]]=[matrix[pivot],matrix[i]];
    const div=matrix[i][i];if(Math.abs(div)<1e-8)return null;for(let j=i;j<4;j++)matrix[i][j]/=div;
    for(let k=0;k<3;k++)if(k!==i){const factor=matrix[k][i];for(let j=i;j<4;j++)matrix[k][j]-=factor*matrix[i][j];}
  }
  const x=-matrix[0][3]/2,y=-matrix[1][3]/2,radius=Math.sqrt(x*x+y*y-matrix[2][3]);
  return Number.isFinite(radius)&&radius>10&&radius<150?{x,y,radius}:null;
}
