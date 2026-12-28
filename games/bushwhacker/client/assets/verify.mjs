import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {defaults, mergeTelemetry, fromFlight} from './instruments.mjs'
for(const id of ['kestrel','osprey','lynx','veyra','torren','torrenpolar']){
 const file=readFileSync(new URL('./models/'+id+'.glb',import.meta.url))
 const len=file.readUInt32LE(12), g=JSON.parse(file.subarray(20,20+len))
 const node=k=>g.nodes.find(n=>n.name===k)
 const p=node('Aircraft').extras.broland
 assert.deepEqual(p,JSON.parse(readFileSync(new URL('./models/'+id+'.json',import.meta.url))))
 assert.equal(g.cameras[node('PilotEye').camera].type,'perspective')
 const prim=g.meshes[node('InstrumentPanel').mesh].primitives[0]
 assert.equal(g.accessors[prim.attributes.TEXCOORD_0].count,p.physics.jet?12:6)
 const img=g.bufferViews[g.images[0].bufferView],start=len+28+img.byteOffset
 assert.equal(file.readUInt32BE(start),0x89504e47)
 assert.equal(file.readUInt32BE(start+16),p.cockpit.textureSize[0])
 assert.equal(file.readUInt32BE(start+20),p.cockpit.textureSize[1])
 assert.equal(g.buffers[0].byteLength,file.length-len-28)
 for(const q of p.points)assert.deepEqual(node(q.node).translation,q.xyz)
 console.log(id,'camera, panel, metadata and',p.points.length,'stations OK')
}
const t=fromFlight({v:42,h:795,vz:-3,yaw:1,roll:.2,pitch:.1,power:.5,rpm:1700})
assert.equal(t.rpm,1700)
assert.deepEqual(mergeTelemetry(t,{rpm:2320,altitudeM:NaN}),{...t,rpm:2320})
assert.deepEqual(Object.keys(t).sort(),Object.keys(defaults).sort())
