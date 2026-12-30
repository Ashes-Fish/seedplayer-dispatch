const api = location.hostname==='127.0.0.1' ? '/api' : 'https://seedplayer-gate-2027.REPLACE.workers.dev'
const $=s=>document.querySelector(s)
const key='sp-gate-2027'
const desk=$('#desk'), login=$('#login'), result=$('#result'), notice=$('#notice')
const localTime=t=>t?new Date(t).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):''
let token=sessionStorage.getItem(key), admin=false, busy=false
function show(el,text='',warn=false){
  el.textContent=text
  el.classList.toggle('warn',warn)
}
function tab(id){
  for(const btn of document.querySelectorAll('[data-tab]')){
    const active=btn.dataset.tab===id
    btn.classList.toggle('active',active)
    const form=$('#'+btn.dataset.tab)
    form.hidden=!active
    form.reset()
  }
  show(result)
  show(notice)
}
function lock(){
  sessionStorage.removeItem(key)
  token=null
  admin=false
  desk.hidden=true
  login.hidden=false
  login.reset()
  tab('search')
}
async function post(path,data={}){
  const res=await fetch(api+'/'+path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token||''}`},body:JSON.stringify(data),signal:AbortSignal.timeout(15000)})
  if(res.status===401) lock()
  const body=await res.json()
  if(!res.ok) throw Error(body.error)
  return body
}
async function run(fn){
  if(busy)return
  busy=true
  show(notice,'正在处理…')
  document.querySelectorAll('button,input,textarea,select').forEach(b=>b.disabled=true)
  try{await fn();show(notice)}
  catch(e){show(notice,e instanceof TypeError || e.name==='TimeoutError'?'网络异常，结果未确认。请重新查询，勿重复放行。':e.message,true)}
  finally{
    busy=false
    document.querySelectorAll('button,input,textarea,select').forEach(b=>b.disabled=false)
  }
}
async function stats(){
  const s=await post('stats')
  admin=s.role==='admin'
  $('[data-tab=manage]').hidden=!admin
  $('#who').textContent=`${admin?'管理员':'前台'} · ${s.operator}`
  $('#stats').replaceChildren()
  for(const [label,n] of [['名单总数',s.total],['已入场',s.entered],['未入场',s.total-s.entered],['临时入场',s.walk]]){
    const cell=document.createElement('span'), num=document.createElement('b')
    num.textContent=n
    cell.append(label,num)
    $('#stats').append(cell)
  }
  login.hidden=true
  desk.hidden=false
}
function action(label,fn){
  const btn=document.createElement('button')
  btn.textContent=label
  btn.onclick=()=>run(async()=>{show(result);await fn()})
  result.append(btn)
}
async function success(r){
  tab('search')
  show(result,`核销成功 · 仅限 1 人\n${r.name} · ${r.source}\n${localTime(r.entered)}`)
  await stats()
}
function form(id,fn){
  $('#'+id).onsubmit=e=>{
    e.preventDefault()
    const data=Object.fromEntries(new FormData(e.target))
    show(result)
    run(()=>fn(data))
  }
}
form('login',async data=>{
  token=(await post('login',data)).token
  sessionStorage.setItem(key,token)
  login.reset()
  tab('search')
  await stats()
})
$('#logout').onclick=()=>run(async()=>{try{await post('logout')}finally{lock()}})
document.querySelectorAll('[data-tab]').forEach(btn=>btn.onclick=()=>tab(btn.dataset.tab))
desk.oninput=()=>{show(result);show(notice)}
form('search',async data=>{
  const {guest:r}=await post('search',data)
  if(!r)return show(result,'未查到报名。请核对另一种联系方式，或另做临时登记。',true)
  const detail=[r.name,r.phone,r.wx,r.source].filter(Boolean).join(' · ')
  if(r.entered){
    show(result,`已核销，请勿重复放行\n${detail}\n${localTime(r.entered)}`,true)
    if(admin)action('撤销本次核销',async()=>{
      if(!confirm(`确认撤销 ${r.name} 的入场记录？`))return
      await post('undo',r)
      show(result,'已撤销，请重新查询')
      await stats()
    })
  }else{
    show(result,`待核验 · 1 人\n${detail}`)
    action('确认本人入场',async()=>success(await post('enter',{id:r.id})))
  }
})
form('walk',async data=>{
  if(confirm(`确认给 ${data.name} 单独登记并放行 1 人？`))await success(await post('walk',data))
})
form('manage',async ({sheet,bit})=>{
  const [header,...lines]=sheet.replace(/\r\n?/g,'\n').trimEnd().split('\n')
  const keys=header.split('\t').map(s=>s.trim().replace(/（必填）$/,''))
  const name=keys.findIndex(k=>/^(姓名|昵称|姓名或昵称|群昵称|微信昵称|怎么称呼您)$/.test(k))
  const wx=keys.findIndex(k=>/^(微信号?|微信ID)$/i.test(k)), phone=keys.findIndex(k=>/^(手机号(码)?|手机|联系电话)$/.test(k))
  if(name<0 || (wx<0 && phone<0))throw Error('表头需要姓名或昵称，以及微信号或手机号')
  const rows=lines.map((l,i)=>{
    const a=l.split('\t')
    if(a.length>keys.length || (i<lines.length-1 && a.length!==keys.length))throw Error(`第 ${i+2} 行列数不一致，请检查换行`)
    return {name:a[name],phone:a[phone],wx:a[wx]}
  })
  const data={bit:Number(bit),rows}
  const report=(r,prefix)=>show(result,`${prefix} · 新增 ${r.added}，合并 ${r.merged}，跳过 ${r.review.length}\n`+
    r.review.map(v=>`第 ${v.line} 行：${v.reason}`).join('\n'),!!r.review.length)
  const preview=await post('import',data)
  report(preview,'预览')
  if(preview.added+preview.merged)action('确认导入有效记录',async()=>{
    report(await post('import',{...data,save:true}),'已导入')
    $('#manage').reset()
    await stats()
  })
})
$('#download').onclick=()=>run(async()=>{
  const {rows}=await post('export')
  const cell=v=>{
    let s=String(v??'')
    if(/^\s*[=+@-]/.test(s))s="'"+s
    return '"'+s.replaceAll('"','""')+'"'
  }
  const csv=['昵称,手机号,微信号,来源,状态,入场时间（北京时间）,核销人',...rows.map(r=>{
    r[5]=localTime(r[5])
    return r.map(cell).join(',')
  })].join('\r\n')
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}))
  link.download='SeedPlayer-游客入场清单.csv'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),30000)
})
tab('search')
if(token)run(stats)
setInterval(()=>{if(!busy && !desk.hidden && !document.hidden)stats().catch(()=>{$('#stats').textContent='统计暂不可用'})},30000)
