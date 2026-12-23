const $=q=>document.querySelector(q)
const video=$('video'), canvas=$('canvas'), reduced=matchMedia('(prefers-reduced-motion:reduce)').matches
let layout,draw,seat='',yaw=0,pitch=-.12,eye=[0,8,.56],revision=0,available=null
const cabins={
 Economy:{letters:'ABC DEF',rows:30,width:1,centres:[],tone:[.12,.24,.34]},
 Business:{letters:'AC DF',rows:20,width:1.34,centres:[1.25,.56,-.56,-1.25],tone:[.34,.17,.115]},
 First:{letters:'A F',rows:13,width:1.62,centres:[.98,-.98],tone:[.46,.33,.21]}
}
let original,active='Economy',refreshRows,loading
const panel=$('aside'), classLabel=panel.querySelector('small')
const tabs=document.createElement('nav')
tabs.setAttribute('aria-label','Concept cabin class')
classLabel.before(tabs)
for(const name of Object.keys(cabins)){
 const tab=document.createElement('button')
 tab.textContent=name
 tab.onclick=()=>{if(active!==name){configure(name);enter()}}
 tabs.append(tab)
}
const enterButton=document.createElement('button')
enterButton.className='action';enterButton.textContent='Explore seats  →'
$('footer').prepend(enterButton)
enterButton.onclick=()=>enter()
function configure(name){
 active=name;seat=''
 const {letters,rows,centres}=cabins[name]
 layout={}
 classLabel.textContent=name.toUpperCase()+' CONCEPT  /  '+letters.split(' ').map(l=>l.length).join(' + ')
 for(const tab of tabs.children)tab.setAttribute('aria-pressed',String(tab.textContent===name))
 $('#choice').textContent='Choose a seat'
 $('#hint').textContent='Illustrative layout only. No live availability.'
 $('#map').replaceChildren()
 for(let i=1;i<=rows;i++){
  const row=document.createElement('div')
  row.className='row'
  row.style.setProperty('--count',(letters.length-1)/2)
  let j=0
  for(const letter of letters){
   if(letter===' '){row.append(String(i));continue}
   const id=i+letter,b=document.createElement('button')
   layout[id]=name==='Economy'?original[id]:[centres[j++],-12.1158+19.62333*(i-1)/(rows-1),-.83]
   b.textContent=letter;b.dataset.seat=id;b.setAttribute('aria-label','Seat '+id)
   b.setAttribute('aria-pressed','false');b.disabled=!!available&&!available.totals[id]
   b.onclick=()=>select(id);row.append(b)
  }
  $('#map').append(row)
 }
 $('#map').scrollTop=0
 refreshRows?.()
}
async function enter(){
 document.body.classList.add('inside')
 video.pause()
 $('#mode').textContent='LOADING CABIN'
 const token=++revision
 try{
  original??=await layoutReady
  if(!layout)configure(active)
  loading??=viewer()
  await loading
  if(token===revision)show(seat)
 }catch(e){
  loading=null
  if(token===revision)$('#mode').textContent='3D unavailable · Retry with Aisle'
  console.error(e)
 }
}
async function viewer(){
 const gl=canvas.getContext('webgl2',{antialias:true})
 if(!gl)throw Error('WebGL 2 required')
 const program=gl.createProgram()
 function shader(type,src){
  const sh=gl.createShader(type);gl.shaderSource(sh,'#version 300 es\n'+src);gl.compileShader(sh)
  if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(sh))
  gl.attachShader(program,sh)
 }
 shader(gl.VERTEX_SHADER,`
 layout(location=0) in vec3 pos;
 layout(location=1) in vec4 norm;
 layout(location=2) in vec4 color;
 layout(location=3) in vec2 uv;
 layout(location=4) in vec3 offset;
 uniform vec3 eye; uniform vec3 angle;
 uniform float widthScale; out vec3 world,normal; out float isSeat; out vec3 tint;out vec2 coord;out float flag;
 void main(){
 world=pos+offset;
 if(offset.z<-.5){
  world.x=offset.x+pos.x*widthScale;
  world.y+=.022*max(widthScale-1.,0.)*smoothstep(.65,1.15,pos.z);
 }
 vec3 v=world-eye;
 float y=angle.x,p=angle.y;
 vec3 f=vec3(sin(y)*cos(p),-cos(y)*cos(p),sin(p)),r=vec3(-cos(y),-sin(y),0);
 float depth=dot(f,v);
 gl_Position=vec4(dot(r,v)*angle.z,dot(cross(r,f),v)*1.43,depth*1.001-.04,depth);
 vec3 n=norm.xyz/127.;
 normal=n;isSeat=step(.5,-offset.z);tint=color.rgb;
 flag=norm.w;coord=uv;
 }`)
 shader(gl.FRAGMENT_SHADER,`
 precision highp float;
 in vec3 tint;in vec2 coord;in float flag;uniform sampler2D art;out vec4 pixel;
 in vec3 world,normal;
 in float isSeat;
 uniform vec3 eye,leather;
 float noise(vec2 p){return fract(52.982*fract(dot(p,vec2(.06711,.00584))));}
 void main(){
 if(flag>.5){pixel=flag>.5?(flag>1.5?vec4(1.,.95,.8,1.):texture(art,coord)):vec4(tint,1.);return;}
 vec3 n=normalize(normal),v=normalize(eye-world);
 if(dot(n,v)<0.)n=-n;
 vec3 base=tint;
 bool cloth=isSeat>.5&&tint.g>.48&&tint.r<.2;
 if(cloth)base=leather;
 if(isSeat>.5&&tint.b<.42&&!cloth)base*=vec3(.74,.69,.72);
 vec3 side=normalize(vec3(world.x<0.?-1.:1.,.26,.38));
 float windowLight=pow(abs(world.x)/1.9,2.)*(.72+.28*cos(world.y*8.95));
 float sky=max(dot(side,n),0.)*windowLight;
 float top=.5+.5*n.z;
 float bounce=smoothstep(-.85,.45,world.z);
 float sheen=pow(1.-max(dot(v,n),0.),4.);
 float spec=pow(max(dot(n,normalize(side+v)),0.),cloth?14.:38.);
 vec3 light=vec3(.48,.46,.45)+top*vec3(.36,.34,.32)+vec3(.18,.17,.16)*bounce
  +vec3(.42,.51,.61)*sky;
 float grain=noise(gl_FragCoord.xy)-.5;
 vec3 rgb=base*light+spec*windowLight*.15+sheen*.055;
 rgb+=grain*(cloth?.066:.012);
 pixel=vec4(rgb,1.);
 }`)
 gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
 gl.useProgram(program);gl.enable(gl.DEPTH_TEST);gl.clearColor(.67,.85,.96,1)
 function buffer(data){gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW)}
 async function mesh(name){
  const res=await fetch('/cabin/'+name+'.gz')
  if(!res.ok)throw Error(name)
  const bytes=res.headers.get('content-encoding')==='gzip'?await res.arrayBuffer():await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  const vao=gl.createVertexArray();gl.bindVertexArray(vao);buffer(bytes)
  function attr(i,n,type,off,step=28){gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,n,type,i===2,step,off)}
  attr(0,3,gl.FLOAT,0);attr(1,4,gl.BYTE,12);attr(2,4,gl.UNSIGNED_BYTE,16);attr(3,2,gl.FLOAT,20)
  const instances=gl.createBuffer()
  const update=()=>{
  gl.bindBuffer(gl.ARRAY_BUFFER,instances)
  const offsets=name==='seat'?Object.values(layout):[[0,0,0]]
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(offsets.flat()),gl.DYNAMIC_DRAW)}
  update();if(name==='seat')refreshRows=update;attr(4,3,gl.FLOAT,0,12);gl.vertexAttribDivisor(4,1)
  return ()=>{gl.bindVertexArray(vao);gl.drawArraysInstanced(gl.TRIANGLES,0,bytes.byteLength/28,name==='seat'?Object.keys(layout).length:1)}
 }
 const image=new Image();image.src='/cabin/inflight.png'
 const [shell,rows]=await Promise.all([mesh('shell'),mesh('seat'),image.decode()])
 gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true)
 gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);gl.generateMipmap(gl.TEXTURE_2D)
 const origin=gl.getUniformLocation(program,'eye'),angles=gl.getUniformLocation(program,'angle')
 const scale=gl.getUniformLocation(program,'widthScale'),tone=gl.getUniformLocation(program,'leather')
 draw=()=>{
 gl.uniform1f(scale,cabins[active].width);gl.uniform3fv(tone,cabins[active].tone)
 if(canvas.hidden)return
 const w=canvas.clientWidth,h=canvas.clientHeight,d=Math.min(devicePixelRatio,1.5,1600/w)
 if(canvas.width!==Math.round(w*d)||canvas.height!==Math.round(h*d)){canvas.width=Math.round(w*d);canvas.height=Math.round(h*d)}
 gl.viewport(0,0,canvas.width,canvas.height);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
 gl.uniform3fv(origin,eye);gl.uniform3f(angles,yaw,pitch,1.43*h/w);shell();rows()
 }
 new ResizeObserver(draw).observe(canvas)
}
function fly(){
 document.body.classList.remove("inside");revision++;canvas.hidden=true;video.hidden=false;video.currentTime=0;video.play().catch(()=>{})
 $('#mode').textContent='IN FLIGHT'
}
function show(id){
 if(!draw){enter();return}
 const token=++revision;video.pause();video.hidden=true;canvas.hidden=false
 const [x,y,z]=id?layout[id]:[0,8,0]
 yaw=-x*.10;pitch=id?-.13:-.04
 $('#mode').textContent=id?'SEAT '+id+'   /   DRAG TO LOOK AROUND':'AISLE   /   DRAG TO LOOK AROUND'
 if(!reduced)canvas.animate([{opacity:0},{opacity:1}],{duration:id?220:550})
 const start=performance.now()
 function step(now){
 if(token!==revision)return
 const a=reduced?1:Math.min(1,Math.max(0,(now-start)/(id?450:3500)))
 eye=[x,y-(id ? .025 : 0)+(id ? .045 : 2.6)*(1-a)**3,id?z+1.19:.61+.11*(1-a)]
 draw();if(a<1)requestAnimationFrame(step)
 }
 step(start)
}
function select(id){
 seat=id
 for(const b of document.querySelectorAll('[data-seat]'))b.setAttribute('aria-pressed',String(b.dataset.seat===id))
 const type='AF'.includes(id.at(-1))?'Window':'CD'.includes(id.at(-1))?'Aisle':'Middle'
 $('#choice').textContent=id+' · '+(active==='First'?'Window + aisle':type)
 $('#hint').textContent=available?'Test selection only. Open Review test flight to continue.':'Preview only. This seat is not reserved.'
 show(id)
}
let pointer
canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);pointer=[e.clientX,e.clientY]}
canvas.onpointermove=e=>{
 if(!pointer)return
 yaw+=(e.clientX-pointer[0])*.005;pitch=Math.max(-1.35,Math.min(1.35,pitch+(e.clientY-pointer[1])*.005))
 pointer=[e.clientX,e.clientY];draw()
}
canvas.onlostpointercapture=()=>pointer=null
$('#fly').onclick=fly
$('#aisle').onclick=()=>show('')
$('#reset').onclick=()=>show(seat)
$('#look').onclick=()=>{if(draw){show(seat);yaw=eye[0]<0?-1.57:1.57;pitch=0;draw()}}
video.loop=true
const layoutReady=fetch('/cabin/layout.json').then(r=>r.json())
layoutReady.catch(()=>{})
if(!reduced)fly()
else $('#mode').textContent='CABIN EXPLORER'
video.onerror=()=>{$('#mode').textContent='CABIN EXPLORER'}

