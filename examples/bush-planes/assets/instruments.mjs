// SI telemetry, clockwise heading, positive pitch up, positive bank right.
export const defaults={door:0,ramp:0,rpm1:0,rpm2:0,rpm3:0,rpm4:0,skisDown:0,airspeedMps:0,altitudeM:0,verticalSpeedMps:0,headingRad:0,pitchRad:0,bankRad:0,rpm:0,throttle:0,fuelL:0,capacityL:0,flowLph:0,n1L:0,n1R:0,mach:0,gear:1,flaps:0,spoilers:0,autoThrottle:0}
export function fromFlight(s){
 return {door:s.door??0,ramp:s.ramp??0,rpm1:s.propRPM?.[0]??0,rpm2:s.propRPM?.[1]??0,rpm3:s.propRPM?.[2]??0,rpm4:s.propRPM?.[3]??0,skisDown:+!!s.skisDown,airspeedMps:s.v,altitudeM:s.h,verticalSpeedMps:s.vz,headingRad:s.yaw,pitchRad:s.pitch,bankRad:s.roll,rpm:s.rpm??0,throttle:s.power,fuelL:s.fuelL??0,capacityL:s.p?.physics.tankL??0,flowLph:s.flowLph??0,n1L:s.n1L??0,n1R:s.n1R??0,mach:s.mach??0,gear:s.gear??1,flaps:s.stick?.flaps??0,spoilers:s.spoilers??0,autoThrottle:+!!s.autoThrottle}
}
export function mergeTelemetry(old,patch){
 const t={...old}
 for(const key of Object.keys(defaults))if(Number.isFinite(patch?.[key]))t[key]=patch[key]
 return t
}
function jetPanel(canvas,t){
 const g=canvas.getContext('2d'),{round,PI,sin,cos}=Math
 const snow='#e8f6fa',cyan='#58dcff',mint='#6af9ac',orange='#ffc656',black='#060b11',ink='#1a2028'
 const kt=round(t.airspeedMps*1.94384),alt=round(t.altitudeM*3.28084),hdg=String((round(t.headingRad*180/PI)%360+360)%360).padStart(3,'0')+'°'
 const box=(x,y,w,h,c)=>{g.fillStyle=c;g.fillRect(x,y,w,h)}
 const text=(msg,x,y,n=17,c=snow)=>{g.fillStyle=c;g.font='bold '+n+'px monospace';g.fillText(String(msg),x,y)}
 const line=(x,y,a,b,c,w=2)=>{g.beginPath();g.strokeStyle=c;g.lineWidth=w;g.moveTo(x,y);g.lineTo(a,b);g.stroke()}
 function arc(x,y,r,a,b,c,w=2){g.beginPath();g.strokeStyle=c;g.lineWidth=w;g.arc(x,y,r,a,b);g.stroke()}
 g.save();g.scale(canvas.width/2160,canvas.height/750);g.textAlign='center';g.textBaseline='middle'
 box(0,0,2160,750,'#16191d')
 for(const x of [0,720,1440]){
  box(x+7,8,706,435,'#383e43');box(x+10,11,700,429,'#101418');box(x+27,26,666,390,black)
  for(let i=0;i<12;i++)box(x+50+54*i,422,29,8,'#55595a')
 }
 for(const x of [0,1440]){
  g.save();g.translate(x,0)
  box(31,31,190,30,'#284354');text('FLIGHT DATA',126,47,19,cyan)
  for(const [i,[label,val]] of [['TAS',kt+' KT'],['MACH',t.mach.toFixed(3)],['HDG',hdg],['V/S',round(t.verticalSpeedMps*196.85)],['FLAP',round(t.flaps*40)+'°'],['GEAR',t.gear>.98?'DOWN':t.gear<.02?'UP':'MOVE'],['PWR',round(t.throttle*100)+'%'],['A/T',t.autoThrottle?'ON':'OFF']].entries()){
   line(38,73+41*i,211,73+41*i,'#374551');text(label,69,94+i*41,18);text(val,162,94+i*41,19,mint)
  }
  g.save();g.beginPath();g.rect(228,32,459,375);g.clip();g.translate(457,180);g.rotate(-t.bankRad);g.translate(0,t.pitchRad*370)
  const sky=g.createLinearGradient(0,-180,0,0);sky.addColorStop(0,'#1262be');sky.addColorStop(1,'#55cfff')
  box(-600,-700,1200,700,sky);box(-600,0,1200,700,'#905022');line(-600,0,600,0,snow,3)
  for(let i=-6;i<=6;i++)if(i){let w=i%2?26:58;line(-w,i*31,w,i*31,snow);if(!(i%2))text(-5*i,w+20,i*31,14)}
  g.restore()
  for(let d of [-1,1]){
   const u=457+d*181,n=d===1?alt:kt,k=d===1?100:10
   box(u-39,49,78,249,'#081722bd')
   for(let j=-3;j<=3;j++)text((round(n/k)+j)*k,u,178+(n/k-round(n/k)-j)*35,18)
   box(u-45,159,90,39,black);text(n,u,180,25,mint)
   line(457+d*9,181,457+d*45,193,orange,6);line(457+d*53,180,457+d*103,180,orange,6)
  }
  box(228,303,459,104,'#122725');arc(457,451,128,PI,2*PI,snow)
  for(let i=-5;i<=5;i++){const a=i*.18;line(457+118*sin(a),451-118*cos(a),457+128*sin(a),451-128*cos(a),snow)}
  box(421,306,72,27,black);text(hdg,457,320,23,cyan)
  text('TAS  KT',276,44,16);text('ALT  FT',637,44,16);text('V/S '+round(t.verticalSpeedMps*196.85),599,380,17,cyan)
  line(457,339,457,400,'#db81ff',4);line(425,370,489,370,snow,5);g.restore()
 }
 text('N1   %',850,55,21,cyan)
 for(let i=0;i<2;i++){
  const n=i?t.n1R:t.n1L,x=800+i*97
  arc(x,125,40,2.3,7.12,'#697580',6);arc(x,125,40,2.3,2.3+n*.048,mint,6)
  text(n.toFixed(1),x,127,21);text(i?'R':'L',x,179)
 }
 text('FUEL   L',850,221,20,cyan);text(round(t.fuelL),850,259,30,t.fuelL<t.capacityL*.15?orange:mint)
 box(764,287,173,12,'#313e45');box(764,287,173*t.fuelL/(t.capacityL||1785),12,mint)
 text('FLOW  L/H',850,335,18,cyan);text(round(t.flowLph),850,374,24)
 box(966,38,426,32,'#233c47');text('NAV     '+hdg+'     '+kt+' KT',1178,55,22,cyan)
 for(let r of [52,101,147])arc(1179,234,r,0,PI*2,'#40525f')
 g.save();g.translate(1179,234);g.rotate(-t.headingRad)
 for(let i=0;i<36;i++){const a=i*PI/18;line(138*sin(a),-138*cos(a),147*sin(a),-147*cos(a),snow);if(!(i%3))text(i?i*10:'N',117*sin(a),-117*cos(a),16,cyan)}
 g.restore();line(1179,90,1179,376,'#ee77e2',3);line(1144,234,1214,234,snow,6);line(1179,207,1179,272,snow,6)
 for(const i of [0,1]){
  const x=9+i*254;box(x,456,242,288,black);box(x+9,465,224,38,'#385566');text(i?'AIRFRAME':'AVIONICS',x+121,483,22)
  const rows=i?['GEAR  '+(t.gear>.98?'DOWN':t.gear<.02?'UP':'MOVE'),'FLAPS '+round(t.flaps*40)+'°','SPLR  '+(t.spoilers>.1?'OUT':'IN'),'PWR  '+round(t.throttle*100)+'%']:['HDG  '+hdg,'TAS  '+kt,'ALT  '+alt,t.autoThrottle?'A/T  ON':'A/T  OFF']
  rows.forEach((v,j)=>{box(x+9,514+j*56,224,46,j%2?'#849fa8':'#abcbd3');text(v,x+121,538+j*56,23,black)})
 }
 g.restore()
}
function transportPanel(canvas,t,id){
 const g=canvas.getContext('2d'),{PI,sin,cos,round}=Math,tau=2*PI
 const ivory='#f2f0df',blue='#6bdaff',mint='#7df5a0',amber='#ffc263',ink='#0b1115'
 const kt=round(t.airspeedMps*1.94384),ft=round(t.altitudeM*3.28084),hdg=(round(t.headingRad*180/PI)%360+360)%360
 function rect(x,y,w,h,c){g.fillStyle=c;g.fillRect(x,y,w,h)}
 function text(msg,x,y,n=15,c=ivory){g.fillStyle=c;g.font='bold '+n+'px monospace';g.fillText(String(msg),x,y)}
 function line(x,y,X,Y,c,w=2){g.strokeStyle=c;g.lineWidth=w;g.beginPath();g.moveTo(x,y);g.lineTo(X,Y);g.stroke()}
 function circle(x,y,r,c){g.fillStyle=c;g.beginPath();g.arc(x,y,r,0,tau);g.fill()}
 function dial(x,y,label,value,range){
  circle(x,y,57,'#696c67');circle(x,y,54,'#171b1c');circle(x,y,48,'#090e12')
  for(let i=0;i<=32;i++){
   const a=2.34+i*.146,r=i%4?40:34
   line(x+r*cos(a),y+r*sin(a),x+45*cos(a),y+45*sin(a),i>27?amber:ivory,i%4?1:3)
  }
  text(label,x,y+21,12);const a=2.34+4.68*Math.min(1,Math.max(0,value/range))
  line(x,y,x+38*cos(a),y+38*sin(a),ivory,3);circle(x,y,6,'#787e7a')
 }
 g.save();g.scale(canvas.width/2160,canvas.height/500);g.textAlign='center';g.textBaseline='middle'
 rect(0,0,2160,500,'#343b3d')
 for(const [x,w] of [[12,268],[304,400],[730,330],[1100,330],[1456,400],[1880,268]]){
  rect(x,12,w,476,'#111618');rect(x+4,16,w-8,468,'#242a2c')
  rect(x+12,42,w-24,409,ink)
  for(const u of [x+10,x+w-10])for(const v of [25,474]){
   circle(u,v,5,'#939692');line(u-3,v,u+3,v,'#313436')
  }
  for(let n=1;n<9;n++)rect(x+n*w/9-8,461,16,13,'#535a5d')
 }
 for(const x of [504,1656]){
  g.save();g.translate(x,215)
  g.beginPath();g.rect(-116,-126,232,262);g.clip()
  g.rotate(-t.bankRad);g.translate(0,t.pitchRad*215)
  rect(-450,-500,900,500,'#2577b3');rect(-450,0,900,500,'#986940');line(-300,0,300,0,ivory,3)
  for(let i=-7;i<=7;i++)if(i){const r=i%2?22:44;line(-r,i*19,r,i*19,ivory);if(i%2===0)text(-i*5,r+16,i*19,13)}
  g.restore()
  for(const d of [-1,1]){
   line(x+d*8,215,x+d*35,228,amber,5);line(x+d*50,215,x+d*99,215,amber,5)
   const v=d<0?kt:ft,step=d<0?10:100,u=x+d*150
   rect(u-34,89,68,262,'#263139')
   for(let k=-3;k<=3;k++){const n=round(v/step)+k;text(n*step,u,217+(v/step-n)*37,16)}
   rect(u-40,199,80,36,'#030608');text(v,u,217,23,mint)
  }
  text('TAS KT',x-145,65,15,blue);text('ALT FT',x+145,65,15,blue)
  text(String(hdg).padStart(3,'0')+'°',x,65,23,mint)
  text('V/S  '+round(t.verticalSpeedMps*196.85)+' FPM',x,381,20,blue)
  text('M '+t.mach.toFixed(2)+'    FLAPS '+round(40*t.flaps)+'°',x,422,17)
 }
 for(const x of [84,1956]){
  for(let i=0;i<6;i++)dial(x+i%2*122,116+130*Math.floor(i/2),['KTS','ALT','VSI','PWR','FUEL','FLP'][i],[kt,ft,3000+t.verticalSpeedMps*196.85,t.throttle,t.fuelL,t.flaps][i],[350,30000,6000,1,t.capacityL||1,1][i])
 }
 text('PROP    RPM',895,72,22,blue)
 for(let i=0;i<4;i++){
  const v=t['rpm'+(i+1)],y=114+i*44
  text(i+1,769,y,19);rect(795,y-8,150,14,'#314238');rect(795,y-8,150*v/1020,14,mint);text(round(v),993,y,20)
 }
 text('FUEL '+round(t.fuelL)+' L',895,295,23,t.fuelL<t.capacityL*.15?amber:mint)
 text(round(t.flowLph)+' L/H',895,332,19)
 text('GEAR '+(t.gear>.99?'DOWN':t.gear<.01?'UP':'MOVING')+(id==='torrenpolar'&&t.skisDown?'  SKI':''),895,375,20,mint)
 text('RAMP '+(t.door===0?'CLOSED':t.ramp>=.999?'OPEN':round(t.ramp*100)+'%'),895,418,21,t.door?amber:mint)
 text(id==='torrenpolar'?'T4 POLAR':'T4',1265,73,19,blue)
 g.save();g.translate(1265,247);g.rotate(-t.headingRad)
 for(let i=0;i<72;i++){
  const a=tau*i/72
  line(127*sin(a),-127*cos(a),137*sin(a),-137*cos(a),ivory,i%6?1:4)
  if(i%6===0)text(i===0?'N':i*5,107*sin(a),-107*cos(a),16,blue)
 }
 g.restore()
 line(1265,124,1265,367,'#cd84fa',3);line(1229,247,1301,247,ivory,6);line(1265,211,1265,279,ivory,6)
 text('HDG  '+String(hdg).padStart(3,'0')+'°',1265,416,22,mint)
 g.restore()
}

