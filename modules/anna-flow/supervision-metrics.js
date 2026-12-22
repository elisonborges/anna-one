'use strict';
const same=(a,b)=>String(a)===String(b);
const int=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
const defaults=Object.freeze({enabled:false,queue_limit:15,wait_minutes:30,device_minutes:5,workflow_limit:1});
function normalizePolicy(a){if(!a||typeof a.enabled!=='boolean'||!int(a.queue_limit,1,1000)||!int(a.wait_minutes,1,1440)||!int(a.device_minutes,2,1440)||!int(a.workflow_limit,1,1000))throw Object.assign(Error('Configure limites válidos.'),{status:400});return Object.fromEntries(Object.keys(defaults).map(k=>[k,a[k]]))}
const num=v=>Number.isFinite(Number(v))?Number(v):0;
const finite=v=>v!==null&&v!==undefined&&Number.isFinite(Number(v))?Number(v):null;
function elapsed(at,now){
 if(!at)return null;const a=Date.parse(at);return Number.isFinite(a)&&a<=now?Math.floor((now-a)/60000):null
}
function waitingAge(t,now){const times=[t.issuedAt,t.returnedAt,...(Array.isArray(t.transfers)?t.transfers.map(x=>x.at):[])].map(x=>Date.parse(x)).filter(x=>Number.isFinite(x)&&x<=now);return times.length?Math.floor((now-Math.max(...times))/60000):null}
function currentList(state){const s=state||{},list=Object.values(s.currents||{}).filter(Boolean);if(s.current?.destinationId&&!list.some(x=>same(x.destinationId,s.current.destinationId)))list.push(s.current);return list}
function deviceStatus(d,threshold,now=Date.now()){
 if(!d.active||d.revoked_at)return {status:'inactive',minutes:null};
 const minutes=elapsed(d.last_seen,now);
 if(minutes===null)return {status:'never',minutes:elapsed(d.created_at,now)};
 return {status:minutes>=threshold?'stale':'recent',minutes}
}
function snapshot({units=[],services=[],runtime=[],destinations=[],devices=[],workflow=[],panels=[],policies=[]},now=Date.now()){
 const pBy=new Map(policies.map(p=>[String(p.unit_id),p])),states=new Map(runtime.map(r=>[String(r.unit_id),r.state]));
 const servicesBy=new Map(services.map(s=>[String(s.id),{id:s.id,unitId:s.unit_id,name:s.name,activeService:s.active!==false,waiting:0,preferential:0,awaitingAcceptance:0,active:0,oldestWait:null,knownWait:0}]));
 const unitRows=units.map(u=>({id:u.id,name:u.name,institution:u.institution_name,waiting:0,active:0,oldestWait:null,overdueWorkflows:0}));
 const unitBy=new Map(unitRows.map(u=>[String(u.id),u])),activeDesk=new Set();let unknownWaiting=0,unknownActive=0;
 for(const u of unitRows){
  const st=states.get(String(u.id))||{};
  for(const t of (Array.isArray(st.queue)?st.queue:[])){
   u.waiting++;const s=servicesBy.get(String(t.serviceId)),age=waitingAge(t,now);
   if(age!==null)u.oldestWait=Math.max(u.oldestWait??0,age);
   if(!s||!same(s.unitId,u.id)){unknownWaiting++;continue}
   s.waiting++;if(t.priority==='preferencial')s.preferential++;if(t.centerHandoff?.requiresAcceptance&&!t.centerHandoff.accepted)s.awaitingAcceptance++;
   if(age!==null){s.knownWait++;s.oldestWait=Math.max(s.oldestWait??0,age)}
  }
  for(const t of currentList(st)){u.active++;if(t.destinationId)activeDesk.add(String(t.destinationId));const s=servicesBy.get(String(t.serviceId));if(s&&same(s.unitId,u.id))s.active++;else unknownActive++}
 }
 const desks=destinations.map(d=>{
  const busy=activeDesk.has(String(d.id)),shared=d.shared_desk_id!=null,paused=!!d.pause_until&&Date.parse(d.pause_until)>now;
  const sharedAvailable=!shared||d.shared_active===true&&(!d.starts_at||Date.parse(d.starts_at)<=now)&&(!d.ends_at||Date.parse(d.ends_at)>now);
  const elsewhere=shared&&!!d.claim_destination_id&&!same(d.claim_destination_id,d.id);
  const status=busy?'occupied':paused?'paused':!sharedAvailable?'unavailable':elsewhere?'shared_busy':'free';
  return {id:d.id,unitId:d.unit_id,name:d.name,physicalKey:shared?'shared:'+d.shared_desk_id:'destination:'+d.id,status,shared,capacity:sharedAvailable||busy||elsewhere}
 });
 const physical=new Map();
 for(const d of desks){if(!d.capacity)continue;let v=physical.get(d.physicalKey)||{occupied:false,available:false};v.occupied||=['occupied','shared_busy'].includes(d.status);v.available||=d.status==='free';physical.set(d.physicalKey,v)}
 const deviceRows=devices.map(d=>{const s=deviceStatus(d,(pBy.get(String(d.unit_id))||defaults).device_minutes,now);return {id:d.id,unitId:d.unit_id,name:d.name,kind:d.kind,lastSeen:d.last_seen||null,status:s.status,minutes:s.minutes}});
 for(const w of workflow){
  const u=unitBy.get(String(w.unit_id));if(!u)continue;
  const node=(w.definition?.nodes||[]).find(n=>same(n.serviceId,w.current_service_id));
  const age=elapsed(w.entered_at,now);if(node?.deadlineMinutes>0&&age!==null&&age>=node.deadlineMinutes)u.overdueWorkflows++;
 }
 const counts={waiting:unitRows.reduce((n,u)=>n+u.waiting,0),active:unitRows.reduce((n,u)=>n+u.active,0),logicalDesks:desks.length,physicalDesks:physical.size,occupiedPhysical:[...physical.values()].filter(x=>x.occupied).length,availablePhysical:[...physical.values()].filter(x=>x.available&&!x.occupied).length,pausedDesks:desks.filter(x=>x.status==='paused').length,recentDevices:deviceRows.filter(x=>x.status==='recent').length,staleDevices:deviceRows.filter(x=>x.status==='stale').length,unknownDevices:deviceRows.filter(x=>x.status==='never').length,panels:panels.length,panelsWithoutDevice:panels.filter(x=>!x.monitored).length,overdueWorkflows:unitRows.reduce((n,u)=>n+u.overdueWorkflows,0),unknownWaiting,unknownActive};
 return {counts,units:unitRows,services:[...servicesBy.values()],desks:desks.map(({physicalKey,capacity,...d})=>d),devices:deviceRows,asOf:new Date(now).toISOString()}
}
function candidates(view,policies,now=Date.now()){
 const map=new Map(policies.map(x=>[String(x.unit_id),x])),out=[];
 function add(unit,kind,key,value,threshold,label){
  if(value<threshold)return;out.push({unitId:unit,kind,key:String(key),value,threshold,severity:value>=threshold*2?'critical':'warning',message:label})
 }
 for(const s of view.services){const p=map.get(String(s.unitId));if(!p?.enabled)continue;add(s.unitId,'queue_limit','service:'+s.id,s.waiting,p.queue_limit,'Fila acima da meta de quantidade');if(s.oldestWait!==null)add(s.unitId,'waiting_limit','service:'+s.id,s.oldestWait,p.wait_minutes,'Espera acima da meta em minutos')}
 for(const d of view.devices){const p=map.get(String(d.unitId));if(!p?.enabled||!['stale','never'].includes(d.status)||d.minutes===null)continue;add(d.unitId,'device_contact','device:'+d.id,d.minutes,p.device_minutes,'Dispositivo sem contato recente')}
 for(const u of view.units){const p=map.get(String(u.id));if(p?.enabled)add(u.id,'workflow_deadline','unit',u.overdueWorkflows,p.workflow_limit,'Etapas de fluxo acima do prazo orientativo')}
 return out
}
function historical(row){
 return {unitId:row.unit_id??null,serviceId:row.service_id??null,issued:num(row.issued),calls:num(row.calls),recalls:num(row.recalls),finished:num(row.finished),transfers:num(row.transfers),noShows:num(row.no_shows),cancelled:num(row.cancelled),returns:num(row.returns),waitSamples:num(row.wait_samples),waitMedian:finite(row.wait_median),waitP90:finite(row.wait_p90),serviceSamples:num(row.service_samples),serviceMedian:finite(row.service_median),serviceP90:finite(row.service_p90),targetSamples:num(row.target_samples),targetMet:num(row.target_met)}
}
module.exports={defaults,normalizePolicy,elapsed,waitingAge,currentList,deviceStatus,snapshot,candidates,historical};
