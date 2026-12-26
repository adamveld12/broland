(()=>{
const $=id=>document.getElementById(id),txt=(id,t)=>$(id).textContent=t
let boat,sim,live=false,view,last=-1,history=[],start=0
const settings={rudder:0,power:0,trim:35,genTrim:28,main:true,genoa:true},visible={Mainsail:true,Genoa:true}
try{view=makeView($('c'),$('save'),$('views'),visible)}catch(e){txt('msg',e.message)}
$('plus').onclick=()=>view?.zoom(1.2);$('minus').onclick=()=>view?.zoom(1/1.2)
function slider(parent,obj,key,label,min,max,unit,step=1){
 const l=document.createElement('label')
 l.innerHTML='<span class="row">'+label+'<output></output></span><input type="range" min="'+min+'" max="'+max+'" step="'+step+'" value="'+obj[key]+'">'
 const input=l.querySelector('input')
 input.oninput=()=>{obj[key]=+input.value;l.querySelector('output').textContent=input.value+unit;if(obj===settings&&boat)boat.controls[key]=obj[key]}
 input.oninput();$(parent).append(l);return input
}
const rudder=slider('helm',settings,'rudder','Rudder · port / starboard',-35,35,'°')
slider('helm',settings,'power','Engine',0,100,'%')
slider('helm',settings,'trim','Mainsheet',5,90,'°')
slider('helm',settings,'genTrim','Genoa sheet',5,90,'°')
$('straight').onclick=()=>{rudder.value=0;rudder.oninput()}
for(const [id,key,name] of [['mainBtn','main','Mainsail'],['genBtn','genoa','Genoa']]){
 const btn=$(id)
 function sync(){visible[name]=settings[key];btn.classList.toggle('on',settings[key]);btn.setAttribute('aria-pressed',settings[key]);btn.textContent=name+(settings[key]?' ✓':'')}
 btn.onclick=()=>{settings[key]=!settings[key];boat.controls[key]=settings[key];sync();view?.render(latest)}
 sync()
}
let latest=null
const deg=180/Math.PI,bearing=v=>String((Math.round(v*deg)+360)%360).padStart(3,'0')+'°'
const dots=Boreal.stations.slice(0,10).map(([x,y])=>{
 const g=document.createElementNS('http://www.w3.org/2000/svg','g')
 g.setAttribute('transform','translate('+(143+x*18)+' '+(55+y*21)+')')
 g.innerHTML='<circle r="13"/><text text-anchor="middle" y="3.5" fill="white" font-size="10"></text>'
 $('spots').append(g);return g
})
function chart(){
 const c=$('trend'),w=c.width=c.clientWidth*2,h=c.height=220,g=c.getContext('2d')
 const max=Math.max(1,Math.ceil(Math.max(...history.flatMap(p=>[Math.abs(p[1]),Math.abs(p[2])]))))
 txt('scale','±'+max+' m')
 for(let j=0;j<5;j++){g.fillStyle='#e2ebeb';g.fillRect(0,j*(h-2)/4,w,2)}
 for(const i of [2,1]){
  g.beginPath();g.lineWidth=4;g.strokeStyle=i===1?'#0b8577':'#df783c'
  for(const p of history)g.lineTo(w*(1-(last-p[0])/30),h/2-p[i]*h/(2*max))
  g.stroke()
 }
}
function update(p){
 latest=p;send("boreal-pose",p)
 if(p.clock<last){history=[];last=-1}
 if(p.clock-last>=.09&&p.heights[0]!=null){
  last=p.clock;history.push([last,p.height,p.heights[0]])
  history=history.filter(q=>q[0]>=last-30);chart()
 }
 const now=performance.now()
 if(now-start<12)return
 start=now
 try{view?.render(p)}catch(e){view=null;txt('msg',e.message)}
 const m=p.motion
 txt('hub',m.trueSpeed.toFixed(1)+' m/s · '+(m.trueSpeed>.1?bearing(m.trueFrom):'—'))
 txt('inflow',m.apparent.toFixed(1)+' m/s')
 txt('engineRpm',Math.round(m.engineRpm)+' rpm');txt('propRpm',Math.round(m.propRpm)+' rpm')
 txt('rpm',Math.round(m.rpm)+' rpm')
 txt('power',Math.round(m.watts)+' W')
 txt('energy',m.wh.toFixed(2)+' Wh')
 txt('yaw',bearing(p.heading+m.yaw))
 txt('linkage',Math.round(m.rudder*deg)+'° / '+Math.round(m.wheel*deg)+'°')
 txt('sheets',Math.round(m.main*deg)+'° / '+Math.round(m.genoa*deg)+'°')
 txt('status',p.status);txt('clock',Math.floor(p.clock)+' s · '+(live?'Broland':'Local sea'))
 txt('heading',bearing(p.heading));txt('speed',(p.speed*1.94384).toFixed(1)+' kn')
 txt('heel',(p.roll*deg).toFixed(1)+'°');txt('pitch',(p.pitch*deg).toFixed(1)+'°')
 txt('wind',p.windSpeed.toFixed(1)+' m/s');txt('from',bearing(p.windFrom))
 txt('apparent',p.status==='Under way'||p.status==='Paused'?p.aws.toFixed(1)+' m/s · '+Math.round(p.awa*deg)+'°':'—')
 txt('depth',p.depth==null?'—':p.depth.toFixed(1)+' m');txt('density',p.rho.toFixed(3)+' kg/m³')
 txt('heave',p.height.toFixed(2)+' m');txt('offset',p.east.toFixed(1)+' / '+p.north.toFixed(1))
 $('bow').setAttribute('transform','rotate('+p.heading*deg+' 60 60)')
 $('arrow').setAttribute('transform','rotate('+p.windFrom*deg+' 60 60)')
 txt('count',p.heights.filter(h=>h!=null).length+' / 10 wet')
 dots.forEach((g,i)=>{let h=p.heights[i];g.firstChild.setAttribute('fill',h==null?'#92a2a7':h<0?'#286289':'#0f796e');g.lastChild.textContent=h==null?'—':h.toFixed(1)})
}
let host
function send(type,detail){
 if(live&&host)try{host.dispatchEvent(new host.CustomEvent(type,{detail}))}catch{}
}
function stop(){boat?.close();send('boreal-stop')}
function findSim(){
 for(const key of ['self','parent','opener'])try{
  const s=window[key]?.broland?.sim
  if(s?.probe&&s?.frame&&s?.onStep){host=window[key];return s}
 }catch{}
}
function run(api){
 stop();last=-1;history=[];chart()
 live=!!api;sim=api||demoSea()
 $('source').classList.toggle('live',live);txt('source',live?'Broland · live':'Synthetic demo')
 txt('connect',live?'Use demo':'Connect Broland')
 $('weather').replaceChildren();$('pause').disabled=live;txt('pause',live?'Host clock':'Pause')
 txt('weatherLabel',live?'Live samples':'Demo inputs')
 if(!live){
  slider('weather',sim.conditions,'wind','Wind speed',0,20,' m/s',.5)
  slider('weather',sim.conditions,'direction','Wind from',0,359,'°')
  slider('weather',sim.conditions,'waves','Wave scale',0,6,' m',.1)
 }
 function fail(e){send('boreal-stop');txt('status','Stopped');txt('source','Disconnected');txt('msg','Sampling stopped. '+e.message)}
 try{boat=Boreal.attach(sim,{controls:settings,onPose:update,onError:fail})}catch(e){fail(e)}
}
$('connect').onclick=()=>{
 const api=live?null:findSim()
 if(!live&&!api){txt('msg','No Broland API found. Open this panel from the same origin as the simulator. Demo remains active.');return}
 txt('msg','');run(api)
}
$('pause').onclick=()=>{if(!live){sim.conditions.paused=!sim.conditions.paused;txt('pause',sim.conditions.paused?'Resume':'Pause')}}
$('reset').onclick=()=>{boat?.reset();history=[];last=-1;chart()}
window.addEventListener('pagehide',stop)
window.addEventListener('pageshow',e=>{if(e.persisted)run(findSim())})
run(findSim())
})()
