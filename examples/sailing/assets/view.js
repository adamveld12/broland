
function makeView(c,save,views,visible){
let bin=Uint8Array.from(atob(window.boatBytes),s=>s.charCodeAt(0)),len=new DataView(bin.buffer).getUint32(12,true),D=JSON.parse(new TextDecoder().decode(bin.slice(20,20+len)))
save.href=URL.createObjectURL(new Blob([bin],{type:'model/gltf-binary'}))
let gl=c.getContext('webgl',{antialias:true});if(!gl){throw Error('WebGL unavailable. Instruments are still active. Enable WebGL to view the boat.')}
let prog=gl.createProgram()
function shader(t,src){let s=gl.createShader(t);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));gl.attachShader(prog,s)}
shader(gl.VERTEX_SHADER,`attribute vec3 p,n;uniform mat4 model;uniform vec3 x,y,z,o;uniform vec2 k,pan;varying vec3 N;void main(){vec3 v=(model*vec4(p,1.)).xyz-o;gl_Position=vec4(vec2(dot(x,v),dot(y,v))*k+pan,-dot(z,v)/50.,1.);N=normalize(mat3(model)*n);}`)
shader(gl.FRAGMENT_SHADER,`precision highp float;varying vec3 N;uniform vec3 col,z;uniform float metal;void main(){vec3 n=normalize(N);if(dot(n,z)<0.)n=-n;vec3 L=normalize(vec3(.35,.88,.5)+z*.48);float d=max(dot(n,L),0.);float f=pow(1.-abs(dot(z,n)),4.);vec3 r=reflect(-z,n);float h=pow(max(dot(n,normalize(z+L)),0.),40.);vec3 rgb=col*(.37+.22*n.y+.51*d)+vec3(.13,.18,.21)*f+metal*(.28*h+.11*sin(r.y*7.)+.07*r.y);gl_FragColor=vec4(pow(max(rgb,vec3(0.)),vec3(.4545)),1.);}`)
gl.linkProgram(prog);if(!gl.getProgramParameter(prog,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(prog));gl.useProgram(prog);gl.enable(gl.DEPTH_TEST)
let buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,bin.slice(len+28),gl.STATIC_DRAW)
gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,bin.slice(len+28),gl.STATIC_DRAW)
let U=s=>gl.getUniformLocation(prog,s),a,e,w,o,dx,dy,pose=null
function draw(){
let W=Math.round(c.clientWidth*Math.min(2,devicePixelRatio)),H=Math.round(c.clientHeight*Math.min(2,devicePixelRatio))
if(!W||!H)return
if(W!==c.width||H!==c.height){c.width=W;c.height=H}
gl.viewport(0,0,W,H);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
let C=Math.cos(a),S=Math.sin(a),T=Math.sin(e),B=Math.cos(e),scale=2/Math.max(w,W/H*w*(['Turbine','Propeller'].includes(camera) ? .76 : .58))
// Camera follows yaw. Transform view axes back into the rolling model.
let basis=camera==='Interior'?Boreal.axes(0,0,0):Boreal.axes(0,pose?.pitch||0,pose?.roll||0)
function axis(id,x,y,z){gl.uniform3fv(U(id),basis.map(v=>x*v[1]+y*v[2]+z*v[0]))}
axis('x',C,0,-S);axis('y',-S*T,B,-C*T);axis('z',S*B,T,C*B);gl.uniform3fv(U('o'),o);gl.uniform2f(U('k'),scale,scale*W/H);gl.uniform2f(U('pan'),dx,dy+Math.max(-.11,Math.min(.11,(['Interior','Propeller'].includes(camera)?0:pose?.height||0)*scale*W/H)))
const motion=pose?.motion??BorealMotion.initial()
for(let node of D.nodes){
 if(!BorealMotion.shown(node.name,{main:visible.Mainsail,genoa:visible.Genoa},camera==='Interior'))continue
 gl.uniformMatrix4fv(U('model'),false,BorealMotion.matrix(node.name,node.translation||[0,0,0],motion))
 for(let q of D.meshes[node.mesh].primitives){
let mat=D.materials[q.material],r=mat.pbrMetallicRoughness
gl.uniform3fv(U('col'),r.baseColorFactor.slice(0,3));gl.uniform1f(U('metal'),r.metallicFactor*1.8)
for(let [attr,id] of [['p',q.attributes.POSITION],['n',q.attributes.NORMAL]]){let i=gl.getAttribLocation(prog,attr);gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,3,gl.FLOAT,false,0,D.bufferViews[id].byteOffset)}
if(q.indices!=null){let idx=D.accessors[q.indices];gl.drawElements(gl.TRIANGLES,idx.count,gl.UNSIGNED_SHORT,D.bufferViews[idx.bufferView].byteOffset)}else gl.drawArrays(gl.TRIANGLES,0,D.accessors[q.attributes.POSITION].count)
}}}
let presets={'Propeller':[-.85,-.33,1.72,-4.61,-.665],'Turbine':[1.21,.18,3.9,-6.86,4.7,-1.59],'Rudder':[-.63,-.45,4.7,-5.27,-.62],'Interior':[-.14,1.39,16,0,.53],'Overview':[-.64,.35,16,0,.65],'Profile':[0,0,17,0,.3],'Deck':[0,Math.PI/2,17,0,0],'Cockpit':[-1.04,.52,7,-5.18,1.56],'Full rig':[-.19,.09,46,0,8.15]}
let camera;function view(v){camera=v;let X,Y,Z;[a,e,w,X,Y,Z]=presets[v];if(v=='Full rig')w=Math.max(17,c.clientWidth/c.clientHeight*25);o=[X,Y,Z||0];dx=dy=0;for(let b of views.children)b.classList.toggle('on',b.textContent==v);draw()}
for(let key in presets){let b=document.createElement('button');b.textContent=key;b.onclick=()=>view(key);views.append(b)}
function zoom(f){w=Math.min(180,Math.max(1.2,w/f));draw()}
c.onwheel=t=>{t.preventDefault();zoom(Math.exp(-t.deltaY*.0015))}
let pointers=new Map(),dist=()=>Math.hypot(...[0,1].map(i=>[...pointers.values()][0][i]-[...pointers.values()][1][i]))
c.onpointerdown=t=>{c.setPointerCapture(t.pointerId);pointers.set(t.pointerId,[t.clientX,t.clientY])}
c.onpointerup=c.onpointercancel=t=>pointers.delete(t.pointerId)
c.onpointermove=t=>{let p=pointers.get(t.pointerId);if(!p)return;let d=pointers.size==2?dist():0,u=t.clientX-p[0],v=t.clientY-p[1];pointers.set(t.pointerId,[t.clientX,t.clientY]);if(d){zoom(dist()/d);return}if(t.shiftKey||t.buttons==2){dx+=2*u/c.clientWidth;dy-=2*v/c.clientHeight}else{a-=u*.008;e=Math.max(-1.57,Math.min(1.571,e+v*.008))}draw()}
c.oncontextmenu=t=>t.preventDefault();window.addEventListener('resize',()=>view(camera));view('Full rig');return {zoom,render(p){pose=p;draw()}}
}
