'use strict';
const crypto=require('node:crypto'),auth=require('./auth-api'),central=require('./central-auth'),device=require('./device-api'),tenant=require('./tenant-api'),journey=require('./journey-events'),coverage=require('./coverage-api'),supervision=require('./supervision-api');
const fail=(status,message)=>{throw Object.assign(Error(message),{status})},same=(a,b)=>String(a)===String(b),uuid=x=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(x||'')),id=x=>/^\d+$/.test(String(x||''))&&Number.isSafeInteger(Number(x))&&Number(x)>0;
const defaults={enabled:false,batch_limit:10};
const code=x=>'C-'+String(x).replace(/-/g,'').toUpperCase();
const eligible=s=>s&&s.name_mode!=='required'&&s.document_mode!=='required';
function canUse(s,priority){return eligible(s)&&['normal','preferencial'].includes(priority)&&(priority==='normal'||s.priority_enabled===true)}
function localTime(g,value,now=new Date(),manual=false){
 if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value))fail(400,'Horário local inválido.');
 const t=new Date(value);if(!Number.isFinite(+t)||t.toISOString()!==value||t<new Date(g.allocated_at)||t>new Date(g.expires_at)||t>now)fail(409,'Emissão fora da validade da reserva.');
 if(!manual&&now>new Date(g.reconcile_until))fail(409,'Prazo de sincronização encerrado. Consulte a administração.');
 return t;
}
async function read(req){let s='';for await(const c of req){s+=c;if(s.length>100000)fail(413,'Dados excessivos.')}try{return JSON.parse(s)}catch{fail(400,'JSON inválido.')}}
async function tx(pool,fn){const db=await pool.connect();try{await db.query('BEGIN');const r=await fn(db);await db.query('COMMIT');return r}catch(e){await db.query('ROLLBACK').catch(()=>{});throw e}finally{db.release()}}
async function policy(db,unit,lock=false){return (await db.query('SELECT enabled,batch_limit FROM flow_contingency_policies WHERE unit_id=$1'+(lock?' FOR UPDATE':''),[unit])).rows[0]||defaults}
async function scope(db,unit){const q=await db.query('SELECT u.id,u.client_id,u.name,c.name AS institution_name FROM flow_client_units u JOIN flow_clients c ON c.id=u.client_id WHERE u.id=$1 AND u.active AND c.active',[unit]);if(!q.rowCount)fail(403,'Unidade inativa.');return q.rows[0]}
async function services(db,unit){return (await db.query("SELECT s.id,s.name,s.priority_enabled,COALESCE(r.name_mode,'off') AS name_mode,COALESCE(r.document_mode,'off') AS document_mode FROM flow_client_services s LEFT JOIN flow_reception_policies r ON r.service_id=s.id WHERE s.unit_id=$1 AND s.active ORDER BY s.name",[unit])).rows}
async function runtime(db,unit){await db.query('INSERT INTO flow_client_runtime(unit_id) VALUES($1) ON CONFLICT DO NOTHING',[unit]);const r=(await db.query('SELECT revision,state FROM flow_client_runtime WHERE unit_id=$1 FOR UPDATE',[unit])).rows[0];const state=tenant.migrate(r.state);if(!Array.isArray(state.noShows))state.noShows=[];return state}
function audit(db,s,action,details){return db.query('INSERT INTO flow_admin_audit(action,client_id,unit_id,details) VALUES($1,$2,$3,$4::jsonb)',['contingency_'+action,s.client_id,s.id,JSON.stringify(details)])}
function publicGrant(g){return {id:g.id,batch_id:g.batch_id,service_id:g.service_id,service_name:g.service_name,ordinal:g.ordinal,priority:g.priority,allocated_at:g.allocated_at,expires_at:g.expires_at,reconcile_until:g.reconcile_until,status:g.manual_issued_at?'manual_closed':g.status,official_code:g.official_code,local_issued_at:g.manual_issued_at||g.local_issued_at,code:code(g.id)}}
const grantSQL='SELECT g.*,s.name AS service_name FROM flow_contingency_grants g JOIN flow_client_services s ON s.id=g.service_id';
async function settle(db,s,g,a,actor,manual=false){
 if(g.status==='synced'){if(a.action!=='sync')fail(409,'Já sincronizada; não pode descartar.');if(new Date(g.local_issued_at).toISOString()!==a.issuedAt)fail(409,'Horário divergente da emissão já reconciliada.');return {...publicGrant(g),replayed:true}}
 if(g.status==='discarded'){if(g.manual_issued_at){if(['sync','manual_closed'].includes(a.action)&&new Date(g.manual_issued_at).toISOString()===a.issuedAt)return {...publicGrant(g),replayed:true};fail(409,'Reserva concluída manualmente, sem fila eletrônica. Horário divergente ou ação inválida.')}if(a.action==='discard')return {...publicGrant(g),replayed:true};fail(409,'Reserva descartada. Encaminhe o comprovante à administração.')}
 if(a.action==='manual_closed'&&manual){
  const time=localTime(g,a.issuedAt,new Date(),true);
  const r=(await db.query("UPDATE flow_contingency_grants SET status='discarded',manual_issued_at=$2,resolved_at=now() WHERE id=$1 RETURNING *",[g.id,time])).rows[0];await audit(db,s,'manual_closed',{grantId:g.id,actor,reason:a.reason});return publicGrant({...g,...r})
 }
 if(a.action==='discard'){
  const r=(await db.query("UPDATE flow_contingency_grants SET status='discarded',resolved_at=now() WHERE id=$1 RETURNING *",[g.id])).rows[0];await audit(db,s,'discard',{grantId:g.id,actor,reason:manual?a.reason:'reserva não utilizada'});return publicGrant({...g,...r})
 }
 if(a.action!=='sync')fail(400,'Ação inválida.');
 const issuedAt=localTime(g,a.issuedAt,new Date(),manual);
 if(!manual&&!(await policy(db,s.id,true)).enabled)fail(409,'Contingência desativada. Administração deve revisar.');
 const state=await runtime(db,s.id),ss=await services(db,s.id);
 if(coverage.normalized(state.coverageOptions).enabled||!canUse(ss.find(x=>same(x.id,g.service_id)),g.priority))fail(409,'Serviço, identificação, prioridade ou convênio mudou. Administração deve resolver presencialmente.');
 // Queue order and date are authoritative at reconciliation, never backdated.
 const issued=await tenant.issueTicket(db,{state,unit:s.id,scope:s,services:ss,user:null,a:{serviceId:Number(g.service_id),priority:g.priority}});
 await journey.record(db,s,'issue',issued.eventTicket,issued.result,null);
 const q=(await db.query("UPDATE flow_contingency_grants SET status='synced',local_issued_at=$2,resolved_at=now(),journey_id=$3,official_code=$4 WHERE id=$1 RETURNING *",[g.id,issuedAt,issued.eventTicket.journeyId,issued.result.code])).rows[0];
 await db.query('UPDATE flow_client_runtime SET state=$2::jsonb,revision=revision+1,updated_at=now() WHERE unit_id=$1',[s.id,JSON.stringify(state)]);
 await audit(db,s,'sync',{grantId:g.id,journeyId:issued.eventTicket.journeyId,actor,manual,reason:manual?a.reason:undefined,officialCode:issued.result.code});
 return publicGrant({...g,...q});
}
async function deviceEndpoint(req,res,{pool,send}){
 try{
 const d=await device.device(req,pool);if(!d||!['recepcao','totem'].includes(d.kind))fail(403,'Equipamento de emissão vinculado necessário.');
 const unit=d.unit_id,s=await scope(pool,unit);
 if(req.method==='GET'){
  const p=await policy(pool,unit),allowed=(await pool.query("SELECT flow_feature_allowed($1,'contingency') AS allowed",[unit])).rows[0]?.allowed===true,r=(await pool.query("SELECT state->'coverageOptions' AS options FROM flow_client_runtime WHERE unit_id=$1",[unit])).rows[0];
  const ss=coverage.normalized(r?.options).enabled?[]:(await services(pool,unit)).filter(eligible);
  return send(res,200,{deviceId:d.id,unitName:s.name,institution:s.institution_name,policy:{...p,enabled:p.enabled&&allowed},services:ss.map(x=>({id:x.id,name:x.name,priority_enabled:x.priority_enabled}))})
 }
 if(req.method!=='POST')fail(405,'Método inválido.');
 const a=await read(req);
 const result=await tx(pool,async db=>{
  // Serialize provision/sync/discard for this device, recheck revocation in transaction.
  if(!(await db.query('SELECT id FROM flow_devices WHERE id=$1 AND unit_id=$2 AND active AND revoked_at IS NULL FOR UPDATE',[d.id,unit])).rowCount)fail(403,'Equipamento revogado.');
  if(a.action==='allocate'){
   if(!uuid(a.batchId)||!id(a.serviceId)||!Number.isInteger(a.count)||a.count<1||a.count>20||!['normal','preferencial'].includes(a.priority))fail(400,'Reserva inválida.');
   const prior=(await db.query(grantSQL+' WHERE g.device_id=$1 AND g.batch_id=$2 ORDER BY g.ordinal',[d.id,a.batchId])).rows;
   if(prior.length){if(prior.length!==a.count||!prior.every(x=>same(x.service_id,a.serviceId)&&x.priority===a.priority))fail(409,'Lote já existe com parâmetros diferentes.');return {grants:prior.map(publicGrant)}}
   const p=await policy(db,unit,true);if(!p.enabled||a.count>p.batch_limit)fail(403,'Contingência desativada ou limite excedido.');
   if((await db.query("SELECT 1 FROM flow_contingency_grants WHERE device_id=$1 AND status='reserved' LIMIT 1",[d.id])).rowCount)fail(409,'Existe lote pendente. Recupere o navegador original ou solicite revisão administrativa.');
   const state=await runtime(db,unit),ss=await services(db,unit),svc=ss.find(x=>same(x.id,a.serviceId));
   if(coverage.normalized(state.coverageOptions).enabled||!canUse(svc,a.priority))fail(409,'Serviço não elegível para contingência sem identificação ou convênio.');
   const q=await db.query("INSERT INTO flow_contingency_grants(batch_id,device_id,unit_id,service_id,priority,ordinal,expires_at,reconcile_until) SELECT $1,$2,$3,$4,$5,n,now()+interval '2 hours',now()+interval '26 hours' FROM generate_series(1,$6::integer) n RETURNING *",[a.batchId,d.id,unit,a.serviceId,a.priority,a.count]);
   await audit(db,s,'allocate',{batchId:a.batchId,deviceId:d.id,count:a.count,serviceId:a.serviceId,priority:a.priority});
   return {grants:q.rows.map(x=>publicGrant({...x,service_name:svc.name}))}
  }
  if(!uuid(a.grantId))fail(400,'Reserva inválida.');
  const q=await db.query(grantSQL+' WHERE g.id=$1 AND g.device_id=$2 AND g.unit_id=$3 FOR UPDATE OF g',[a.grantId,d.id,unit]);
  if(!q.rowCount)fail(404,'Reserva não pertence ao equipamento.');
  return {grant:await settle(db,s,q.rows[0],a,'device:'+d.id)}
 });return send(res,200,result)
 }catch(e){if(e.code==='P1530')return send(res,403,{error:'Recurso não disponibilizado pelo Master para esta unidade.'});return send(res,e.status||503,{error:e.status?e.message:'Contingência indisponível. Preserve os comprovantes e tente novamente.'})}
}
function checksum(data){return crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex')}
async function configSnapshot(db,s){
 const [ss,ds,rt,p]=await Promise.all([db.query('SELECT id,name,active,priority_enabled FROM flow_client_services WHERE unit_id=$1 ORDER BY id',[s.id]),db.query('SELECT id,name,active FROM flow_client_destinations WHERE unit_id=$1 ORDER BY id',[s.id]),db.query("SELECT revision,state->'ticketSettings' AS settings FROM flow_client_runtime WHERE unit_id=$1",[s.id]),policy(db,s.id)]);
 const r=rt.rows[0],t=r?.settings||{};
 // Explicit allowlist: never copy runtime state, credentials, tickets, tokens or identity.
 return {format:'anna-flow-config-v1',unitId:String(s.id),clientId:String(s.client_id),services:ss.rows,destinations:ds.rows,ticketSettings:{timezone:tenant.timezones.includes(t.timezone)?t.timezone:'America/Fortaleza',startNumber:Number.isSafeInteger(t.startNumber)?t.startNumber:1,openingTime:/^\d\d:\d\d$/.test(t.openingTime||'')?t.openingTime:'',paperWidth:['58','80','a4'].includes(t.paperWidth)?t.paperWidth:'58'},contingency:p,runtimeRevision:String(r?.revision||0)}
}
function compareBackup(snapshot,backup){if(!backup||!backup.data||typeof backup.sha256!=='string'||checksum(backup.data)!==backup.sha256)fail(400,'Arquivo inválido ou alterado.');const b=backup.data;if(b.format!==snapshot.format||!same(b.unitId,snapshot.unitId)||!same(b.clientId,snapshot.clientId))fail(403,'Cópia de outra unidade ou formato incompatível.');return ['services','destinations','ticketSettings','contingency','runtimeRevision'].map(k=>({section:k,equal:JSON.stringify(b[k])===JSON.stringify(snapshot[k])}))}
async function adminEndpoint(req,res,{pool,send}){
 try{
 const u=await auth.session(req,pool)||await auth.adminPageSession(req,pool),m=u?null:await central.session(req,pool);
 if(u?.role!=='admin'&&!m)fail(403,'Administrador institucional ou Master necessário.');
 const actor=u?{kind:'institution',user:u,ref:'user:'+u.id}:{kind:'master',ref:'master:'+m.id};
 const url=new URL(req.url,'http://localhost');if(url.searchParams.has('center')||url.searchParams.has('organ'))fail(400,'Selecione somente uma instituição.');
 const sc=await supervision.resolveScope(pool,actor,url),unit=url.searchParams.get('unit');
 if(!unit&&req.method==='GET')return send(res,200,{actor:actor.kind,clients:sc.clients,units:sc.units});
 if(!id(unit)||sc.selected.length!==1||!same(sc.selected[0].id,unit))fail(403,'Selecione unidade autorizada.');
 const s=await scope(pool,unit);
 if(req.method==='GET'){
  const p=await policy(pool,unit),q=await pool.query(grantSQL+" WHERE g.unit_id=$1 AND (g.status='reserved' OR g.resolved_at>now()-interval '7 days') ORDER BY (g.status='reserved') DESC,g.allocated_at DESC,g.ordinal LIMIT 500",[unit]);
  return send(res,200,{policy:p,grants:q.rows.map(publicGrant)})
 }
 if(req.method!=='POST')fail(405,'Método inválido.');
 const a=await read(req),result=await tx(pool,async db=>{
  const checked=await supervision.resolveScope(db,actor,url);if(!checked.selected.some(x=>same(x.id,unit)))fail(403,'Unidade não autorizada.');
  if(a.action==='policy'){
   if(typeof a.enabled!=='boolean'||!Number.isInteger(a.batch_limit)||a.batch_limit<1||a.batch_limit>20)fail(400,'Política inválida.');
   await db.query('INSERT INTO flow_contingency_policies(unit_id,enabled,batch_limit) VALUES($1,$2,$3) ON CONFLICT(unit_id) DO UPDATE SET enabled=EXCLUDED.enabled,batch_limit=EXCLUDED.batch_limit,updated_at=now()',[unit,a.enabled,a.batch_limit]);await audit(db,s,'policy',{actor:actor.ref,enabled:a.enabled,batchLimit:a.batch_limit});return {saved:true}
  }
  if(a.action==='backup'||a.action==='compare'){
   const data=await configSnapshot(db,s);
   if(a.action==='backup'){await audit(db,s,'backup',{actor:actor.ref});return {data,sha256:checksum(data)}}
   const comparison=compareBackup(data,a.backup);await audit(db,s,'compare',{actor:actor.ref,comparison});return {comparison}
  }
  if(!uuid(a.grantId)||!['sync','discard','manual_closed'].includes(a.action)||typeof a.reason!=='string'||a.reason.trim().length<5||a.reason.length>180)fail(400,'Informe reserva e justificativa (5 a 180 caracteres, sem dados pessoais).');
  const q=await db.query(grantSQL+' WHERE g.id=$1 AND g.unit_id=$2 FOR UPDATE OF g',[a.grantId,unit]);if(!q.rowCount)fail(404,'Reserva não encontrada.');
  return {grant:await settle(db,s,q.rows[0],a,actor.ref,true)}
 });return send(res,200,result)
 }catch(e){if(e.code==='P1530')return send(res,403,{error:'Recurso não disponibilizado pelo Master para esta unidade.'});return send(res,e.status||503,{error:e.status?e.message:'Operação de continuidade indisponível.'})}
}
module.exports={deviceEndpoint,adminEndpoint,code,canUse,localTime,checksum,compareBackup,settle};
