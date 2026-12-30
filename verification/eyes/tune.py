from polish import *
a=read('polish6')
def channels(l):
 return np.array(colorsys.hsv_to_rgb(l['hue'],l['saturation'],l['brightness']),dtype=np.float32)*255
def fine(i,d):
 l=a[i]
 q=np.array(pose(l),float)
 vis=np.ones((300,300),np.float32)
 for t in a[i+1:]:
  vis*=1-warp(t['shapeName'],pose(t))*np.float32(t['opacity']/255)
 x,y,w,h=cv.boundingRect(np.uint8((warp(l['shapeName'],q)*vis)>0))
 x0=max(0,x-10);y0=max(0,y-10)
 box=(x0,y0,min(300,x+w+10)-x0,min(300,y+h+10)-y0)
 region=np.s_[y0:y0+box[3],x0:x0+box[2]]
 base=render(a[:i])[region]
 fg=vis[region][:,:,None]
 diff=render(a[i+1:])[region]+fg*base-src[region]
 delta=fg*(channels(l)-base)
 A=(delta*delta).sum(axis=2)/65025
 B=2*(diff*delta).sum(axis=2)/65025
 def f(z):
  m=warp(l['shapeName'],z,box).astype('float32')/255
  return (m*(A*m+B)).sum(dtype=float)
 def snap(z):
  return np.array([round(z[0],2),round(z[1],2),round(z[2],4),round(z[3],4),round(z[4])])
 best=q.copy()
 for r in [0,-1,1] if d>.6 else [0]:
  p=q.copy();p[4]+=r
  def fit(z):
   return f(np.r_[z,p[4]])
  pt=descent(fit,p[:4],np.array([1,1,.006,.006])*d,90)
  tmp=snap(np.r_[pt.x,p[4]])
  if f(tmp)<f(best):best=tmp
 if f(best)<f(q):l.update(stamp(l['shapeName'],best,channels(l)))
def colors():
 vis=np.ones((300,300),np.float32)
 C=[]
 for l in a[::-1]:
  c=vis*warp(l['shapeName'],pose(l))/255
  vis-=c
  C.append(c.ravel())
 W=np.stack(C[::-1],axis=1)
 rgb=np.linalg.solve(W.T@W,W.T@src.reshape(-1,3)).clip(0,255)
 for i in range(21):
  if i in [3,4]:continue
  l=a[i]
  adjusted=np.clip(rgb[i],channels(l)-10,channels(l)+10)
  l.update(zip(('hue','saturation','brightness'),colorsys.rgb_to_hsv(*np.round(adjusted)/255)))
for j,d in enumerate([1,.5]):
 for i in [5,1,2,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20]:
  fine(i,d)
 colors()
 dump(a,'tune'+str(j))
