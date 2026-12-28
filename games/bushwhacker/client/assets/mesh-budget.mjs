import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
for(const id of ['kestrel','osprey','lynx','veyra','torren','torrenpolar','tandem']){
 const file=readFileSync(new URL('./models/'+id+'.glb',import.meta.url))
 const doc=JSON.parse(file.subarray(20,20+file.readUInt32LE(12)))
 let exterior=0,cockpit=0,wheels=0
 for(const {name,mesh} of doc.nodes){
  if(mesh==null)continue
  for(const part of doc.meshes[mesh].primitives){
   assert.equal(part.mode??4,4)
   const n=doc.accessors[part.indices??part.attributes.POSITION].count/3
   if(/^(Pedal|RearPedal|Cabin|Stick|InstrumentPanel|Throttle|Switch)/.test(name))cockpit+=n
   else exterior+=n
   if(name.includes('Wheel'))wheels+=n
  }
 }
 console.log(id,{exterior,cockpit,wheels,total:exterior+cockpit})
 const bush=['kestrel','osprey','lynx','tandem'].includes(id),big=['torren','torrenpolar'].includes(id)
 assert.ok(exterior<=(bush||big?15000:10000)&&cockpit<=15000&&exterior+cockpit<=(bush?30000:big?25000:15000))
}
