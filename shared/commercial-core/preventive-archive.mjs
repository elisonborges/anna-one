// Optional legacy-compatible group validator. Only call with records after existing archive clean()/id checks.
export function verifyPreventiveArchive(records,require){
 const day=x=>typeof x==='string'&&/^20\d\d-\d\d-\d\d$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
 const int=(x,a,b)=>Number.isSafeInteger(x)&&x>=a&&x<=b,nullable=(x,f)=>x===null||f(x),plus=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10),vm=new Set(records.vehicles.map(v=>v.id)),plans=new Map();
 const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(x);
 const keys='action,active,category,completed_day,completed_km,created_at,due_day,due_km,id,interval_days,interval_km,plan_id,reminder_enabled,revision,vehicle_id';
 const ids=new Set();
 for(const p of records.preventive||[]){
  require(Object.keys(p).sort().join(',')===keys&&uuid(p.id)&&!ids.has(p.id)&&uuid(p.plan_id)&&vm.has(p.vehicle_id)&&int(p.revision,1,100)&&['create','edit','complete','toggle'].includes(p.action)&&['oil','filters','tires','brakes','general','other'].includes(p.category)&&Number.isFinite(Date.parse(p.created_at)));
  require(nullable(p.due_day,day)&&nullable(p.due_km,x=>int(x,0,3000000))&&(p.due_day!==null||p.due_km!==null)&&nullable(p.interval_days,x=>int(x,1,730))&&nullable(p.interval_km,x=>int(x,1,100000))&&(p.interval_days===null||p.due_day!==null)&&(p.interval_km===null||p.due_km!==null)&&typeof p.active==='boolean'&&typeof p.reminder_enabled==='boolean');
  require(p.action==='complete'?(day(p.completed_day)&&int(p.completed_km,0,3000000)):(p.completed_day===null&&p.completed_km===null));
  ids.add(p.id);if(!plans.has(p.plan_id))plans.set(p.plan_id,[]);plans.get(p.plan_id).push(p);
 }
 require(plans.size<=100);
 for(const [id,arr] of plans){
  arr.sort((a,b)=>a.revision-b.revision);let prev;
  for(const p of arr){
   if(!prev)require(p.revision===1&&p.action==='create'&&p.id===id&&p.active);
   else{
    require(p.revision===prev.revision+1&&p.action!=='create'&&p.id!==id&&p.vehicle_id===prev.vehicle_id);
    if(p.action==='edit')require(p.active===prev.active);
    if(p.action==='toggle'){
     require(p.active!==prev.active&&(prev.action!=='complete'||prev.interval_days!==null||prev.interval_km!==null));
     for(const k of ['category','due_day','due_km','interval_days','interval_km','reminder_enabled'])require(p[k]===prev[k]);
    }
    if(p.action==='complete'){
     const recurring=prev.interval_days!==null||prev.interval_km!==null;
     require(prev.active&&p.active===recurring);
     for(const k of ['category','interval_days','interval_km','reminder_enabled'])require(p[k]===prev[k]);
     require(p.due_day===(recurring?(prev.interval_days===null?null:plus(p.completed_day,prev.interval_days)):prev.due_day)&&p.due_km===(recurring?(prev.interval_km===null?null:p.completed_km+prev.interval_km):prev.due_km));
    }
   }
   prev=p;
  }
 }
}