const modal=$('dialog'), result=$('#result'), form=$('form')
let offer, busy=false
function button(text,fn){
 const b=document.createElement('button');b.textContent=text;b.onclick=fn;result.append(b)
}
async function request(path,body,done){
 if(busy)return
 busy=true;form.querySelector('button').disabled=true
 result.textContent='Contacting Duffel test system…'
 try{
  const base=import.meta.env.VITE_WORLDOS_API||(import.meta.env.DEV?'http://127.0.0.1:8000':'https://worldos-api.onrender.com')
  const response=await fetch(base.replace(/\/$/,'')+'/cabin/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(95000)})
  const data=await response.json()
  if(!response.ok){result.textContent=typeof data.detail==='string'?data.detail:'Test request rejected. Check your details.';return}
  busy=false;result.replaceChildren();done(data)
 }catch{result.textContent=path==='test-order'?'Order status unknown. Check the Duffel dashboard before retrying.':'Booking backend unavailable. Seat previews still work.'}
 finally{busy=false;form.querySelector('button').disabled=false}
}
function clearOffer(){
 available=null;offer=null
 for(const b of tabs.children)b.disabled=false
 document.querySelectorAll('[data-seat]').forEach(b=>b.disabled=false)
 $('#hint').textContent='Explore a concept cabin. No live availability.'
 $('#test').textContent='Test booking ↗'
}
function review(){
 if(!available||busy)return
 result.replaceChildren()
 const price=available.totals[seat]
 result.textContent=offer.airline+' · '+offer.departure+' · '+(offer.aircraft||'Aircraft unspecified')
 if(price){
  const chosen=seat
  button('Place test order · '+chosen+' · '+available.currency+' '+price,()=>{
   request('test-order',{offer:offer.id,seat:chosen,amount:price,currency:available.currency},data=>{
    result.textContent='Sandbox order '+data.test_order+' · No real reservation or payment.'
    clearOffer()
   })
  })
 }
 button('Choose a test seat',()=>modal.close())
 button('Clear test flight',()=>{clearOffer();result.replaceChildren()})
}
$('#test').onclick=()=>{if(!layout)enter();review();modal.showModal()}
$('#close').onclick=()=>modal.close()
form.onsubmit=e=>{
 e.preventDefault();if(busy)return
 clearOffer()
 const query=Object.fromEntries(new FormData(form))
 query.origin=query.origin.toUpperCase();query.destination=query.destination.toUpperCase()
 request('search',query,flights=>{
  if(!flights.length)result.textContent='No nonstop test offers found.'
  for(const f of flights)button([f.airline,f.departure,f.aircraft,f.currency,f.price].filter(Boolean).join(' · '),()=>{
   request('seats',{offer:f.id},data=>{
    if(!Object.keys(data.totals).length){result.textContent='No compatible test seats. Try another flight.';return}
    available=data;offer=f
    if(active!=='Economy'||!layout){if(!original){clearOffer();result.textContent='Open Explore seats first.';return}configure('Economy')}
    for(const b of tabs.children)b.disabled=b.textContent!=='Economy'
    if(!document.body.classList.contains('inside'))enter()
    document.querySelectorAll('[data-seat]').forEach(b=>b.disabled=!data.totals[b.dataset.seat])
    $('#test').textContent='Review test flight'
    $('#hint').textContent='Test flight · Select a highlighted seat, then review. Only matching seat numbers are shown.'
    if(!data.totals[seat]){seat='';$('#choice').textContent='Choose a test seat';document.querySelectorAll('[data-seat]').forEach(b=>b.setAttribute('aria-pressed','false'))}
    review()
   })
  })
 })
}
