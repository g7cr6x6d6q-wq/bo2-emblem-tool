from fit import *
A=proj['layers']
B=json.loads((root/'verification/budget/refined-example.json').read_text())['layers']
black=(14,13,14)
yellow=(225,207,60)
def rect(x,y,w,h,a,rgb):
 return stamp('Square Full',[x,y,w/222,h/223,a],rgb)
def oval(x,y,w,h,a,rgb,**extra):
 return stamp('Full Circle',[x,y,w/235,h/235,a],rgb,**extra)
def make(i=0):
 sc,name,p=json.loads((D/'poses.json').read_text())[i]
 x,y,sx,sy,angle=p
 outer=stamp(name,p,black)
 inner=stamp(name,[x+1.35,y+2,sx*.96,sy*.994,angle],(214,213,207))
 eyes=[oval(167.8,100.4,10.2,19.5,14,(22,21,22),protected=True),oval(181.65,100.3,11.2,19.6,-11,(22,21,22),protected=True)]
 # Follow the panel in the supplied image and retain the archived foreground layers.
 panel=[rect(234.85,97.55,89.8,63.3,14.5,(6,6,6)),rect(234.85,97.55,84.4,57.7,14.5,(239,239,237))]
 glyph=[B[k] for k in [19,20,21,22,18,26,24,14,16]]
 foreground=[rect(22,211.7,4.7,44,20,(5,6,5)),rect(82.5,183.25,97.2,53.6,19,(193,20,14)),A[11],oval(256.6,252.1,73.5,73,0,(181,91,38)),A[6],A[7],B[25],rect(27.65,252.1,31.4,14.9,0,(199,184,205)),rect(27.65,274,31.4,29.4,0,(113,28,134))]
 rays=[rect(x,y,w,7.5,a,yellow) for x,y,w,a in [(89.1,13.8,43,-4),(84.6,44.8,42.7,11),(55.5,78.5,36.4,47),(18.5,95.8,36.3,62)]]
 return [A[0],outer,inner,*eyes,A[1],A[2],oval(-5,16,112,112,0,yellow),*rays,*foreground,*panel,*glyph]
def optimize(stack,passes=2):
 # Each trial sees both the exact backdrop and all the materials in front of it.
 for passNo in range(passes):
  for i,l in enumerate(stack):
   if i==0 or l.get('protected'):continue
   rgb=np.array(colorsys.hsv_to_rgb(l['hue'],l['saturation'],l['brightness']),np.float32)*255
   name=l['shapeName']
   p=np.array(pose(l))
   x,y,w,h=cv.boundingRect(warp(name,p))
   x0=max(x-14,0);y0=max(y-14,0);x1=min(x+w+14,300);y1=min(y+h+14,300)
   box=(x0,y0,x1-x0,y1-y0)
   area=np.s_[y0:y1,x0:x1]
   base=render(stack[:i])[area];top=render(stack[i+1:])[area]
   S=np.ones(base.shape[:2],dtype='float32')
   for t in stack[i+1:]:
    S*=1-warp(t['shapeName'],pose(t),box)*(np.float32(t['opacity'])/255)
   diff=top+base*S[:,:,None]-src[area]
   slope=(rgb-base)*S[:,:,None]*l['opacity']/255
   lin=2*(diff*slope).sum(axis=2);quad=(slope*slope).sum(axis=2)
   def loss(z):
    m=warp(name,z,box)
    return np.sum((quad*m+lin)*m,dtype=np.float64)/65025
   best=loss(p)
   for steps in [[1.8,1.7,.014,.014,2],[.65,.65,.005,.005,1],[.25,.25,.002,.002,1]]:
    if i in [1,2]: steps=[j*1.6 for j in steps]
    trial=descent(loss,p,steps,95)
    for q in [trial.x,p]:
     z=q.copy();z[4]=round(z[4])
     if max(abs(z[2]),abs(z[3]))>4.5 or min(abs(z[2]),abs(z[3]))<.01:continue
     score=loss(z)
     if score<best:best=score;p=z.copy()
    for j in range(5):
     for delta in [1,-1]:
      z=p.copy();z[j]+=steps[j]*delta;z[4]=round(z[4])
      score=loss(z)
      if score<best:best=score;p=z
   stack[i]=stamp(name,p,rgb,l['opacity'])
 return stack
if __name__=='__main__':
 for i in [0,1,4,5,8]:
  stack=make(i)
  if i==0:dump(stack,'seed')
  if i==0: optimize(stack,2)
  else:
   stack[5:]=json.loads((D/'candidate0.json').read_text())['layers'][5:]
   optimize(stack,1)
  dump(stack,'candidate'+str(i))
