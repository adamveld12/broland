// SI telemetry, clockwise heading, positive pitch up, positive bank right.
export const defaults={airspeedMps:0,altitudeM:0,verticalSpeedMps:0,headingRad:0,pitchRad:0,bankRad:0,rpm:0,throttle:0,fuelL:0,capacityL:0,flowLph:0}
export function fromFlight(s){
 return {airspeedMps:s.v,altitudeM:s.h,verticalSpeedMps:s.vz,headingRad:s.yaw,pitchRad:s.pitch,bankRad:s.roll,rpm:s.rpm??0,throttle:s.power,fuelL:s.fuelL??0,capacityL:s.p?.physics.tankL??0,flowLph:s.flowLph??0}
}
export function mergeTelemetry(old,patch){
 const t={...old}
 for(const key of Object.keys(defaults))if(Number.isFinite(patch?.[key]))t[key]=patch[key]
 return t
}
export function paintPanel(canvas,telemetry,model){
 const g=canvas.getContext('2d'),t=mergeTelemetry(defaults,telemetry)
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
 box(0,0,1440,640,grad(0,640,'#414f57','#222b31'));box(0,0,1440,7,model.color)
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
 box(970,24,445,592,'#10181d');box(978,32,429,576,'#222d33')
 for(let x of [994,1391])for(let y of [48,592])screw(x,y)
 label(model.name.toUpperCase(),1192,75,38,white)
 label(model.gear.toUpperCase(),1192,113,19,steel)
 box(1009,144,366,284,'#081818')
 const data=[['TAS',speed.toFixed(1)+' KT'],['MSL',t.altitudeM.toFixed(1)+' M'],['PITCH',(t.pitchRad/rad).toFixed(1)+'°'],['BANK',(t.bankRad/rad).toFixed(1)+'°']]
 data.forEach(([k,v],i)=>{label(k,1079,186+i*66,23,steel);label(v,1258,186+i*66,30,green,'monospace');if(i<3)box(1029,217+i*66,325,2,'#1b3634')})
 const power=max(0,min(1,t.throttle)),frac=max(0,min(1,t.fuelL/(t.capacityL||model.physics.tankL)))
 const fuelColor=frac<=.15?'#ff6549':green
 label('PWR',1054,457,21);label(round(power*100)+'%',1315,457,23,amber)
 label('FUEL',1054,524,23,fuelColor);label(t.fuelL.toFixed(1)+' L',1287,524,26,fuelColor)
 for(let j=0;j<28;j++){
  box(1025+j*12,475,10,16,j<round(power*28)?amber:black)
  box(1025+j*12,544,10,22,j<round(frac*28)?fuelColor:black)
 }
 label(frac===0?'EMPTY':frac<=.15?'LOW FUEL':round(frac*100)+'%',1094,588,20,fuelColor)
 label(t.flowLph.toFixed(1)+' L/H',1286,588,20,white)
 g.restore()
}
// Attach to a loaded THREE.Scene or glTF root. The renderer owns its render loop.
export function bindCockpit(THREE,root){
 const panel=root.getObjectByName('InstrumentPanel'),model=root.getObjectByName('Aircraft')?.userData.broland
 if(!panel||!model)throw Error('Expected a cockpit-equipped Broland GLB')
 const canvas=document.createElement('canvas');canvas.width=1440;canvas.height=640
 const texture=new THREE.CanvasTexture(canvas);texture.flipY=false;texture.colorSpace=THREE.SRGBColorSpace
 texture.generateMipmaps=false;texture.minFilter=THREE.LinearFilter
 const original=panel.material,material=new THREE.MeshBasicMaterial({map:texture,toneMapped:false})
 panel.material=material
 let t={...defaults}
 function update(patch){t=mergeTelemetry(t,patch);paintPanel(canvas,t,model);texture.needsUpdate=true}
 update({})
 return {update,eye:root.getObjectByName('PilotEye'),dispose(){panel.material=original;material.dispose();texture.dispose()}}
}
