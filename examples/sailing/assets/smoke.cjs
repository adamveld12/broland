const fs=require('fs'),vm=require('vm'),assert=require('assert')
const html=fs.readFileSync('index.html','utf8')
const ids={}
let fn,time=0,total=0
const context=new Proxy({getProgramParameter:()=>true,getShaderParameter:()=>true,drawArrays:(t,u,n)=>total+=n/3,drawElements:(t,n)=>total+=n/3},{get:(o,k)=>o[k]||(()=>{})})
function element(){return {clientWidth:700,clientHeight:500,children:[],append(el){this.children.push(el)},replaceChildren(){this.children=[]},setAttribute(){},classList:{toggle(){}},set innerHTML(s){this.firstChild={setAttribute(){}};this.lastChild={};this.input={value:s.match(/value="(.*?)"/)?.[1]}},querySelector(s){return s==='input'?this.input:{}},getContext(){return context}}}
for(let m of html.matchAll(/ id="(.*?)"/g))ids[m[1]]=element()
Object.assign(globalThis,{window:globalThis,document:{getElementById:k=>ids[k],createElement:element,createElementNS:element},devicePixelRatio:1,addEventListener(){},requestAnimationFrame(cb){fn=cb;return 1},cancelAnimationFrame(){},performance:{now:()=>time}})
for(let match of html.matchAll(/<script>([\s\S]*?)<\/script>/g))vm.runInThisContext(match[1])
function frames(){for(let i=0;i<120;i++){total=0;time+=40;fn(time)}}
frames();console.log(ids.status.textContent,ids.speed.textContent,total,ids.msg.textContent)
assert.equal(ids.status.textContent,'Under way');const all=total;assert(all>20424);assert(parseInt(ids.rpm.textContent)>0)
ids.mainBtn.onclick();frames();const half=total;assert(half<all)
ids.genBtn.onclick();frames();assert(total<half)
const engine=ids.helm.children[1].input;engine.value=50;engine.oninput();frames();assert.equal(ids.engineRpm.textContent,"1500 rpm");assert.equal(ids.propRpm.textContent,"600 rpm");ids.views.children.find(btn=>btn.textContent==="Propeller").onclick();engine.value=0;engine.oninput();frames();assert.equal(ids.propRpm.textContent,"0 rpm")
ids.pause.onclick();frames();assert.equal(ids.status.textContent,'Paused')
for(let b of ids.views.children)b.onclick()
ids.connect.onclick();assert(ids.msg.textContent.includes('No Broland'))
console.log('UI smoke tests passed')
