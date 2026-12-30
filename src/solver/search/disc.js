// Find a large partly obscured circular field (badges, discs, round logos).
// Use radial edge normals, so a foreground interrupting the arc can have any
// color. Fit the visible rim before painting the shapes that occlude it.
export function findDisc(rgb, size) {
  const edges = []
  const edge = (a, b) => {
    let d = 0
    for (let c = 0; c < 3; c++) d += (rgb[3*a+c] - rgb[3*b+c]) ** 2
    return d
  }
  for (let y = 2; y < size-2; y++) for (let x = 2; x < size-2; x++) {
    const i = y*size+x
    if (Math.max(edge(i-1,i+1),edge(i-size,i+size)) < .035) continue
    // Use the channel with the largest gradient, including chromatic edges.
    let nx = 0, ny = 0, length = 0
    for (let c = 0; c < 3; c++) {
      const k = i*3+c, s = size*3
      const dx = 2*(rgb[k+3]-rgb[k-3])+rgb[k+3+s]-rgb[k-3+s]+rgb[k+3-s]-rgb[k-3-s]
      const dy = 2*(rgb[k+s]-rgb[k-s])+rgb[k+s+3]-rgb[k-s+3]+rgb[k+s-3]-rgb[k-s-3]
      const len = Math.hypot(dx,dy)
      if (len > length) { length = len; nx = dx/len; ny = dy/len }
    }
    if (length > .4) edges.push({x:x+.5, y:y+.5, nx, ny})
  }
  if (edges.length < size * .6 || edges.length > size * size * .28) return null
  const bins = 48, sectors = new Uint8Array(bins)
  let best = null, seed = 37
  const pick = () => edges[(seed = Math.imul(1664525,seed)+1013904223 >>> 0) % edges.length]
  const score = (x,y,r) => {
    if (r < size*.19 || r > size*.6 || x < 0 || y < 0 || x >= size || y >= size) return
    sectors.fill(0)
    let fit = 0, count = 0
    for (const p of edges) {
      const dx = p.x-x, dy = p.y-y
      if (Math.abs(dx*dx + dy*dy - r*r) > 3*r || Math.abs(dx*p.ny - dy*p.nx) > .35*r) continue
      const k = Math.floor((Math.atan2(dy,dx)/Math.PI+1)*bins/2) % bins
      if (!sectors[k]++) count++
      fit += 1-Math.abs(Math.sqrt(dx*dx+dy*dy)-r)/1.6
    }
    const value = count + fit/r
    if (count >= 19 && (!best || value > best.value)) best = {x,y,r,value}
  }
  for (let i=0; i<900; i++) {
    const a=pick(), b=pick(), c=pick()
    const u=b.x-a.x, v=b.y-a.y, s=c.x-a.x, t=c.y-a.y
    const det=2*(u*t-v*s)
    if (Math.abs(det)<.08*size*size) continue
    const dx=(t*(u*u+v*v)-v*(s*s+t*t))/det, dy=(u*(s*s+t*t)-s*(u*u+v*v))/det
    score(a.x+dx,a.y+dy,Math.hypot(dx,dy))
  }
  if (!best) return null
  for (const delta of [1,.5,.25]) for (const field of ['x','y','r']) {
    for (const sign of [-1,1]) {
      const p = {...best}
      p[field] += delta*sign
      score(p.x,p.y,p.r)
    }
  }
  const {x,y,r} = best
  const pairs = []
  const at = (d,a) => {
    const i = Math.floor(x+d*Math.cos(a)), j = Math.floor(y+d*Math.sin(a))
    return i<0 || j<0 || i>=size || j>=size ? -1 : j*size+i
  }
  for (let i=0; i<96; i++) {
    const a = i*Math.PI/48
    const inner = at(r-2,a), outer = at(r+2,a)
    if (inner>=0 && outer>=0 && edge(inner,outer)>.05) pairs.push([inner,outer])
  }
  if (pairs.length < 36) return null
  const color = side => [0,1,2].map(c=>pairs.map(p=>rgb[p[side]*3+c]).sort((a,b)=>a-b)[pairs.length>>1])
  const inside=color(0), outside=color(1)
  const close = (index, col) => col.reduce((sum,v,c)=>sum+(v-rgb[3*index+c])**2,0)<.075
  if (pairs.filter(([a,b])=>close(a,inside) && close(b,outside)).length<35) return null
  let consistent = 0, inCount = 0, outCount = 0
  for (let i=0; i<size*size; i++) {
    const inner = (i%size+.5-x)**2 + (Math.floor(i/size)+.5-y)**2 < r*r
    if (close(i,inner ? inside : outside)) {
      consistent++
      if (inner) inCount++
      else outCount++
    }
  }
  if (consistent<size*size*.46 || inCount<.3*Math.PI*r*r || outCount<.08*size*size) return null
  return {x:300*x/size,y:300*y/size,r:300*r/size,inside,outside}
}
