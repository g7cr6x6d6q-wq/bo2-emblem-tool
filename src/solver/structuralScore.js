// Compare real rendered images, independent of the search grid or catalog masks.
// Dark-detail F1 balances missing strokes against invented strokes. Connected
// color-component recall prevents a detail gain from deleting another object.
function colorFamily(data, p) {
  const o=p*4,r=data[o],g=data[o+1],b=data[o+2];
  if(data[o+3]<128)return -1;
  const v=Math.max(r,g,b),lo=Math.min(r,g,b),d=v-lo;
  if(v<69)return 0;
  if(d/Math.max(v,1)<.2)return v>127?1:2;
  let h=v===r?(g-b)/d:v===g?2+(b-r)/d:4+(r-g)/d;
  h=(h*60+360)%360;
  const family=h<20||h>=340?3:h<50?4:h<90?5:h<170?6:h<200?7:h<260?8:h<310?9:10;
  return family+(v<115?8:0);
}

function nearby(labels,p,value,width,height,radius=1) {
  const x=p%width,y=Math.floor(p/width);
  for(let yy=Math.max(0,y-radius);yy<=Math.min(height-1,y+radius);yy++)
    for(let xx=Math.max(0,x-radius);xx<=Math.min(width-1,x+radius);xx++)
      if(labels[yy*width+xx]===value)return true;
  return false;
}

function isBoundary(labels,p,width,height) {
  const x=p%width,y=Math.floor(p/width),family=labels[p];
  return !x||x===width-1||!y||y===height-1||labels[p-1]!==family||labels[p+1]!==family||labels[p-width]!==family||labels[p+width]!==family;
}

function contourScore(points,family,sourceLabels,outputLabels,width,height) {
  const source=new Uint8Array(width*height),member=new Uint8Array(source.length),output=new Uint8Array(source.length),a=[],b=[];
  let x0=width,x1=0,y0=height,y1=0;
  for(const p of points){member[p]=1;const x=p%width,y=Math.floor(p/width);x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);if(isBoundary(sourceLabels,p,width,height)){source[p]=1;a.push(p);}}
  for(let y=Math.max(0,y0-2);y<=Math.min(height-1,y1+2);y++)for(let x=Math.max(0,x0-2);x<=Math.min(width-1,x1+2);x++){
    const p=y*width+x;if(outputLabels[p]===family&&isBoundary(outputLabels,p,width,height)){
      // A nearby, separate source object of the same color owns its own contour.
      // Recovering a ray inside the sun's bounding box must not damage the sun score.
      if(!nearby(member,p,1,width,height,2)&&nearby(sourceLabels,p,family,width,height,2))continue;
      output[p]=1;b.push(p);
    }
  }
  const recall=a.length?a.filter(p=>nearby(output,p,1,width,height,2)).length/a.length:1;
  const precision=b.length?b.filter(p=>nearby(source,p,1,width,height,2)).length/b.length:0;
  return precision+recall?2*precision*recall/(precision+recall):0;
}

export function scoreStructure(target,render) {
  const {width,height}=target,n=width*height;
  if(render.width!==width||render.height!==height)throw new Error('Image dimensions differ');
  const sourceLabels=new Int16Array(n),outputLabels=new Int16Array(n);
  for(let p=0;p<n;p++){sourceLabels[p]=colorFamily(target.data,p);outputLabels[p]=colorFamily(render.data,p);}
  let sourceDark=0,outputDark=0,recalled=0,precise=0,weightedError=0,weightSum=0;
  for(let p=0;p<n;p++) {
    if(sourceLabels[p]===0){sourceDark++;if(nearby(outputLabels,p,0,width,height))recalled++;}
    if(outputLabels[p]===0){outputDark++;if(nearby(sourceLabels,p,0,width,height))precise++;}
    const w=sourceLabels[p]===0?8:1,o=p*4,ta=target.data[o+3]/255,oa=render.data[o+3]/255;
    weightSum+=w;
    for(let c=0;c<3;c++)weightedError+=w*((target.data[o+c]*ta-render.data[o+c]*oa)/255)**2;
    weightedError+=w*2*(ta-oa)**2;
  }
  const precision=outputDark?precise/outputDark:sourceDark?0:1;
  const recall=sourceDark?recalled/sourceDark:1;
  const darkF1=precision+recall?2*precision*recall/(precision+recall):0;
  const seen=new Uint8Array(n),components=[],minSize=Math.max(8,Math.round(n*.0005));
  for(let p=0;p<n;p++)if(sourceLabels[p]>=0&&!seen[p]) {
    const points=[p],family=sourceLabels[p];seen[p]=1;
    let matches=0;
    for(let k=0;k<points.length;k++) {
      const q=points[k],x=q%width,y=Math.floor(q/width);
      if(nearby(outputLabels,q,family,width,height))matches++;
      for(const r of [x?q-1:-1,x+1<width?q+1:-1,y?q-width:-1,y+1<height?q+width:-1])
        if(r>=0&&!seen[r]&&sourceLabels[r]===family){seen[r]=1;points.push(r);}
    }
    if(points.length>=minSize)components.push({id:p,family,size:points.length,recall:matches/points.length,
      // Neutral and dark strokes can share an object bounding box (a sign and
      // its lettering). Use recall for those, and contours for colored fills.
      boundaryF1:family>=3?contourScore(points,family,sourceLabels,outputLabels,width,height):undefined});
  }
  return {darkF1,precision,recall,weightedError:weightedError/(weightSum*5),components};
}

