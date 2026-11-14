const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict')
const path=require('path')
const p=require('path').resolve(__dirname,'../background.js')
const event={addListener(){}}
const project='https://flow.google.com/u/6/project/11111111-2222-4333-8444-555555555555'
let info={email:'test@example.test',href:'https://flow.google.com/u/6/projects',studio:false,projectHref:project},navigated=[]
const chrome={runtime:{onMessage:event,onStartup:event},commands:{onCommand:event},alarms:{create(){},onAlarm:event},action:{setBadgeText:async()=>{},setBadgeBackgroundColor:async()=>{}},storage:{local:{get:async()=>({flowBridgeAccounts:{}}),set:async()=>{}}},tabs:{get:async()=>({id:1,status:'complete'}),query:async()=>[{id:1}],update:async(id,patch)=>{if(patch.url){navigated.push(patch.url);info={...info,href:patch.url,studio:true}}},onRemoved:event,onUpdated:event},scripting:{executeScript:async()=>[{result:info}]}}
const context={chrome,importScripts(){},WebSocket:{OPEN:1},URL,Map,Set,Date,setTimeout,clearTimeout,console}
vm.createContext(context)
  context.importScripts = (...files) => files.forEach(file => vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), context))
vm.runInContext(fs.readFileSync(p,'utf8')+'\nglobalThis.testAPI={studioUrl,rememberStudio,searchAccountTab,STUDIO};',context)
;(async()=>{
const a=context.testAPI,b={email:'test@example.test',tab_id:1,port:8775,account_id:1}
assert(a.STUDIO.test('/u/6/projects'));assert(a.STUDIO.test('/u/6/project/11111111-2222-4333-8444-555555555555'));assert(!a.STUDIO.test('/u/x/projects'))
assert.equal(await a.searchAccountTab(b),1);assert.equal(navigated[0],project);assert.equal(a.studioUrl(b),project)
await a.rememberStudio(b,'https://evil.test/u/6/projects')
assert.equal(a.studioUrl(b),project)
info={...info,email:'other@example.test'};assert.equal(await a.searchAccountTab(b),null)
console.log('PASS: account-prefixed URLs, project-list recovery, account identity isolation')
})().catch(e=>{console.error(e);process.exitCode=1})
