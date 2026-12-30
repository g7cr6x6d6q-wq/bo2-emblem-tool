from build import *
stack=json.loads((D/'candidate0.json').read_text())['layers']
stack[5].update(x=205.05,y=191.1,rotation=0,scaleX=-.639,scaleY=.559)
def fit_outline():
 box=(78,0,209,206)
 details=stack[3:]
 vis=np.ones((206,209),dtype='float32')
 for t in details:
  vis*=1-warp(t['shapeName'],pose(t),box)*np.float32(t['opacity']/255)
 y,x=np.indices(vis.shape)
 source=src[:206,78:287];sr,sg,sb=source.transpose(2,0,1)
 # Only the visible edges and the interior of the original silhouette.
 sky=(sb-sr)>62
 dark=(sb<98)&(sr<85)
 target=((sb+sg+sr)/3).copy()
 target[sky]=150
 weight=vis*((1+2.4*dark)*(1+1.6*(y<82))).astype('float32')
 weight[98:138,:66]=0
 def loss(n,q):
  outer=warp(n,q[:5],box).astype('float32')/255
  inner=warp(n,q[5:],box).astype('float32')/255
  union=outer+inner*(1-outer)
  lum=150-union*130+inner*194
  return float(np.sum(weight*((lum-target)**2+6000*(union-~sky)**2))/40000)
 def clamp(z):
  z=z.copy()
  z[4]=round(z[4]);z[9]=round(z[9])
  return z
 winners=[]
 for i,(old,n,p) in enumerate(json.loads((D/'poses.json').read_text())):
  x,y,sx,sy,a=p
  q=np.array([*p,x+1.9,y+1.4,sx*.96,sy*.98,a])
  def f(z):
   return loss(n,z)+sum(max(0,v-295)**2 for v in [z[1],z[6]])*.025
  for step in [2.,1.,.55]:
   a=descent(f,q,np.array([1,1,.012,.012,.85]*2)*step,200)
   q=a.x
  q=clamp(q)
  for step in [1.,.45]:
   def g(z):return f(clamp(z))
   q=clamp(descent(g,q,np.array([1,1,.01,.01,1.01]*2)*step,195).x)
  winners.append((f(q),n,q.tolist()))
  if i in [8,18,29,37,44]:
   winners.sort()
   print(winners[:2],flush=True)
   for k,(_,n,q) in enumerate(winners[:4]):
    stack[1]=stamp(n,q[:5],(25,24,24))
    stack[2]=stamp(n,q[5:],(215,214,209))
    dump(stack,'mask'+str(k))
if __name__=='__main__':fit_outline()
