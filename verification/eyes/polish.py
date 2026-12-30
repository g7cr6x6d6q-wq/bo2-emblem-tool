from build import *
def read(n):
 return json.loads((D/(n+'.json')).read_text())['layers']
def prep(k):
 a=read('candidate0')
 a[1:3]=read('mask'+str(k))[1:3] if k<4 else a[1:3]
 a[5].update(x=205.48,y=194.68,rotation=0,scaleX=-.638,scaleY=.59)
 # The two small dark components remain completely independent of the lettering.
 a[3].update(scaleX=.0443,scaleY=.0836,rotation=15)
 a[4].update(scaleX=.048,scaleY=.0833,rotation=345)
 a[28]=rect(215.3,106.7,4.9,23,14,(8,8,8))
 a[29]=stamp(a[30]['shapeName'],[227.6,109.96,.117,.09,16],(8,8,8))
 return a
def contour(stack):
 base=render(stack[:1])
 top=render(stack[3:])
 box=104,12,167,195
 area=np.s_[12:207,104:271]
 vis=np.ones((195,167),dtype='float32')
 for t in stack[3:]:
  vis*=1-warp(t['shapeName'],pose(t),box)*np.float32(t['opacity']/255)
 b=base[area]
 tg=src[area]
 dark=np.max(tg,axis=2)<90
 target=top[area]-tg
 width=vis.shape[1]
 fg=vis[:,:,None]
 weights=(1+np.float32(dark)*1.3)*np.where(np.arange(195)[:,None]<70,1.6,1).astype('float32')
 # Precompute coefficients for the L2 norm on the full composite.
 back=target+b*fg
 painted=[fg*(np.array(v,dtype='float32')-b) for v in [(32,31,35),(215,214,209)]]
 def dot(a,c):return (a*c).sum(axis=2)*weights/65025
 u,v=painted
 A,B,C,E,F=dot(u,u),dot(v,v),2*dot(back,u),2*dot(back,v),2*dot(u,v)
 low=dot(back,back).sum()
 def f(q):
  outer=warp(stack[1]['shapeName'],q[:5],box).astype('float32')/255
  inner=warp(stack[2]['shapeName'],q[5:],box).astype('float32')/255
  outer*=1-inner
  return (outer*(outer*A+C+inner*F)+inner*(inner*B+E)).sum(dtype=np.float64)+low
 def snap(z):
  z=z.copy()
  z[4]=round(z[4]);z[9]=round(z[9])
  return z
 q=np.array(pose(stack[1])+pose(stack[2]))
 for d in [2,1.1,.6]:
  q=descent(f,q,np.array([1,1,.008,.012,.75]*2)*d,220).x
 q=snap(q)
 for d in [1.2,.6,.35]:
  q=snap(descent(lambda v:f(snap(v)),q,np.array([1,1,.006,.006,1]*2)*d,205).x)
 for j,rgb in enumerate([(32,31,35),(215,214,209)]):
  stack[j+1]=stamp(stack[j+1]['shapeName'],q[j*5:j*5+5],rgb)
 print(stack[1]['shapeName'],stack[2]['shapeName'],f(q),flush=True)
 return stack
if __name__=='__main__':
 for i,(first,second) in enumerate([(0,0),(0,3),(3,0),(0,2),(4,4),(0,1),(1,0),(3,3)]):
  a=prep(first)
  a[2]=prep(second)[2]
  dump(contour(a),'polish'+str(i))
