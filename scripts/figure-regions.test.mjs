import {test} from 'node:test';
import assert from 'node:assert/strict';
import {figureRegion,sunRegions,circleOnArc,componentBox,connectedRegions,splitCoverage,longestStroke,componentRegion} from '../src/solver/search/figureRegions.js';

function image(predicate,res=150) {
  const Tp=new Float32Array(res*res*3),Ta=new Float32Array(res*res).fill(1);
  for(let y=0;y<res;y++)for(let x=0;x<res;x++)Tp.set(predicate((x+.5)*300/res,(y+.5)*300/res),(y*res+x)*3);
  return {Tp,Ta,res};
}
test('figure detection follows a translated neutral body and excludes a wide sign and small patch',()=>{
  for(const offset of [0,40]) {
    const {Tp,Ta,res}=image((x,y)=>x>=65+offset&&x<99+offset&&y>=40&&y<190
      ||x>=180&&x<275&&y>=65&&y<100||x>=10&&x<20&&y>=100&&y<130?[.85,.85,.83]:[.3,.6,.85]);
    const region=figureRegion(Tp,Ta,res,{horizon:205}),box=componentBox(region,res);
    assert(Math.abs(box.left-(65+offset))<=2);assert.equal(box.height,150);
    assert.equal(box.width,34);
    assert.equal(figureRegion(Tp,new Float32Array(res*res).fill(.5),res,{horizon:205}),null);
  }
});
test('clipped sun arc recovers the circle, while ray components remain separate',()=>{
  const center={x:-8,y:18,radius:52};
  const {Tp,Ta,res}=image((x,y)=>Math.hypot(x-center.x,y-center.y)<center.radius
    ||x>68&&x<108&&y>12&&y<18||x>60&&x<100&&y>45&&y<51?[.85,.78,.12]:[.3,.6,.85]);
  const regions=sunRegions(Tp,Ta,res);assert.equal(regions.rays.length,2);
  const circle=circleOnArc(regions.sun,res);
  assert(Math.abs(circle.x-center.x)<3);assert(Math.abs(circle.y-center.y)<3);assert(Math.abs(circle.radius-center.radius)<3);
  assert(regions.rays.every(r=>r.rx>r.ry*2));
  assert.equal(sunRegions(Tp,new Float32Array(res*res).fill(.2),res),null);
});
test('diagonal neighbors do not merge separate source objects',()=>{
  const {Tp,Ta,res}=image((x,y)=>(x>=40&&x<60&&y>=40&&y<60)||(x>=60&&x<80&&y>=60&&y<80)?[1,1,1]:[0,0,0]);
  assert.equal(connectedRegions(Tp,Ta,res,([r])=>r>.5).length,2);
});

test('small seed components stay separate instead of turning into a connected smear',()=>{
  const res=16,mask=new Uint8Array(res*res);
  for(const [x,y]of [[2,3],[7,3],[12,3],[4,10],[10,10]])for(let dy=0;dy<2;dy++)mask[(y+dy)*res+x]=1;
  assert.equal(splitCoverage(mask,res).length,5);
});
test('a long seam can be seeded independently of intersecting curves',()=>{
  const {Tp,Ta,res}=image((x,y)=>Math.abs(y-240)<2&&x>220&&x<285||Math.abs(x-250)<2&&y>210&&y<270?[.02,.02,.02]:[.5,.3,.1]);
  const all=connectedRegions(Tp,Ta,res,([r])=>r<.1),region=componentRegion(all.flatMap(r=>r.points),Tp,res);
  const stroke=longestStroke(region,res);assert(stroke);
  const box=componentBox(componentRegion(stroke,Tp,res),res);
  assert(box.width>55&&box.height<8,'Extract the horizontal stroke from the cross');
});
