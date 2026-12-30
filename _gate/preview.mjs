import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import worker from './worker.mjs'

const db=new DatabaseSync(':memory:')
db.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'))
db.prepare('INSERT INTO guests(id,name,phone,wx,sources) VALUES(?,?,?,?,3)').run(crypto.randomUUID(),'演示游客','13800000000','demo_01')
db.prepare('INSERT INTO guests(id,name,sources,review) VALUES(?,?,2,?)').run(crypto.randomUUID(),'演示群友','补录微信号或手机号')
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
  STAFF_PASS:'desk-demo',ADMIN_PASS:'admin-demo'}
createServer(async(req,res)=>{
  if(req.headers.host!=='127.0.0.1:5197')return res.writeHead(403).end()
  if(req.url==='/gate/' || req.url==='/gate/app.js'){
    const js=req.url.endsWith('.js')
    const text=readFileSync(new URL(js?'../gate/app.js':'../gate/index.html',import.meta.url),'utf8')
    return res.writeHead(200,{'Content-Type':js?'text/javascript; charset=utf-8':'text/html; charset=utf-8'})
      .end(js?text:text.replace('<h1>','<h1>本地演示 · '))
  }
  if(!req.url.startsWith('/api/') || req.method!=='POST')return res.writeHead(404).end()
  const chunks=[]
  for await(const part of req)chunks.push(part)
  const response=await worker.fetch(new Request(env.ORIGIN+req.url.slice(4),{
    method:'POST',headers:req.headers,body:Buffer.concat(chunks)
  }),env)
  res.writeHead(response.status,Object.fromEntries(response.headers)).end(await response.text())
}).listen(5197,'127.0.0.1')