export function paintPanel(canvas,telemetry,model){
 const g=canvas.getContext('2d'),t=mergeTelemetry(defaults,telemetry)
 if(["torren","torrenpolar"].includes(model.id))return transportPanel(canvas,t,model.id)
 if(model.id==="veyra")return jetPanel(canvas,t,model.id)
 const {PI,sin,cos,min,max,round}=Math,rad=PI/180
 const white='#f6f6df',amber='#ffc05c',green='#94efd9',black='#091116',steel='#94a6ad'
 function box(x,y,w,h,c){g.fillStyle=c;g.fillRect(x,y,w,h)}
 function disk(x,y,r,c){g.fillStyle=c;g.beginPath();g.arc(x,y,r,0,2*PI);g.fill()}
 function label(str,x,y,size,c=white,font='sans-serif'){
  g.font='bold '+size+'px '+font;g.fillStyle=c;g.textAlign='center';g.textBaseline='middle';g.fillText(str,x,y)
 }
 function grad(y,h,a,b){const v=g.createLinearGradient(0,y,0,y+h);v.addColorStop(0,a);v.addColorStop(1,b);return v}
 function screw(x,y){disk(x,y,8,black);disk(x,y,6,steel);box(x-5,y-1,10,2,black)}
 function bezel(x,y){
  g.save();g.translate(x,y);disk(0,3,149,'#111619');disk(0,0,146,grad(-140,280,'#93a1a9','#343e44'));disk(0,0,142,'#080e12');disk(0,0,133,grad(-130,260,'#34414b','#10171c'));disk(0,0,129,'#11191e')
  for(let x of [-131,131])for(let y of [-130,130])screw(x,y)
 }
 function mark(a,y,h,w,c){g.save();g.rotate(a);box(-w/2,-y,w,h,c);g.restore()}
 function needle(a){
  g.save();g.rotate(a);g.beginPath();g.moveTo(-6,21);g.lineTo(-4,-88);g.lineTo(0,-114);g.lineTo(4,-88);g.lineTo(6,21);g.fillStyle=white;g.fill();box(-3,-105,6,27,'#ffa441');g.restore();disk(0,0,13,steel);disk(0,0,10,black)
 }
 function gauge(x,y,name,unit,value,lo,hi,div,fmt,range){
  bezel(x,y)
  const angle=v=>(-135+270*(v-lo)/(hi-lo))*rad
  for(const [a,b,c] of range){
   g.strokeStyle=c;g.lineWidth=6;g.beginPath();g.arc(0,0,125,angle(a)-PI/2,angle(b)-PI/2);g.stroke()
  }
  for(let i=0;i<=div*5;i++){
   const v=lo+(hi-lo)*i/(div*5),a=angle(v),major=i%5===0
   mark(a,119,major?16:8,major?4:2,white)
   if(major)label(round(v),88*sin(a),-88*cos(a),19)
  }
  label(name,0,-43,17);label(unit,0,40,16,steel)
  needle(angle(max(lo,min(hi,value))))
  box(-56,68,112,37,black);label(fmt(value),0,88,26,green,'monospace');g.restore()
 }
 g.save();g.scale(canvas.width/1440,canvas.height/640)
 box(0,0,1440,640,grad(0,640,'#323638','#161b1d'));box(0,0,1440,7,'#0e1213')
 const speed=t.airspeedMps*1.943844,hdg=((round(t.headingRad/rad)%360)+360)%360
 gauge(171,166,'AIRSPD','KNOTS',speed,0,160,8,v=>round(v),[[40,110,'#5aca93'],[110,145,amber],[145,160,'#fa6147']])
 bezel(484,166)
 g.save();g.beginPath();g.arc(0,0,122,0,PI*2);g.clip()
 g.rotate(-t.bankRad);g.translate(0,max(-180,min(180,t.pitchRad/rad*3.2)))
 box(-350,-400,700,400,'#418ec4');box(-350,0,700,400,'#9f5732');box(-200,-2,400,4,white)
 for(let j=-4;j<=4;j++)if(j){let w=j%2?22:44;box(-w,j*16-1,w*2,2,white);if(j%2===0)label(Math.abs(j)*5,62,j*16,14)}
 g.restore()
 for(let a of [-60,-45,-30,-20,-10,0,10,20,30,45,60])mark(a*rad,121,12,3,white)
 mark(-t.bankRad,107,13,7,amber)
 for(let s of [-1,1]){box(s*52-30,-4,60,8,amber);box(s*24-4,-4,8,19,amber)}
 disk(0,0,6,amber);g.restore()
 const ft=t.altitudeM*3.28084
 bezel(797,166)
 for(let i=0;i<50;i++){let a=i*PI/25;mark(a,122,i%5?8:18,i%5?2:4,white);if(i%5===0)label(i/5,87*sin(a),-87*cos(a),22)}
 label('ALT • FT',0,-40,17);g.save();g.rotate(ft*PI/5000);box(-6,-62,12,65,amber);g.restore();needle(ft*PI/500)
 box(-60,31,120,35,black);label(round(ft),0,50,25,green,'monospace');g.restore()
 gauge(171,475,'ENGINE','RPM ×100',t.rpm/100,0,30,6,v=>round(v*100),[[7,25,'#5aca93'],[25,27,amber],[27,30,'#fa6147']])
 bezel(484,475)
 g.save();g.rotate(-t.headingRad)
 for(let i=0;i<72;i++){
  mark(0,122,i%6?8:17,i%6?2:4,white)
  if(i%6===0)label(['N','3','6','E','12','15','S','21','24','W','30','33'][i/6],0,-86,23,i%18?white:amber)
  g.rotate(PI/36)
 }
 g.restore();box(-4,-126,8,24,amber);box(-4,-46,8,85,white);box(-40,-15,80,8,white);box(-14,29,28,7,white)
 box(-42,49,84,32,black);label(String(hdg).padStart(3,'0')+'°',0,66,22,green,'monospace');g.restore()
 gauge(797,475,'V / S','M/S',t.verticalSpeedMps,-10,10,10,v=>v.toFixed(1),[])
 const fuel=t.fuelL/(t.capacityL||model.physics.tankL)
 gauge(1174,165,'FUEL','PERCENT',fuel*100,0,100,5,v=>round(v)+'%',[[0,15,'#ef5539'],[15,25,amber]])
 gauge(1174,475,'FLOW','L/H',t.flowLph,0,50,5,v=>v.toFixed(1),[])
 for(const k of [962,1383]){
  box(k-13,22,26,596,'#151c20')
  for(let v of [47,196,352,585])screw(k,v)
 }
 g.restore()
}
// Attach to a loaded THREE.Scene or glTF root. The renderer owns its render loop.
export function bindCockpit(THREE,root){
 const panel=root.getObjectByName('InstrumentPanel'),model=root.getObjectByName('Aircraft')?.userData.broland
 if(!panel||!model)throw Error('Expected a cockpit-equipped Broland GLB')
 const canvas=document.createElement('canvas');[canvas.width,canvas.height]=model.cockpit?.textureSize||[1440,640]
 const texture=new THREE.CanvasTexture(canvas);texture.flipY=false;texture.colorSpace=THREE.SRGBColorSpace
 texture.generateMipmaps=false;texture.minFilter=THREE.LinearFilter
 const original=panel.material,material=new THREE.MeshBasicMaterial({map:texture,toneMapped:false})
 panel.material=material
 let t={...defaults}
 function update(patch){t=mergeTelemetry(t,patch);paintPanel(canvas,t,model);texture.needsUpdate=true}
 update({})
 return {update,eye:root.getObjectByName('PilotEye'),dispose(){panel.material=original;material.dispose();texture.dispose()}}
}
