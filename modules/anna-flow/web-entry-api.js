'use strict';
const crypto=require('node:crypto'),auth=require('./auth-api'),digital=require('./digital-ticket-api'),tenant=require('./tenant-api'),journey=require('./journey-events'),coverage=require('./coverage-api');
const pattern=/^[A-Za-z0-9_-]{43}$/,hash=digital.hash;
const defaults=Object.freeze({enabled:false,mode:'onsite',service_ids:[],weekdays:[1,2,3,4,5],opens_at:'08:00',closes_at:'17:00',daily_limit:100,device_limit:1,waiting_limit:100,onsite_minutes:5,remote_days:30});
const fail=(status,message)=>{throw Object.assign(Error(message),{status})},same=(a,b)=>String(a)===String(b),validId=x=>/^\d+$/.test(String(x??''))&&Number.isSafeInteger(Number(x))&&Number(x)>0;
const noEntry='QR da unidade inválido, vencido ou desativado. Procure a recepção ou o totem.';
const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const clock=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
function normalizePolicy(a){
 if(!a||typeof a.enabled!=='boolean'||!['onsite','remote'].includes(a.mode)||!Array.isArray(a.service_ids)||a.service_ids.length>100||a.service_ids.some(x=>!validId(x))||!Array.isArray(a.weekdays)||!a.weekdays.length||a.weekdays.some(x=>!int(x,1,7))||!clock.test(a.opens_at||'')||!clock.test(a.closes_at||'')||a.opens_at>=a.closes_at||!int(a.daily_limit,1,1000)||!int(a.device_limit,1,5)||!int(a.waiting_limit,1,1000)||!int(a.onsite_minutes,2,30)||!int(a.remote_days,1,30)||a.enabled&&!a.service_ids.length)fail(400,'Política inválida. Confira serviços, dias, horários e limites.');
 return {enabled:a.enabled,mode:a.mode,service_ids:[...new Set(a.service_ids.map(Number))],weekdays:[...new Set(a.weekdays)].sort(),opens_at:a.opens_at,closes_at:a.closes_at,daily_limit:a.daily_limit,device_limit:a.device_limit,waiting_limit:a.waiting_limit,onsite_minutes:a.onsite_minutes,remote_days:a.remote_days}
}
function localWindow(p,state,now=new Date()){
 const zone=tenant.timezones.includes(state?.ticketSettings?.timezone)?state.ticketSettings.timezone:'America/Fortaleza';
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:zone,weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now).map(x=>[x.type,x.value]));
 const day=tenant.ticketDay(now,zone),weekday=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].indexOf(parts.weekday)+1,time=parts.hour+':'+parts.minute;
 const open=p.weekdays.map(Number).includes(weekday)&&time>=p.opens_at.slice(0,5)&&time<p.closes_at.slice(0,5);
 return {open,day,zone,time};
}
function derivedToken(unit,request,device,secret=process.env.FLOW_WEB_ENTRY_KEY||process.env.FLOW_ADMIN_TOKEN){
 if(typeof secret!=='string'||secret.length<24)fail(503,'Emissão digital temporariamente indisponível.');
 return crypto.createHmac('sha256',secret).update(JSON.stringify(['anna-flow-web-v1',String(unit),request,device])).digest('base64url')
}
async function read(req,limit=4096){let s='';for await(const c of req){s+=c;if(s.length>limit)fail(413,'Solicitação muito grande')}try{return JSON.parse(s)}catch{fail(400,'JSON inválido')}}
async function policy(db,unit,lock=false,raw=false){const q=await db.query('SELECT enabled,mode,service_ids,weekdays,opens_at,closes_at,daily_limit,device_limit,waiting_limit,onsite_minutes,remote_days FROM flow_web_entry_policies WHERE unit_id=$1'+(raw?'':" AND flow_feature_allowed(unit_id,'web_entry')")+(lock?' FOR SHARE':''),[unit]);return q.rows?.[0]||defaults}
const activeServices=`SELECT s.id,s.name,s.priority_enabled,COALESCE(r.name_mode,'off') AS name_mode,COALESCE(r.document_mode,'off') AS document_mode
 FROM flow_client_services s LEFT JOIN flow_reception_policies r ON r.service_id=s.id
 WHERE s.unit_id=$1 AND s.active AND s.id=ANY($2::bigint[]) ORDER BY s.name,s.id`;
