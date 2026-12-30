"""Fit BO2 catalog masks to the supplied source, with the foreground hidden."""
import cv2 as cv, numpy as np, colorsys, json, math
from pathlib import Path
from scipy.optimize import minimize
D=Path(__file__).resolve().parent
root=D.parents[1]
src=cv.imread(str(D/'source.png'))[:,:,::-1].astype(np.float32)
proj=json.loads((D/'original.json').read_text())
lib={v['name']:v for v in json.loads((root/'public/shapes.json').read_text())['shapes']}
masks={}
def alpha(name):
 if name not in masks:
  masks[name]=cv.imread(str(root/'public/shapes'/lib[name]['file']),-1)[:,:,3]
 return masks[name]
def warp(name,p,box=(0,0,300,300),res=1):
 x,y,sx,sy,deg=p
 c,s=math.cos(math.radians(deg)),math.sin(math.radians(deg))
 M=np.array([[sx*c,-sy*s,x-box[0]],[sx*s,sy*c,y-box[1]]])*res
 M[:,2]-=M[:,:2].sum(axis=1)*127.5+.5
 return cv.warpAffine(alpha(name),M,(round(box[2]*res),round(box[3]*res)),flags=cv.INTER_LINEAR)
def pose(l):
 return [l[k] for k in ['x','y','scaleX','scaleY','rotation']]
def stamp(name,p,color,opacity=1,**rest):
 x,y,sx,sy,deg=p
 if sy<0: sx,sy,deg=-sx,-sy,deg+180
 h,s,v=colorsys.rgb_to_hsv(*(float(k)/255 for k in color))
 return dict(shapeName=name,category=lib[name]['category'],x=round(x,2),y=round(y,2),scaleX=round(sx,4),scaleY=round(sy,4),scaleMode='free',rotation=round(deg)%360,opacity=opacity,hue=h,saturation=s,brightness=v,outline=False,**rest)
def render(stack):
 a=np.zeros_like(src)
 for l in stack:
  rgb=np.array(colorsys.hsv_to_rgb(l['hue'],l['saturation'],l['brightness']))*255
  m=warp(l['shapeName'],pose(l))[:,:,None]*(l['opacity']/255)
  a+=m*(rgb-a)
 return a
def dump(stack,name):
 im=render(stack)
 print(name, len(stack), 100*(1-math.sqrt(((im-src)**2).sum()/(300*300*5*255*255))))
 cv.imwrite(str(D/(name+'.png')),im[:,:,::-1].round().astype('uint8'))
 obj={**proj,'layers':[dict(l,id='layer'+str(i),zIndex=i) for i,l in enumerate(stack)]}
 obj.pop('fidelity',None)
 (D/(name+'.json')).write_text(json.dumps(obj,indent=2,default=float))
def descent(f,x,steps,it=120):
 return minimize(f,x,method='Nelder-Mead',options={'initial_simplex':np.vstack([x,x+np.diag(steps)]),'maxiter':it,'xatol':.001,'fatol':.005})
def figure():
 r,g,b=src.transpose(2,0,1)
 y,x=np.indices(r.shape)
 hidden=((g>1.25*r)&(g>1.25*b))|((r>140)&(g<60))|((x<146)&(y>101)&(y<134))|(y>=206)
 sign=np.zeros_like(r,dtype='uint8')
 cv.fillConvexPoly(sign,np.array([[199,54],[287,77],[271,140],[181,116]]),1)
 hidden|=sign>0
 target=(((b-r)<58)&~hidden&(x>=119)&(x<=249)&(y>=34))
 box=(66,0,234,206)
 vis=(~hidden[:,66:]).astype('float32')[:206]
 t=target[:206,66:].astype('float32')
 w=(1+1.8*(y[:206,66:]<74)).astype('float32')
 def score(name,p):
  m=warp(name,p,box,.5).astype('float32')/255
  return np.sum((m-ts)**2*vs)
 ts=cv.resize(t,None,fx=.5,fy=.5,interpolation=cv.INTER_AREA)
 vs=cv.resize(vis*w,None,fx=.5,fy=.5,interpolation=cv.INTER_AREA)
 result=[]
 for name in lib:
  if lib[name]['category']!='tools': continue
  ax,ay,aw,ah=cv.boundingRect(alpha(name))
  for flip in (1,-1):
   for k in range(4):
    sx,sy=([85,184] if k%2==0 else [184,85])
    p=[181,127,flip*sx/aw,sy/ah,k*90+12]
    a=descent(lambda z:score(name,z),p,[9,13,p[2]*.24,p[3]*.19,14],115)
    result.append([float(a.fun),name,a.x.tolist()])
 result.sort()
 best=[]
 for sc,name,p in result[:45]:
  def fn(z):
   m=warp(name,z,box).astype('float32')/255
   return np.sum((m-t)**2*vis*w)
  a=descent(fn,p,[3,3,.03,.03,3],180)
  best.append((float(a.fun),name,a.x.tolist()))
 best.sort()
 print(best[:10])
 (D/'poses.json').write_text(json.dumps(best))
if __name__=='__main__':
 dump(proj['layers'],'start')
 figure()
