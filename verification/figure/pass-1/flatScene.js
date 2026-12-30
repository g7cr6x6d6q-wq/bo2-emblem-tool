// Recognize an opaque blue/green scene with a straight, continuous horizon.
// These fields are single fills even when compression or shading creates many colors.
import { compareStructure } from '../structuralScore.js';
const distance = (a,b) => a.reduce((sum,v,c)=>sum+(v-b[c])**2,0);

export function detectFlatScene(Tp,Ta,res) {
  if (!Ta.every(a=>a>.98)) return null;
  const rgbAt=p=>[Tp[p*3],Tp[p*3+1],Tp[p*3+2]];
  function dominant(y0,y1) {
    const bins=new Map();
    for(let y=y0;y<y1;y++) for(let x=0;x<res;x++) {
      const rgb=rgbAt(y*res+x),key=rgb.map(v=>Math.floor(v*8)).join(',');
      const bin=bins.get(key)||{count:0,sum:[0,0,0]};bin.count++;
      for(let c=0;c<3;c++)bin.sum[c]+=rgb[c];bins.set(key,bin);
    }
    const best=[...bins.values()].sort((a,b)=>b.count-a.count)[0];
    return best?.count>(y1-y0)*res*.25 ? best.sum.map(v=>v/best.count) : null;
  }
  const sky=dominant(0,Math.floor(res/3)),ground=dominant(Math.floor(res*2/3),res);
  if(!sky||!ground||sky[2]-sky[0]<.2||sky[2]<sky[1]||ground[1]<ground[0]*1.3
    ||ground[1]<ground[2]*1.3||distance(sky,ground)<.1)return null;
  const groundRows=[];
  for(let y=0;y<res;y++) {
    let count=0;
    for(let x=0;x<res;x++) if(distance(rgbAt(y*res+x),ground)<.025)count++;
    groundRows.push(count/res);
  }
  const horizon=groundRows.findIndex((fraction,y)=>y>res*.3&&fraction>.5);
  if(horizon<0||horizon>res*.85||groundRows.slice(horizon).filter(f=>f>.25).length<(res-horizon)*.9)return null;
  // Both sides must show the same horizon; a green logo in a blue field is not ground.
  for(const x of [0,res-1]) {
    let above=0,below=0;
    for(let y=0;y<res;y++) {
      const rgb=rgbAt(y*res+x);
      if(y<horizon&&distance(rgb,sky)<.04)above++;
      if(y>=horizon&&distance(rgb,ground)<.025)below++;
    }
    if(above<horizon*.35||below<(res-horizon)*.8)return null;
  }
  const skyMask=new Uint8Array(res*res),groundMask=new Uint8Array(res*res);
  for(let p=0;p<res*res;p++) {
    const rgb=rgbAt(p),y=Math.floor(p/res);
    skyMask[p]=+(y<horizon&&distance(rgb,sky)<.025);
    groundMask[p]=+(y>=horizon&&distance(rgb,ground)<.025);
  }
  return {sky,ground,horizon:horizon*300/res,skyMask,groundMask};
}

export function foliageRegion(Tp,res,scene) {
  const eligible=new Uint8Array(res*res),seen=new Uint8Array(res*res);
  for(let p=0;p<eligible.length;p++) {
    const [r,g,b]=Tp.subarray(p*3,p*3+3);
    eligible[p]=+(g>r*1.4&&g>b*1.3&&g>.12&&g<scene.ground[1]-.12&&Math.floor(p/res)*300/res<scene.horizon);
  }
  let best=[];
  for(let start=0;start<eligible.length;start++) {
    if(!eligible[start]||seen[start])continue;
    const todo=[start],points=[];seen[start]=1;
    while(todo.length) {
      const p=todo.pop(),x=p%res,y=Math.floor(p/res);points.push(p);
      for(const q of [x>0?p-1:-1,x<res-1?p+1:-1,y>0?p-res:-1,y<res-1?p+res:-1])
        if(q>=0&&eligible[q]&&!seen[q]){seen[q]=1;todo.push(q);}
    }
    if(points.length>best.length)best=points;
  }
  if(best.length<res*res*.025)return null;
  const coverage=new Uint8Array(res*res),rgb=[0,0,0];
  let x=0,y=0;
  for(const p of best){coverage[p]=1;x+=p%res;y+=Math.floor(p/res);for(let c=0;c<3;c++)rgb[c]+=Tp[p*3+c];}
  x/=best.length;y/=best.length;
  let u20=0,u02=0,u11=0;
  for(const p of best){const dx=p%res-x,dy=Math.floor(p/res)-y;u20+=dx*dx;u02+=dy*dy;u11+=dx*dy;}
  u20/=best.length;u02/=best.length;u11/=best.length;
  const root=Math.sqrt((u20-u02)**2/4+u11**2),scale=300/res;
  return {coverage,count:best.length,area:best.length/(res*res),x:(x+.5)*scale,y:(y+.5)*scale,
    rx:Math.sqrt((u20+u02)/2+root)*scale,ry:Math.sqrt(Math.max(.25,(u20+u02)/2-root))*scale,
    theta:.5*Math.atan2(2*u11,u20-u02),rgb:rgb.map(v=>v/best.length)};
}

export function fieldAgreement(target,rendered) {
  const res=target.width,Ta=new Float32Array(res*res),Tp=new Float32Array(res*res*3);
  for(let p=0;p<Ta.length;p++){Ta[p]=target.data[p*4+3]/255;for(let c=0;c<3;c++)Tp[p*3+c]=target.data[p*4+c]/255;}
  const scene=detectFlatScene(Tp,Ta,res);
  if(!scene)return null;
  return ['sky','ground'].map(role=>{
    let error=0,count=0;
    for(let p=0;p<Ta.length;p++)if(scene[`${role}Mask`][p]){
      count++;for(let c=0;c<3;c++)error+=(target.data[p*4+c]-rendered.data[p*4+c])**2/(255*255*3);
    }
    return {role,error:error/count,count};
  });
}

export function compareFlatScene(target,before,after,layers,beforeError,afterError) {
  const baseline=fieldAgreement(target,before),candidate=fieldAgreement(target,after);
  if(!baseline||!candidate)return {keep:false};
  const structure=compareStructure(target,before,after,beforeError,afterError);
  const noLostObjects=structure.candidate.components.every(component=>{
    const old=structure.baseline.components.find(c=>c.id===component.id);
    if(!old)return true;
    // A near-absent object's contour can have incidental matches against the old ground.
    const contourAllowance=old.recall<.1&&(old.boundaryF1??1)<.4?.05:.03;
    return component.recall>=old.recall-.03&&(component.boundaryF1===undefined
      ||component.boundaryF1>=old.boundaryF1-contourAllowance);
  });
  const singleFields=['sky','ground'].every(role=>{
    const matches=layers.filter(l=>l.sceneRole===role);
    return matches.length===1&&matches[0].opacity===1;
  })&&layers.filter(l=>l.sceneRole==='bush').length<=1;
  const oldFieldError=baseline.reduce((sum,f)=>sum+f.error,0),newFieldError=candidate.reduce((sum,f)=>sum+f.error,0);
  return {baseline,candidate,structure,keep:singleFields&&layers.length<=32&&noLostObjects
    &&newFieldError<oldFieldError*.8&&candidate.every((f,i)=>f.error<=baseline[i].error)
    &&structure.gain>=-.015&&afterError<=beforeError*1.15};
}