export function compareStructure(target,before,after,beforeError,afterError) {
  const baseline=scoreStructure(target,before),candidate=scoreStructure(target,after);
  const regressions=candidate.components.filter((c,i)=>c.recall<baseline.components[i].recall-.03
    ||(c.boundaryF1!==undefined&&c.boundaryF1<baseline.components[i].boundaryF1-.03));
  const gain=candidate.darkF1-baseline.darkF1;
  return {baseline,candidate,gain,regressions,
    keep:gain>=.03&&candidate.precision>=baseline.precision-.04&&regressions.length===0
      &&afterError<=beforeError*1.2&&candidate.weightedError<=baseline.weightedError*.98};
}

// Figure and ray repairs must improve real details without sacrificing other
// source objects. Rays can improve even when there are no dark strokes nearby.
export function keepFigureDetails(structure,beforeError,afterError) {
  const {baseline,candidate,gain,regressions}=structure;
  const rayGain=candidate.components.some((c,i)=>c.family===5&&c.recall>baseline.components[i].recall+.25);
  return regressions.length===0&&candidate.precision>=baseline.precision-.04
    &&candidate.weightedError<=baseline.weightedError*.99&&afterError<=beforeError*1.03
    &&(gain>=.02||rayGain);
}

export function keepInkBudget(structure,beforeError,afterError,width,height,beforeLayers,afterLayers) {
  const {baseline,candidate,gain,regressions}=structure;
  const rays=layers=>layers.filter(l=>l.componentRole==='sun-ray').length;
  const donated=rays(beforeLayers)-rays(afterLayers);
  if(afterLayers.length>32||donated<0||donated>3||(donated>0&&rays(afterLayers)<1))return false;
  // A sun-ray trade changes the sky's internal boundary too. Allow exactly that
  // trade, while preserving the actual sky, terrain and figure settings.
  const settings=l=>[l.shapeName,l.x,l.y,l.rotation,l.scaleX,l.scaleY,l.scaleMode,l.hue,l.saturation,l.brightness,l.opacity,l.outline];
  for(const old of beforeLayers.filter(l=>l.protected)) {
    const next=afterLayers.find(l=>l.id===old.id);
    if(!next||!next.protected||JSON.stringify(settings(old))!==JSON.stringify(settings(next)))return false;
  }
  for(const role of ['sky','ground','bush','figure-fill','figure-outline']) {
    const old=beforeLayers.find(l=>l.sceneRole===role||l.componentRole===role),next=afterLayers.find(l=>l.sceneRole===role||l.componentRole===role);
    if(old&&(!next||JSON.stringify(settings(old))!==JSON.stringify(settings(next))))return false;
  }
  const yellowLoss=regressions.filter(c=>c.family===5&&c.size<width*height*.01);
  if(yellowLoss.length>donated)return false;
  const otherLoss=regressions.filter(c=>!yellowLoss.includes(c)&&!(donated>0&&c.family===8&&c.size>width*height*.1
    &&c.recall>=baseline.components.find(b=>b.id===c.id).recall-.03));
  return otherLoss.length===0&&gain>=.02&&candidate.precision>=baseline.precision-.035
    &&candidate.weightedError<=baseline.weightedError*.98&&afterError<=beforeError*1.12;
}
