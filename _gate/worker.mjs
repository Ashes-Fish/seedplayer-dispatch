const clean = v => String(v ?? '').normalize('NFKC').trim()
const phone = v => clean(v).replace(/[\s()-]/g,'').replace(/^\+?86(?=1\d{10}$)/,'')
const mobile = /^1[3-9]\d{9}$/
const handle = /^[a-z][a-z0-9_-]{5,19}$/
const fail = (message,status=400) => { throw Object.assign(new Error(message),{status}) }
const uid = () => crypto.randomUUID()
const source = n => ['报名表','预热群','临时登记'].filter((_,i)=>n & (1<<i)).join('、')
const masked = r => ({
  id:r.id,name:r.name,source:source(r.sources),entered:r.entered,version:r.version,
  phone:r.phone && r.phone.slice(0,3)+'****'+r.phone.slice(-4),
  wx:r.wx && r.wx.slice(0,2)+'***'+r.wx.slice(-2)
})
export function normalize(row) {
  const name=clean(row.name)
  let wx=clean(row.wx).toLowerCase(), p=phone(row.phone)
  if(mobile.test(phone(wx))){
    if(p && p!==phone(wx)) fail('两个手机号不一致')
    p=phone(wx)
    wx=''
  }
  if(!name || name.length>80 || /[\r\n\t]/.test(name)) fail('请核对姓名或昵称')
  if(p && !mobile.test(p)) fail('请核对手机号')
  if(wx && !handle.test(wx)) fail('微信号格式待核实')
  if(!wx && !p) fail('缺少微信号或手机号')
  return {name,phone:p||null,wx:wx||null}
}

// Build a single identity index for both sources. A conflicting bridge needs manual review.
export function merge(existing,rows,bit){
  const index=new Map(), changed=new Map(), review=[]
  const put=r=>{for(const k of [r.phone,r.wx]) if(k) index.set(k,r)}
  existing.forEach(put)
  let added=0
  rows.forEach((row,i)=>{
    try {
      const next=normalize(row), a=index.get(next.phone), b=index.get(next.wx), old=a||b
      if((a && b && a.id!==b.id) || ['phone','wx'].some(k=>old?.[k] && next[k] && old[k]!==next[k]))
        fail('联系方式冲突，需人工核实')
      const item=old ? {...old,phone:old.phone||next.phone,wx:old.wx||next.wx,sources:old.sources|bit}
        : {...next,id:uid(),sources:bit}
      if(!old) added++
      put(item)
      changed.set(item.id,item)
    } catch(e) {
      if(e.status!==400) throw e
      review.push({line:i+2,reason:e.message})
    }
  })
  return {changed:[...changed.values()],added,merged:rows.length-review.length-added,review}
}