function eligible(rows){return rows.filter(s=>s.name_mode!=='required'&&s.document_mode!=='required')}
async function scopedCode(db,digest,lock=false){
 // Resolve opaque QR to exactly one unit. Lock policy first and recheck code under lock.
 const first=await db.query('SELECT unit_id FROM flow_web_entry_codes WHERE token_hash=$1',[digest]);
 if(!first.rowCount)fail(404,noEntry);
 const unit=first.rows[0].unit_id,p=await policy(db,unit,lock);
 if(!p.enabled)fail(404,noEntry);
 const code=await db.query(`SELECT q.unit_id,q.mode,q.expires_at,u.id,u.client_id,u.name,c.name AS institution_name
 FROM flow_web_entry_codes q JOIN flow_client_units u ON u.id=q.unit_id JOIN flow_clients c ON c.id=u.client_id
 WHERE q.token_hash=$1 AND q.unit_id=$2 AND q.revoked_at IS NULL AND q.expires_at>now() AND u.active AND c.active`+(lock?' FOR SHARE OF q,u,c':''),[digest,unit]);
 if(!code.rowCount||code.rows[0].mode!==p.mode)fail(404,noEntry);
 return {unit,scope:code.rows[0],p}
}
const allowAddr=digital.limiter(4096,600,60000),allowCatalog=digital.limiter(4096,180,60000),allowIssue=digital.limiter(4096,60,60000),allowRecover=digital.limiter(8192,15,60000);
const requestHashOf=request=>hash(JSON.stringify(['request-v1',request]));
const deviceHashOf=(unit,device)=>hash(JSON.stringify(['device-v1',String(unit),device]));
const replayFields='w.unit_id,w.device_hash,w.journey_id,t.code,t.priority,t.token_hash,t.expires_at,t.revoked_at,t.created_at';
function replay(e,request,device){
 if(!same(e.device_hash,deviceHashOf(e.unit_id,device)))fail(404,'Solicitação não encontrada.');
 const token=derivedToken(e.unit_id,request,device);
 const live=!e.revoked_at&&new Date(e.expires_at)>new Date()&&e.token_hash===hash(token);
 return {code:e.code,priority:e.priority,issuedAt:e.created_at,alreadyIssued:true,digitalTicket:live?{token,expiresAt:e.expires_at}:null}
}
async function publicEndpoint(req,res,{pool,send}){
 try{
 if(req.method!=='POST')fail(405,'Use a página de entrada da unidade.');
 if(!allowAddr(req.socket?.remoteAddress||'unknown'))fail(429,'Muitas solicitações. Aguarde um minuto.');
 const a=await read(req,2048);
 if(a?.action==='recover'){
  if(!pattern.test(String(a.requestId||''))||!pattern.test(String(a.deviceId||'')))fail(404,'Solicitação não encontrada.');
  const digest=requestHashOf(a.requestId);if(!allowRecover(digest))fail(429,'Muitas consultas. Aguarde um minuto.');
  const q=await pool.query('SELECT '+replayFields+' FROM flow_web_entry_requests w JOIN flow_digital_tickets t ON t.journey_id=w.journey_id WHERE w.request_hash=$1 AND w.created_at>now()-interval \'2 days\'',[digest]);
  if(!q.rowCount)fail(404,'Solicitação não encontrada.');
  return send(res,200,replay(q.rows[0],a.requestId,a.deviceId))
 }
 if(!a||!['catalog','issue'].includes(a.action)||typeof a.entryToken!=='string'||!pattern.test(a.entryToken))fail(404,noEntry);
 const digest=hash(a.entryToken);
 if(!(a.action==='issue'?allowIssue:allowCatalog)(digest))fail(429,'Muitas solicitações. Aguarde um minuto.');
 if(a.action==='catalog'){
  const {unit,scope,p}=await scopedCode(pool,digest);
  const [services,rt,dp]=await Promise.all([pool.query(activeServices,[unit,p.service_ids]),pool.query('SELECT state FROM flow_client_runtime WHERE unit_id=$1',[unit]),digital.policy(pool,unit)]);
  const state=rt.rows[0]?.state||{},w=localWindow(p,state),rows=eligible(services.rows);let open=w.open&&dp.enabled&&rows.length>0&&(state.queue||[]).length<p.waiting_limit;
  if(open){const counts=await pool.query('SELECT count(*)::int AS total FROM flow_web_entry_requests WHERE unit_id=$1 AND entry_day=$2::date',[unit,w.day]);open=counts.rows[0].total<p.daily_limit}
  return send(res,200,{institution:scope.institution_name,unit:scope.name,mode:p.mode,expiresAt:scope.expires_at,open,opensAt:p.opens_at.slice(0,5),closesAt:p.closes_at.slice(0,5),weekdays:p.weekdays,timezone:w.zone,services:rows.map(s=>({id:s.id,name:s.name,priorityEnabled:s.priority_enabled===true})),coverage:coverage.normalized(state.coverageOptions)})
 }
 if(!pattern.test(String(a.requestId||''))||!pattern.test(String(a.deviceId||''))||!validId(a.serviceId)||!['normal','preferencial'].includes(a.priority))fail(400,'Selecione serviço e prioridade válidos.');
 const db=await pool.connect();
 try{
 await db.query('BEGIN');
 const {unit,scope,p}=await scopedCode(db,digest,true);
 if(p.mode==='onsite'&&a.present!==true)fail(400,'Confirme que está na unidade para emitir.');
 const requestHash=requestHashOf(a.requestId),deviceHash=deviceHashOf(unit,a.deviceId);
 // The same unit runtime row is locked by the authenticated/totem issuance path.
 await db.query('INSERT INTO flow_client_runtime(unit_id) VALUES($1) ON CONFLICT DO NOTHING',[unit]);
 const rt=await db.query('SELECT revision,state FROM flow_client_runtime WHERE unit_id=$1 FOR UPDATE',[unit]);
 const state=tenant.migrate(rt.rows[0].state);if(!Array.isArray(state.noShows))state.noShows=[];
 const existing=await db.query(`SELECT w.unit_id,w.device_hash,w.journey_id,t.code,t.priority,t.token_hash,t.expires_at,t.revoked_at,t.created_at FROM flow_web_entry_requests w
 JOIN flow_digital_tickets t ON t.journey_id=w.journey_id WHERE w.unit_id=$1 AND w.request_hash=$2`,[unit,requestHash]);
 if(existing.rowCount){
  const e=existing.rows[0];if(!same(e.device_hash,deviceHash))fail(409,'Solicitação já processada.');
  const result=replay(e,a.requestId,a.deviceId);await db.query('COMMIT');return send(res,200,result)
 }
 const now=new Date();if(new Date(scope.expires_at)<=now)fail(404,noEntry);const w=localWindow(p,state,now);
 if(!w.open)fail(409,'Emissão web fora do horário configurado. Procure a recepção.');
 if((state.queue||[]).length>=p.waiting_limit)fail(409,'Limite de espera atingido. Procure a recepção.');
 const counts=await db.query('SELECT count(*)::int AS total,count(*) FILTER(WHERE device_hash=$3)::int AS device_count FROM flow_web_entry_requests WHERE unit_id=$1 AND entry_day=$2::date',[unit,w.day,deviceHash]);
 if(counts.rows[0].total>=p.daily_limit)fail(409,'Limite diário de senhas web atingido. Procure a recepção.');
 if(counts.rows[0].device_count>=p.device_limit)fail(409,'Limite diário deste navegador atingido. Se precisar de outro atendimento, procure a recepção.');
 // Revalidate the current service, priority and policy under the same transaction.
 const services=eligible((await db.query(activeServices,[unit,p.service_ids])).rows),service=services.find(x=>same(x.id,a.serviceId));
 if(!service)fail(403,'Este serviço exige atendimento presencial ou não está autorizado pelo QR.');
 if(a.priority==='preferencial'&&service.priority_enabled!==true)fail(400,'Prioridade indisponível neste serviço.');
 const options=coverage.normalized(state.coverageOptions);if(options.enabled&&!(a.paymentType==='particular'&&options.allowPrivate)&&!(a.paymentType==='convenio'&&typeof a.providerName==='string'&&options.providers.includes(a.providerName)))fail(400,'Selecione Particular ou um convênio autorizado.');
 if(!(await digital.policy(db,unit,true)).enabled)fail(409,'Senha digital desativada. Emita presencialmente.');
 const token=derivedToken(unit,a.requestId,a.deviceId);
 const issued=await tenant.issueTicket(db,{state,unit,scope,services,user:null,a:{serviceId:Number(a.serviceId),priority:a.priority,paymentType:a.paymentType,providerName:a.providerName},digitalToken:token,issuedAt:now});
 if(!issued.digitalReceipt)fail(409,'Senha digital indisponível. Emita presencialmente.');
 await journey.record(db,scope,'issue',issued.eventTicket,issued.result,null);
 await db.query('INSERT INTO flow_web_entry_requests(unit_id,request_hash,device_hash,entry_day,journey_id,service_id,priority) VALUES($1,$2,$3,$4,$5,$6,$7)',[unit,requestHash,deviceHash,w.day,issued.eventTicket.journeyId,service.id,a.priority]);
 await db.query('UPDATE flow_client_runtime SET state=$2::jsonb,revision=revision+1,updated_at=now() WHERE unit_id=$1',[unit,JSON.stringify(state)]);
 await db.query('INSERT INTO flow_admin_audit(action,client_id,unit_id,details) VALUES($1,$2,$3,$4::jsonb)',['web_entry_issue',scope.client_id,unit,JSON.stringify({journeyId:issued.eventTicket.journeyId,code:issued.result.code,serviceId:service.id,priority:a.priority})]);
 await db.query('COMMIT');
 return send(res,201,{code:issued.result.code,priority:a.priority,issuedAt:issued.result.issuedAt,alreadyIssued:false,digitalTicket:{token:issued.digitalReceipt.token,expiresAt:issued.digitalReceipt.expiresAt}})
 }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e}finally{db.release()}
 }catch(e){if(e.code==='P1530')return send(res,403,{error:'Recurso não disponibilizado pelo Master para esta unidade.'});return send(res,e.status||(e.code==='23505'?409:503),{error:e.status?e.message:e.code==='23505'?'Solicitação já processada. Verifique sua senha.':'Não foi possível emitir. Consulte a recepção se o problema persistir.'})}
}
async function settings(req,res,{pool,send}){
 try{
 const user=await auth.session(req,pool)||await auth.adminPageSession(req,pool);
 if(!user||user.role!=='admin')fail(403,'Administrador institucional necessário.');
 const unit=new URL(req.url,'http://localhost').searchParams.get('unit');
 if(!unit&&req.method==='GET'){
  const q=await pool.query('SELECT un.id,un.name FROM flow_user_units a JOIN flow_client_units un ON un.id=a.unit_id AND un.client_id=a.client_id JOIN flow_clients c ON c.id=un.client_id WHERE a.user_id=$1 AND a.client_id=$2 AND un.active AND c.active ORDER BY un.name',[user.id,user.client_id]);return send(res,200,{units:q.rows})
 }
 if(!validId(unit))fail(400,'Unidade inválida.');
 const scope=async db=>db.query('SELECT 1 FROM flow_user_units a JOIN flow_client_units un ON un.id=a.unit_id AND un.client_id=a.client_id JOIN flow_clients c ON c.id=un.client_id WHERE a.user_id=$1 AND a.client_id=$2 AND a.unit_id=$3 AND un.active AND c.active',[user.id,user.client_id,unit]);
 if(!(await scope(pool)).rowCount)fail(403,'Unidade não autorizada.');
 if(req.method==='GET'){
  const [p,services,q,dp]=await Promise.all([policy(pool,unit,false,true),pool.query("SELECT s.id,s.name,COALESCE(r.name_mode,'off') AS name_mode,COALESCE(r.document_mode,'off') AS document_mode FROM flow_client_services s LEFT JOIN flow_reception_policies r ON r.service_id=s.id WHERE s.unit_id=$1 AND s.active ORDER BY s.name",[unit]),pool.query('SELECT mode,expires_at FROM flow_web_entry_codes WHERE unit_id=$1 AND revoked_at IS NULL AND expires_at>now()',[unit]),digital.policy(pool,unit)]);
  return send(res,200,{policy:p,services:eligible(services.rows).map(s=>({id:s.id,name:s.name})),activeCode:q.rows[0]||null,digitalEnabled:dp.enabled})
 }
 if(req.method!=='POST')fail(405,'Método inválido.');
 const a=await read(req),db=await pool.connect();
 try{
 await db.query('BEGIN');
 if(!(await scope(db)).rowCount)fail(403,'Unidade não autorizada.');
 // Create disabled row if absent and serialize all policy/QR mutations.
 await db.query('INSERT INTO flow_web_entry_policies(unit_id) VALUES($1) ON CONFLICT DO NOTHING',[unit]);
 const old=(await db.query('SELECT * FROM flow_web_entry_policies WHERE unit_id=$1 FOR UPDATE',[unit])).rows[0];
 let result,details;
 if(a?.action==='policy'){
  const p=normalizePolicy(a);
  if(p.enabled&&!(await digital.policy(db,unit,true)).enabled)fail(409,'Ative a senha digital individual nesta unidade primeiro.');
  if(p.service_ids.length){
   const allowed=eligible((await db.query(activeServices,[unit,p.service_ids])).rows);
   if(allowed.length!==p.service_ids.length)fail(400,'Serviço não autorizado ou requer identificação presencial.');
  }
  await db.query('UPDATE flow_web_entry_policies SET enabled=$2,mode=$3,service_ids=$4,weekdays=$5,opens_at=$6,closes_at=$7,daily_limit=$8,device_limit=$9,waiting_limit=$10,onsite_minutes=$11,remote_days=$12,updated_at=now() WHERE unit_id=$1',[unit,p.enabled,p.mode,p.service_ids,p.weekdays,p.opens_at,p.closes_at,p.daily_limit,p.device_limit,p.waiting_limit,p.onsite_minutes,p.remote_days]);
  if(!p.enabled||old.mode!==p.mode)await db.query('UPDATE flow_web_entry_codes SET revoked_at=now() WHERE unit_id=$1 AND revoked_at IS NULL',[unit]);
  result={policy:p};details=p;
 }else if(a?.action==='generate'){
  if(!old.enabled||!(await digital.policy(db,unit,true)).enabled)fail(409,'Habilite a emissão web e a senha digital primeiro.');
  const token=crypto.randomBytes(32).toString('base64url'),minutes=old.mode==='onsite'?old.onsite_minutes:old.remote_days*1440;
  const q=await db.query('INSERT INTO flow_web_entry_codes(unit_id,token_hash,mode,expires_at) VALUES($1,$2,$3,now()+make_interval(mins=>$4::integer)) ON CONFLICT(unit_id) DO UPDATE SET token_hash=EXCLUDED.token_hash,mode=EXCLUDED.mode,created_at=now(),expires_at=EXCLUDED.expires_at,revoked_at=NULL RETURNING mode,expires_at',[unit,hash(token),old.mode,minutes]);
  result={token,mode:q.rows[0].mode,expiresAt:q.rows[0].expires_at};details={mode:result.mode,expiresAt:result.expiresAt};
 }else if(a?.action==='revoke'){
  await db.query('UPDATE flow_web_entry_codes SET revoked_at=now() WHERE unit_id=$1 AND revoked_at IS NULL',[unit]);result={revoked:true};details={};
 }else fail(400,'Ação inválida.');
 await db.query('INSERT INTO flow_admin_audit(action,client_id,unit_id,details) VALUES($1,$2,$3,$4::jsonb)',['web_entry_'+a.action,user.client_id,unit,JSON.stringify({actorId:user.id,...details})]);
 await db.query('COMMIT');return send(res,200,result)
 }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e}finally{db.release()}
 }catch(e){if(e.code==='P1530')return send(res,403,{error:'Recurso não disponibilizado pelo Master para esta unidade.'});return send(res,e.status||503,{error:e.status?e.message:'Configuração da entrada web indisponível.'})}
}
module.exports={publicEndpoint,settings,normalizePolicy,localWindow,derivedToken,eligible,requestHashOf,deviceHashOf};
