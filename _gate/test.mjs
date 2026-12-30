import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import worker from './worker.mjs'

const db=new DatabaseSync(':memory:')
db.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'))
function stmt(sql,values=[]){
  const q=db.prepare(sql)
  return {
    bind:(...args)=>stmt(sql,args),
    first:()=>q.get(...values),
    all:()=>({results:q.all(...values)}),
    run:()=>q.run(...values)
  }
}
const env={DB:{prepare:stmt,batch:qs=>qs.map(q=>q.run())},ORIGIN:'http://127.0.0.1:5197',
  STAFF_PASS:crypto.randomUUID(),ADMIN_PASS:crypto.randomUUID()}
async function call(path,body,token,status=200){
  const r=await worker.fetch(new Request(env.ORIGIN+'/'+path,{method:'POST',
    headers:{origin:env.ORIGIN,authorization:`Bearer ${token}`,'content-type':'application/json'},
    body:JSON.stringify(body)}),env)
  const data=await r.json()
  assert.equal(r.status,status,JSON.stringify(data))
  return data
}
const login=async password=>(await call('login',{operator:'test',password})).token
const a=await login(env.ADMIN_PASS),s=await login(env.STAFF_PASS)
await call('export',{},s,403)
await call('stats',{},'',401)
const one={name:'测试',wx:'Sample_1'},two={name:'同一人',wx:'sample_1',phone:'+86 138-0000-0000'}
await call('import',{rows:[one],bit:1},a)
assert.equal((await call('stats',{},s)).total,0)
await call('import',{rows:[one],bit:1,save:true},a)
const report=await call('import',{rows:[two,{name:'测试'},{...two,phone:'13900000000'}],bit:2,save:true},a)
assert.equal(report.review.length,2)
const {guest}=await call('search',{q:'13800000000'},s)
assert.equal(guest.source,'报名表、预热群')
assert.equal(guest.phone,'138****0000')
const rs=await Promise.allSettled([call('enter',guest,s),call('enter',guest,a)])
assert.equal(rs.filter(r=>r.status==='fulfilled').length,1)
await call('enter',guest,s,409)
await call('walk',two,s,409)
await call('walk',{name:'现场',phone:'13900000000'},s)
await call('import',{rows:[one],bit:1,save:true},a)
const entered=(await call('search',{q:one.wx},s)).guest
assert.ok(entered.entered)
assert.equal((await call('stats',{},s)).walk,1)
assert.equal((await call('export',{},a)).rows.length,2)
await call('undo',entered,s,403)
await call('undo',entered,a)
assert.equal(db.prepare('SELECT count(*) n FROM history').get().n,1)
for(const endpoint of ['list','edit','link'])await call(endpoint,{},s,403)
db.exec(`INSERT INTO guests(id,name,wx,sources,review) VALUES('pending','候选','group_01',2,'待核查'),('second','候选二',NULL,2,'缺联系方式')`)
await call('search',{q:'group_01'},s,409)
await call('enter',{id:'pending',version:0},s,409)
const roster=(await call('list',{},a)).rows
const walk=roster.find(r=>r.sources===4)
const link={id:'pending',version:0,target:walk.id,targetVersion:walk.version}
await call('link',{...link,target:entered.id,targetVersion:entered.version},a,409)
await call('link',link,a)
await call('link',link,a,409)
assert.ok((await call('search',{q:'group_01'},s)).guest.entered)
const edit={id:'second',version:0,name:'更名',wx:'changed_1'}
await call('edit',{...edit,wx:'group_01'},a,409)
await call('edit',edit,a)
await call('edit',edit,a,409)
assert.equal((await call('search',{q:edit.wx},s)).guest.name,edit.name)
assert.equal((await call('stats',{},a)).total,3)
console.log('PASS: role restrictions, locked review, linking, stale and duplicate edits')
await call('logout',{},a)
await call('stats',{},a,401)
console.log('PASS: permissions, merge, conflicts, simultaneous entry, walk-in, reimport, export, audited undo, logout')

if(process.argv[2]){
  const {createRequire}=await import('node:module')
  const {chromium}=createRequire(process.argv[2])('playwright-core')
  const browser=await chromium.launch({channel:'msedge'})
  try{
    for(const width of [360,1280]){
      const p=await browser.newPage({viewport:{width,height:800}})
      p.setDefaultTimeout(4000)
      await p.route(env.ORIGIN+'/**',async route=>{
        const request=route.request(),path=new URL(request.url()).pathname
        if(path.startsWith('/api/')){
          const response=await worker.fetch(new Request(env.ORIGIN+path.slice(4),{
            method:'POST',headers:{...request.headers(),origin:env.ORIGIN},body:request.postData()
          }),env)
          return route.fulfill({status:response.status,contentType:'application/json',body:await response.text()})
        }
        if(!['/gate/','/gate/app.js'].includes(path))return route.abort()
        return route.fulfill({path:new URL('..'+(path.endsWith('/')?path+'index.html':path),import.meta.url).pathname.replace(/^\/([A-Z]:)/i,'$1')})
      })
      await p.goto(env.ORIGIN+'/gate/')
      await p.fill('[name=operator]','验收')
      await p.fill('[name=password]',env.ADMIN_PASS)
      await p.click('#login button')
      await p.click('[data-tab=manage]')
      await p.fill('textarea',`怎么称呼您（必填）\t微信（必填）\n测试\tvisitor_${width}`)
      await p.click('#manage button:last-child')
      await p.click('#result button')
      await p.getByText('已导入',{exact:false}).waitFor()
      await p.click('[data-tab=search]')
      await p.fill('[name=q]',`visitor_${width}`)
      await p.click('#search button')
      await p.click('#result button')
      await p.getByText('核销成功',{exact:false}).waitFor()
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      await p.reload()
      await p.click('[data-tab=manage]')
      await p.click('#browse')
      await p.fill('#find',`visitor_${width}`)
      await p.click('.person')
      await p.fill('#change [name=name]',`更新${width}`)
      await p.click('#save')
      await p.locator('.person').filter({hasText:`更新${width}`}).waitFor()
      await p.reload()
      await p.click('[data-tab=manage]')
      await p.click('#browse')
      await p.locator('.person').filter({hasText:`更新${width} · 已入场`}).waitFor()
      const download=p.waitForEvent('download')
      await p.click('#download')
      assert.ok(readFileSync(await (await download).path(),'utf8').includes(`visitor_${width}`))
      await p.close()
      console.log('PASS Edge',width)
    }
  }finally{await browser.close()}
}