async function route(req,env){
  const sql=(q,...values)=>values.length?env.DB.prepare(q).bind(...values):env.DB.prepare(q)
  if(req.method!=='POST' || !req.headers.get('content-type')?.startsWith('application/json')) fail('请求无效')
  const raw=await req.text()
  if(raw.length>500000) fail('请分批导入')
  const data=JSON.parse(raw), path=new URL(req.url).pathname, now=Date.now()
  if(path==='/login'){
    const bucket=Math.floor(now/60000)+':'+req.headers.get('CF-Connecting-IP')
    const count=await sql('INSERT INTO attempts VALUES(?,1) ON CONFLICT(bucket) DO UPDATE SET n=n+1 RETURNING n',bucket).first()
    if(count.n>12) fail('请一分钟后再试',429)
    const operator=clean(data.operator)
    if(!operator || operator.length>24) fail('请输入值班人姓名')
    if(!env.ADMIN_PASS || !env.STAFF_PASS || env.ADMIN_PASS===env.STAFF_PASS) fail('尚未设置独立口令',503)
    const role=data.password===env.ADMIN_PASS?'admin':data.password===env.STAFF_PASS?'staff':null
    if(!role) fail('口令错误',403)
    const token=uid()+uid()
    await env.DB.batch([sql('DELETE FROM sessions WHERE expires<=?',now),
      sql('DELETE FROM attempts WHERE bucket < ?',Math.floor(now/60000)+':'),
      sql('INSERT INTO sessions VALUES(?,?,?,?)',token,role,operator,now+86400000)])
    return {token,role,operator}
  }
  const token=req.headers.get('Authorization')?.match(/^Bearer (.+)$/)?.[1]||''
  const session=await sql('SELECT role,operator FROM sessions WHERE token=? AND expires>?',token,now).first()
  if(!session) fail('请重新登录',401)
  const {role,operator}=session
  if(path==='/logout'){
    await sql('DELETE FROM sessions WHERE token=?',token).run()
    return {}
  }
  if(path==='/stats'){
    const stats=await sql(`SELECT count(*) total,count(entered) entered,count(CASE WHEN sources & 4 AND entered IS NOT NULL THEN 1 END) walk FROM guests WHERE review IS NULL`).first()
    return {...session,...stats}
  }
  if(path==='/search'){
    const q=clean(data.q).toLowerCase(), p=phone(q)
    if(!mobile.test(p) && !handle.test(q)) fail('请输入完整微信号或手机号')
    const r=await sql('SELECT * FROM guests WHERE (phone=? OR wx=?) AND linked IS NULL',p,q).first()
    if(r?.review)fail('该记录待管理员复核，暂不可放行',409)
    return {guest:r?masked(r):null}
  }
  const stamp=new Date().toISOString()
  if(path==='/enter'){
    const r=await sql('UPDATE guests SET entered=?,operator=? WHERE id=? AND version=? AND review IS NULL AND entered IS NULL RETURNING *',stamp,operator,data.id,data.version).first()
    if(!r) fail('已核销或记录不存在，请重新查询',409)
    return masked(r)
  }
  if(path==='/walk'){
    const {name,phone,wx}=normalize(data)
    const r=await sql('INSERT INTO guests(id,name,phone,wx,sources,entered,operator) VALUES(?,?,?,?,4,?,?) ON CONFLICT DO NOTHING RETURNING *',uid(),name,phone,wx,stamp,operator).first()
    if(!r) fail('该联系方式已有记录，请返回核验',409)
    return masked(r)
  }
  if(role!=='admin') fail('仅管理员可操作',403)
  if(path==='/list'){
    const {results}=await sql(`SELECT id,name,phone,wx,sources,entered,review,version FROM guests
      WHERE linked IS NULL ORDER BY review IS NULL,name,id`).all()
    return {rows:results.map(r=>({...r,source:source(r.sources)}))}
  }
  if(path==='/edit'){
    const {name,phone,wx}=normalize(data)
    const r=await sql(`UPDATE OR IGNORE guests SET name=?,phone=?,wx=?,review=NULL,version=version+1,editor=?
      WHERE id=? AND version=? AND linked IS NULL RETURNING id`,name,phone,wx,operator,data.id,data.version).first()
    if(!r) fail('联系方式重复或名单已变化，请刷新后核对',409)
    return r
  }
  if(path==='/link'){
    const r=await sql(`UPDATE guests SET linked=?,phone=NULL,wx=NULL,editor=?,version=version+1
      WHERE id=? AND version=? AND review IS NOT NULL AND linked IS NULL
      AND EXISTS(SELECT 1 FROM guests t WHERE t.id=? AND t.version=? AND t.review IS NULL
        AND (t.phone IS NULL OR guests.phone IS NULL OR t.phone=guests.phone)
        AND (t.wx IS NULL OR guests.wx IS NULL OR t.wx=guests.wx)) RETURNING id`,
      data.target,operator,data.id,data.version,data.target,data.targetVersion).first()
    if(!r)fail('联系方式冲突或名单已变化，请刷新后核对',409)
    return r
  }
  if(path==='/undo'){
    const r=await sql('UPDATE guests SET entered=NULL,operator=? WHERE id=? AND entered=? RETURNING id',operator,data.id,data.entered).first()
    if(!r) fail('状态已变更，请重新查询',409)
    return {}
  }
  if(path==='/export'){
    const {results}=await sql('SELECT * FROM guests WHERE linked IS NULL ORDER BY name,id').all()
    return {rows:results.map(r=>[r.name,r.phone,r.wx,source(r.sources),r.review?'待复核':r.entered?'已入场':'未入场',r.entered,r.entered?r.operator:'',r.review])}
  }
  if(path==='/import'){
    if(![1,2].includes(data.bit)||!Array.isArray(data.rows)||!data.rows.length||data.rows.length>1500) fail('每批 1 至 1500 行')
    const {results}=await sql('SELECT id,name,phone,wx,sources FROM guests WHERE review IS NULL').all()
    const {changed,...report}=merge(results,data.rows,data.bit)
    if(data.save===true && changed.length){
      // One atomic statement; never replace an existing check-in or overwrite a concurrent contact edit.
      await sql(`INSERT INTO guests(id,name,phone,wx,sources)
        SELECT value->>'$.id',value->>'$.name',value->>'$.phone',value->>'$.wx',value->>'$.sources'
        FROM json_each(?) WHERE true ON CONFLICT(id) DO UPDATE SET
        phone=coalesce(guests.phone,excluded.phone),wx=coalesce(guests.wx,excluded.wx),
        sources=guests.sources | excluded.sources,version=guests.version+1,
        name=CASE WHEN guests.phone<>excluded.phone OR guests.wx<>excluded.wx THEN NULL ELSE guests.name END`,
        JSON.stringify(changed)).run()
    }
    return report
  }
  fail('未知操作',404)
}

export default {async fetch(req,env){
  if(req.headers.get('Origin')!==env.ORIGIN) return new Response(null,{status:403})
  const headers={'Access-Control-Allow-Origin':env.ORIGIN,'Access-Control-Allow-Headers':'Authorization,Content-Type',
    'Access-Control-Allow-Methods':'POST,OPTIONS','Cache-Control':'no-store'}
  if(req.method==='OPTIONS') return new Response(null,{status:204,headers})
  try {return Response.json(await route(req,env),{headers})}
  catch(e){return Response.json({error:e.status?e.message:'操作未确认，请重新查询后再试'},{status:e.status||500,headers})}
}}
