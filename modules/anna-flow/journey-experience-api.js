'use strict';
const workflow=require('./workflow-core');
const crypto=require('node:crypto'),auth=require('./auth-api'),digital=require('./digital-ticket-api');
const keys=['alerts','estimates','survey','companion','cancel_waiting','more_time'];
const defaults=Object.freeze(Object.fromEntries(keys.map(k=>[k,false])));
const invalid=(status,message)=>Object.assign(Error(message),{status});
const tokenPattern=/^[A-Za-z0-9_-]{43}$/;
const unavailable='Acesso inválido, vencido ou revogado.';
const digest=digital.hash;
const addressLimit=digital.limiter(4096,1200,60000),tokenLimit=digital.limiter(8192,20,60000);
const statuses={issue:'em_espera',call:'chamada',recall:'chamada',transfer:'encaminhada',return_queue:'em_espera',no_show:'nao_comparecimento',finish:'concluida',cancel:'cancelada'};
const id=v=>/^\d+$/.test(String(v??''))&&Number.isSafeInteger(Number(v))&&Number(v)>0;
async function read(req){let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>2048)throw invalid(413,'Solicitação muito grande.')}try{return JSON.parse(raw)}catch{throw invalid(400,'Solicitação inválida.')}}
function normalizePolicy(a){if(!a||keys.some(k=>typeof a[k]!=='boolean'))throw invalid(400,'Política inválida.');return Object.fromEntries(keys.map(k=>[k,a[k]]))}
async function policy(db,unit,lock=false,raw=false){const q=await db.query('SELECT '+keys.join(',')+' FROM flow_experience_policies WHERE unit_id=$1'+(raw?'':" AND flow_feature_allowed(unit_id,'experience')")+(lock?' FOR SHARE':''),[unit]);return q.rows[0]||defaults}
const ticketSQL='SELECT journey_id,client_id,origin_unit_id,code,priority,token_hash,expires_at FROM flow_digital_tickets WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now() AND EXISTS(SELECT 1 FROM flow_client_units u JOIN flow_clients c ON c.id=u.client_id WHERE u.id=flow_digital_tickets.origin_unit_id AND u.client_id=flow_digital_tickets.client_id AND u.active AND c.active)';
const latestSQL="SELECT kind,CASE WHEN kind='transfer' THEN COALESCE(target_unit_id,unit_id) ELSE unit_id END AS unit_id,CASE WHEN kind='transfer' THEN COALESCE(target_service_id,service_id) ELSE service_id END AS service_id,occurred_at FROM flow_journey_events WHERE journey_id=$1 ORDER BY id DESC LIMIT 1";
const same=(a,b)=>String(a)===String(b);
const eligible=t=>!t.centerHandoff?.requiresAcceptance||t.centerHandoff.accepted===true;
function locate(state,journey){
 const queue=Array.isArray(state?.queue)?state.queue:[],currents=Object.values(state?.currents||{});
 if(state?.current?.journeyId&&!currents.some(x=>x.journeyId===state.current.journeyId))currents.push(state.current);
 return {queue,currents,waiting:queue.find(t=>t.journeyId===journey),called:currents.find(t=>t.journeyId===journey)};
}
function queuePosition(state,journey){
 const {queue,waiting}=locate(state,journey);
 if(!waiting||!eligible(waiting))return null;
 const peers=queue.filter(t=>same(t.serviceId,waiting.serviceId)&&eligible(t));
 const ordered=[...peers.filter(t=>t.priority==='preferencial'),...peers.filter(t=>t.priority!=='preferencial')];
 const ahead=ordered.findIndex(t=>t.journeyId===journey);
 return ahead<0?null:{ahead,priority:waiting.priority,serviceId:waiting.serviceId}
}
// Conservative range: only homogeneous, active, unshared service queues with real recent service completions.
function estimateRange({ahead,active,desks,samples,complex=false}){
 if(complex||!Number.isInteger(ahead)||ahead<0||!Number.isInteger(active)||active<0||!Number.isInteger(desks)||desks<1||active>desks||!Array.isArray(samples)||samples.length<20)return null;
 const valid=samples.filter(n=>Number.isFinite(n)&&n>=0.5&&n<=120).sort((a,b)=>a-b);
 if(valid.length<20||valid.length<samples.length*.8)return null;
 const p25=valid[Math.floor((valid.length-1)*.25)],p75=valid[Math.ceil((valid.length-1)*.75)];
 if(p75>p25*4)return null;
 const turns=Math.max(1,Math.ceil((ahead+active+1)/desks));
 if(turns*p75>120)return null;
 return {min:Math.max(0,Math.floor((turns-1)*p25)),max:Math.max(5,Math.ceil(turns*p75/5)*5),samples:valid.length}
}
async function metrics(db,unit,journey,state){
 const position=queuePosition(state,journey);if(!position)return null;
 const {queue,currents}=locate(state,journey);
 const peers=queue.filter(t=>same(t.serviceId,position.serviceId));
 const active=currents.filter(t=>same(t.serviceId,position.serviceId));
 const complex=peers.some(t=>t.centerJourney||t.centerHandoff||t.transfers?.length||t.returnedAt)||active.some(t=>t.centerJourney||t.transfers?.length)||currents.some(t=>!same(t.serviceId,position.serviceId));
 let estimate=null;
 if(!complex){
  const shared=await db.query('SELECT 1 FROM flow_shared_desk_members m JOIN flow_client_destinations d ON d.id=m.destination_id WHERE d.unit_id=$1 AND m.active LIMIT 1',[unit]);
  if(!shared.rowCount){
   const sample=await db.query(`SELECT EXTRACT(EPOCH FROM (f.occurred_at-c.occurred_at))/60 AS minutes FROM flow_journey_events f JOIN LATERAL(SELECT occurred_at FROM flow_journey_events WHERE journey_id=f.journey_id AND unit_id=f.unit_id AND service_id=f.service_id AND kind='call' AND id<f.id ORDER BY id DESC LIMIT 1)c ON true WHERE f.unit_id=$1 AND f.service_id=$2 AND f.kind='finish' AND f.occurred_at>now()-interval '14 days' AND NOT EXISTS(SELECT 1 FROM flow_journey_events x WHERE x.journey_id=f.journey_id AND x.kind IN ('transfer','return_queue','no_show')) ORDER BY f.id DESC LIMIT 80`,[unit,position.serviceId]);
   const staff=await db.query("SELECT DISTINCT e.destination_id FROM flow_journey_events e JOIN flow_client_destinations d ON d.id=e.destination_id AND d.unit_id=e.unit_id AND d.active WHERE e.unit_id=$1 AND e.service_id=$2 AND e.kind='call' AND e.occurred_at>now()-interval '20 minutes'",[unit,position.serviceId]);
   if(active.every(t=>staff.rows.some(d=>same(d.destination_id,t.destinationId))))estimate=estimateRange({ahead:position.ahead,active:active.length,desks:staff.rowCount,samples:sample.rows.map(x=>Number(x.minutes))});
  }
 }
 return {ahead:position.ahead,estimate};
}
async function owner(db,t,action,a){
 const unit=t.origin_unit_id;
 const p=await policy(db,unit,action!=='status');
 const latest=(await db.query(latestSQL,[t.journey_id])).rows[0];
 const status=statuses[latest?.kind]||'em_espera';
 const local=latest&&same(latest.unit_id,unit);
 const saved=(await db.query('SELECT kind,rating FROM flow_experience_actions WHERE journey_id=$1',[t.journey_id])).rows;
 const had=k=>saved.some(x=>x.kind===k);
 if(action==='status'){
  let position=null,canCancel=false,canTime=false;
  if(local&&(p.estimates||p.cancel_waiting||p.more_time)&&!['concluida','cancelada'].includes(status)){
   const rt=(await db.query('SELECT state FROM flow_client_runtime WHERE unit_id=$1',[unit])).rows[0]?.state;
   const l=locate(rt,t.journey_id);
   if(p.estimates&&l.waiting)position=await metrics(db,unit,t.journey_id,rt);
   canCancel=p.cancel_waiting&&!!l.waiting&&!l.waiting.centerJourney&&!l.waiting.centerHandoff;
   canTime=p.more_time&&!!l.called&&!l.called.centerJourney&&!had('more_time');
  }
  const companion=(await db.query('SELECT expires_at FROM flow_experience_companions WHERE journey_id=$1 AND owner_hash=$2 AND revoked_at IS NULL AND expires_at>now()',[t.journey_id,t.token_hash])).rows[0];
  return {status,updatedAt:latest?.occurred_at||null,alerts:p.alerts,position,canCancel,canTime,canSurvey:p.survey&&status==='concluida'&&!had('survey'),surveyed:had('survey'),timeRequested:had('more_time'),canShare:p.companion&&!['cancelada'].includes(status),companionExpiresAt:p.companion?companion?.expires_at||null:null};
 }
 if(action==='revoke_companion'){await db.query('UPDATE flow_experience_companions SET revoked_at=now() WHERE journey_id=$1 AND revoked_at IS NULL',[t.journey_id]);return {revoked:true}}
 if(action==='share'){
  if(!p.companion||status==='cancelada')throw invalid(403,'Compartilhamento indisponível.');
  const token=crypto.randomBytes(32).toString('base64url');
  const q=await db.query("INSERT INTO flow_experience_companions(journey_id,owner_hash,token_hash,expires_at) VALUES($1,$2,$3,LEAST($4::timestamptz,now()+interval '2 hours')) ON CONFLICT(journey_id) DO UPDATE SET owner_hash=EXCLUDED.owner_hash,token_hash=EXCLUDED.token_hash,expires_at=EXCLUDED.expires_at,created_at=now(),revoked_at=NULL RETURNING expires_at",[t.journey_id,t.token_hash,digest(token),t.expires_at]);return {token,expiresAt:q.rows[0].expires_at}
 }
 if(action==='survey'){
  if(!p.survey||status!=='concluida')throw invalid(409,'Avaliação indisponível.');
  if(!Number.isInteger(a.rating)||a.rating<1||a.rating>5)throw invalid(400,'Selecione uma avaliação de 1 a 5.');
  const q=await db.query("INSERT INTO flow_experience_actions(journey_id,unit_id,kind,rating) VALUES($1,$2,'survey',$3) ON CONFLICT DO NOTHING RETURNING rating",[t.journey_id,unit,a.rating]);
  return {surveyed:true,alreadyRecorded:!q.rowCount}
 }
 if(!local||!['cancel','more_time'].includes(action))throw invalid(409,'Ação indisponível para esta etapa.');
 if(had(action))return {recorded:true,alreadyRecorded:true};
 const rt=(await db.query('SELECT revision,state FROM flow_client_runtime WHERE unit_id=$1 FOR UPDATE',[unit])).rows[0];
 if(!rt)throw invalid(409,'Atendimento indisponível.');
 const found=locate(rt.state,t.journey_id);
 if(action==='cancel'){
  if(!p.cancel_waiting||!found.waiting||found.waiting.centerJourney||found.waiting.centerHandoff||(await db.query('SELECT 1 FROM flow_center_open_tickets WHERE journey_id=$1',[t.journey_id])).rowCount)throw invalid(409,'Somente uma senha em espera na unidade de origem pode ser cancelada.');
  rt.state.queue=found.queue.filter(x=>x.journeyId!==t.journey_id);
  await db.query("INSERT INTO flow_journey_events(journey_id,client_id,unit_id,kind,service_id) VALUES($1,$2,$3,'cancel',$4)",[t.journey_id,t.client_id,unit,found.waiting.serviceId]);await workflow.cancel(db,t.journey_id);
  await db.query('UPDATE flow_experience_companions SET revoked_at=now() WHERE journey_id=$1 AND revoked_at IS NULL',[t.journey_id]);
 }else{
  if(!p.more_time||!found.called||found.called.centerJourney||had('more_time'))throw invalid(409,'Solicitação de tempo indisponível.');
  found.called.extraTimeRequestedAt=new Date().toISOString();
 }
 await db.query('UPDATE flow_client_runtime SET state=$2::jsonb,revision=revision+1,updated_at=now() WHERE unit_id=$1',[unit,JSON.stringify(rt.state)]);
 await db.query('INSERT INTO flow_experience_actions(journey_id,unit_id,kind) VALUES($1,$2,$3)',[t.journey_id,unit,action]);
 await db.query('INSERT INTO flow_admin_audit(action,client_id,unit_id,details) VALUES($1,$2,$3,$4::jsonb)',['public_'+action,t.client_id,unit,JSON.stringify({journeyId:t.journey_id})]);
 return {recorded:true,status:action==='cancel'?'cancelada':status}
}
async function publicEndpoint(req,res,{pool,send}){
 try{
  if(req.method!=='POST')throw invalid(405,'Utilize a página de atendimento.');
  if(!addressLimit(req.socket?.remoteAddress||'unknown'))throw invalid(429,'Aguarde um minuto.');
  const a=await read(req);
  if(!a||typeof a.token!=='string'||!tokenPattern.test(a.token))throw invalid(404,unavailable);
  const hash=digest(a.token);
  if(!tokenLimit(hash))throw invalid(429,'Aguarde um minuto.');
  const action=a.action;
  if(!['status','share','revoke_companion','companion_status','survey','cancel','more_time'].includes(action))throw invalid(400,'Ação inválida.');
  const db=await pool.connect();
  try{
   const readonly=['status','companion_status'].includes(action);
   await db.query(readonly?'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY':'BEGIN');
   let result;
   if(action==='companion_status'){
    const q=await db.query(`SELECT t.journey_id,t.code,c.expires_at FROM flow_experience_companions c JOIN flow_digital_tickets t ON t.journey_id=c.journey_id AND t.token_hash=c.owner_hash JOIN flow_experience_policies p ON p.unit_id=t.origin_unit_id AND p.companion JOIN flow_client_units u ON u.id=t.origin_unit_id AND u.client_id=t.client_id AND u.active JOIN flow_clients cl ON cl.id=t.client_id AND cl.active WHERE c.token_hash=$1 AND c.revoked_at IS NULL AND c.expires_at>now() AND t.revoked_at IS NULL AND t.expires_at>now()`,[hash]);
    if(!q.rowCount)throw invalid(404,unavailable);
    const t=q.rows[0],latest=(await db.query(latestSQL,[t.journey_id])).rows[0];
    result={code:t.code,status:statuses[latest?.kind]||'em_espera',updatedAt:latest?.occurred_at||null,expiresAt:t.expires_at};
   }else{
    // Queue mutations follow the same runtime-first lock order as issue/call/transfer.
    let q=await db.query(ticketSQL,[hash]);if(!q.rowCount)throw invalid(404,unavailable);
    if(['cancel','more_time'].includes(action))await db.query('SELECT unit_id FROM flow_client_runtime WHERE unit_id=$1 FOR UPDATE',[q.rows[0].origin_unit_id]);
    if(!readonly){q=await db.query(ticketSQL+' FOR UPDATE',[hash]);if(!q.rowCount)throw invalid(404,unavailable)}
    result=await owner(db,q.rows[0],action,a);
   }
   await db.query('COMMIT');return send(res,200,result);
  }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e}finally{db.release()}
 }catch(e){if(e.code==='P1530')return send(res,403,{error:'Recurso não disponibilizado pelo Master para esta unidade.'});return send(res,e.status||503,{error:e.status?e.message:'Experiência digital temporariamente indisponível.'})}
}
async function settings(req,res,{pool,send}){
 try{
  const u=await auth.session(req,pool)||await auth.adminPageSession(req,pool);
  if(!u||u.role!=='admin')throw invalid(403,'Administrador institucional necessário.');
  const unit=new URL(req.url,'http://localhost').searchParams.get('unit');
  const scope='SELECT un.id,un.name FROM flow_user_units a JOIN flow_client_units un ON un.id=a.unit_id AND un.client_id=a.client_id JOIN flow_clients c ON c.id=un.client_id WHERE a.user_id=$1 AND a.client_id=$2 AND un.active AND c.active';
  if(!unit&&req.method==='GET')return send(res,200,{units:(await pool.query(scope+' ORDER BY un.name',[u.id,u.client_id])).rows});
  if(!id(unit))throw invalid(400,'Unidade inválida.');
  const allowed=async db=>(await db.query(scope+' AND un.id=$3',[u.id,u.client_id,unit])).rowCount;
  if(!await allowed(pool))throw invalid(403,'Unidade não autorizada.');
  if(req.method==='GET'){
   const p=await policy(pool,unit,false,true),q=await pool.query("SELECT kind,count(*)::int AS count,CASE WHEN kind='survey' AND count(*)>=5 THEN round(avg(rating),1)::float ELSE NULL END AS average FROM flow_experience_actions WHERE unit_id=$1 AND created_at>now()-interval '30 days' GROUP BY kind",[unit]);
   return send(res,200,{policy:p,indicators:q.rows})
  }
  if(req.method!=='POST')throw invalid(405,'Método inválido.');
  const p=normalizePolicy(await read(req)),db=await pool.connect();
  try{
   await db.query('BEGIN');if(!await allowed(db))throw invalid(403,'Unidade não autorizada.');
   await db.query('INSERT INTO flow_experience_policies(unit_id,'+keys.join(',')+') VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(unit_id) DO UPDATE SET '+keys.map(k=>k+'=EXCLUDED.'+k).join(',')+',updated_at=now()',[unit,...keys.map(k=>p[k])]);
   if(!p.companion)await db.query('UPDATE flow_experience_companions c SET revoked_at=now() FROM flow_digital_tickets t WHERE t.journey_id=c.journey_id AND t.origin_unit_id=$1 AND t.client_id=$2 AND c.revoked_at IS NULL',[unit,u.client_id]);
   await db.query('INSERT INTO flow_admin_audit(action,client_id,unit_id,details) VALUES($1,$2,$3,$4::jsonb)',['experience_policy',u.client_id,unit,JSON.stringify({actorId:u.id,...p})]);
   await db.query('COMMIT');return send(res,200,{policy:p});
  }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e}finally{db.release()}
 }catch(e){if(e.code==='P1530')return send(res,403,{error:'Recurso não disponibilizado pelo Master para esta unidade.'});return send(res,e.status||503,{error:e.status?e.message:'Configuração indisponível.'})}
}
module.exports={publicEndpoint,settings,normalizePolicy,defaults,queuePosition,estimateRange,locate,owner};
