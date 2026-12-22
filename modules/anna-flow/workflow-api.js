'use strict';
const auth=require('./auth-api'),core=require('./workflow-core'),tenant=require('./tenant-api'),journey=require('./journey-events');
const fail=(status,message)=>{throw Object.assign(Error(message),{status})},same=(a,b)=>String(a)===String(b),id=v=>/^\d+$/.test(String(v??''))&&Number.isSafeInteger(Number(v))&&Number(v)>0,uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const scopeSQL='SELECT u.id,u.name FROM flow_user_units a JOIN flow_client_units u ON u.id=a.unit_id AND u.client_id=a.client_id JOIN flow_clients c ON c.id=u.client_id WHERE a.user_id=$1 AND a.client_id=$2 AND u.active AND c.active';
const activeServices='SELECT id,name FROM flow_client_services WHERE unit_id=$1 AND client_id=$2 AND active ORDER BY name,id';
const destinations='SELECT id,name FROM flow_client_destinations WHERE unit_id=$1 AND client_id=$2 AND active ORDER BY name,id';
const pausesSQL="SELECT p.destination_id,p.reason,p.paused_at,p.expires_at FROM flow_desk_pauses p JOIN flow_client_destinations d ON d.id=p.destination_id AND d.unit_id=p.unit_id AND d.active WHERE p.unit_id=$1 AND p.resumed_at IS NULL AND p.expires_at>now()";
async function read(req){let raw='';for await(const c of req){raw+=c;if(raw.length>20000)fail(413,'Dados excessivos.')}try{return JSON.parse(raw)}catch{fail(400,'JSON inválido.')}}
function reason(v){if(typeof v!=='string'||v.trim().length<4||v.length>240||/[\x00-\x1f\x7f]/.test(v))fail(400,'Informe justificativa administrativa de 4 a 240 caracteres, sem dados pessoais.');return v.trim()}
async function audit(db,user,unit,action,details){await db.query('INSERT INTO flow_admin_audit(action,client_id,unit_id,details) VALUES($1,$2,$3,$4::jsonb)',[action,user.client_id,unit,JSON.stringify({actorId:user.id,...details})])}
async function runtime(db,unit){
 await db.query('INSERT INTO flow_client_runtime(unit_id) VALUES($1) ON CONFLICT DO NOTHING',[unit]);
 const q=await db.query('SELECT revision,state FROM flow_client_runtime WHERE unit_id=$1 FOR UPDATE',[unit]);if(!q.rowCount)fail(409,'Fila indisponível.');
 return tenant.migrate(q.rows[0].state)
}
function findOpen(state,jid){const queued=(state.queue||[]).find(x=>x.journeyId===jid);const called=Object.values(state.currents||{}).find(x=>x.journeyId===jid);return {ticket:queued||called||null,queued:!!queued,called:!!called}}
function moveWaiting(state,jid,target,now=new Date()){
 const i=(state.queue||[]).findIndex(x=>x.journeyId===jid);if(i<0)fail(409,'Senha não está aguardando atendimento.');
 const ticket=state.queue[i];if(ticket.centerHandoff?.requiresAcceptance&&!ticket.centerHandoff.accepted)fail(409,'Encaminhamento aguarda aceite.');
 if(same(ticket.serviceId,target))fail(400,'Selecione outro serviço.');
 const moved={...ticket,serviceId:Number(target),transfers:[...(Array.isArray(ticket.transfers)?ticket.transfers:[]),{fromServiceId:ticket.serviceId,toServiceId:Number(target),at:now.toISOString(),redistribution:true}]};
 state.queue.splice(i,1);state.queue.push(moved);return {ticket,moved}
}
async function handle(req,res,{pool,send,deviceApi}){
 try{
  const user=await auth.session(req,pool)||await auth.adminPageSession(req,pool);
  if(!user||!['admin','atendente'].includes(user.role))fail(403,'Funcionário autorizado necessário.');
  const url=new URL(req.url,'http://localhost'),unit=url.searchParams.get('unit'),jid=url.searchParams.get('journey');
  const linked=await deviceApi.device(req,pool);if(req.headers['x-flow-device']&&!linked)fail(403,'Vínculo do equipamento inválido ou revogado.');
  if(linked&&linked.kind!=='terminal')fail(403,'Equipamento não autorizado.');
  if(!unit&&req.method==='GET'){const q=await pool.query(scopeSQL+' ORDER BY u.name',[user.id,user.client_id]);return send(res,200,{role:user.role,units:linked?q.rows.filter(x=>same(x.id,linked.unit_id)):q.rows})}
  if(!id(unit)||linked&&!same(linked.unit_id,unit))fail(403,'Unidade não autorizada.');
  const allowed=async db=>(await db.query(scopeSQL+' AND u.id=$3',[user.id,user.client_id,unit])).rowCount;
  if(!await allowed(pool))fail(403,'Unidade não autorizada.');
  if(req.method==='GET'){
   if(jid){
    if(!uuid.test(jid))fail(400,'Jornada inválida.');
    const state=(await pool.query('SELECT state FROM flow_client_runtime WHERE unit_id=$1',[unit])).rows[0]?.state||{},found=findOpen(state,jid);
    if(!found.ticket||linked&&(!found.called||!same(found.ticket.destinationId,linked.destination_id)))fail(404,'Jornada não está disponível nesta unidade.');
    const run=await core.getRun(pool,jid);if(run&&!same(run.unit_id,unit))return send(res,200,{workflow:null});
    return send(res,200,{workflow:core.summarize(run)})
   }
   const ds=(await pool.query(destinations,[unit,user.client_id])).rows;
   const p=(await pool.query(pausesSQL,[unit])).rows;
   if(url.searchParams.get('pauses')||user.role!=='admin')return send(res,200,{role:user.role,destinations:linked?ds.filter(x=>same(x.id,linked.destination_id)):ds,pauses:linked?p.filter(x=>same(x.destination_id,linked.destination_id)):p});
   const [services,versions,runs,rt]=await Promise.all([
    pool.query(activeServices,[unit,user.client_id]),
    pool.query('SELECT v.id,v.start_service_id,v.version,v.name,v.definition,v.published_at,COALESCE(a.enabled AND a.version_id=v.id,false) AS active FROM flow_workflow_versions v LEFT JOIN flow_workflow_active a ON a.unit_id=v.unit_id AND a.start_service_id=v.start_service_id WHERE v.unit_id=$1 ORDER BY active DESC,v.published_at DESC,v.id DESC LIMIT 100',[unit]),
    pool.query("SELECT r.journey_id,r.current_service_id,r.entered_at,r.status,v.name,v.version,v.definition FROM flow_workflow_runs r JOIN flow_workflow_versions v ON v.id=r.version_id WHERE r.unit_id=$1 AND r.status='running' ORDER BY r.entered_at DESC LIMIT 300",[unit]),
    pool.query('SELECT state FROM flow_client_runtime WHERE unit_id=$1',[unit])
   ]);
   const state=rt.rows[0]?.state||{},queue=(state.queue||[]).filter(x=>x.journeyId).slice(0,200).map(x=>({journeyId:x.journeyId,code:x.code,serviceId:x.serviceId,priority:x.priority,awaitingAcceptance:x.centerHandoff?.requiresAcceptance&&!x.centerHandoff.accepted}));
   const open=runs.rows.map(r=>{const f=findOpen(state,r.journey_id);return f.ticket?{journeyId:r.journey_id,code:f.ticket.code,position:f.queued?'waiting':'called',...core.summarize(r)}:null}).filter(Boolean);
   return send(res,200,{role:user.role,services:services.rows,destinations:ds,pauses:p,versions:versions.rows,runs:open,queue})
  }
  if(req.method!=='POST')fail(405,'Método inválido.');
  const a=await read(req),kind=a?.action;
  if(!['pause','resume'].includes(kind)&&user.role!=='admin')fail(403,'Administrador institucional necessário.');
  if(linked&&!['pause','resume'].includes(kind))fail(403,'Operação administrativa requer outro ambiente.');
  if(kind==='validate'){const s=(await pool.query(activeServices,[unit,user.client_id])).rows;return send(res,200,{valid:true,definition:core.validateDefinition(a.definition,s.map(x=>x.id))})}
  const db=await pool.connect();try{
   await db.query('BEGIN');if(!await allowed(db))fail(403,'Unidade não autorizada.');
   let result;
   if(kind==='publish'){
    const s=(await db.query(activeServices,[unit,user.client_id])).rows;const d=core.validateDefinition(a.definition,s.map(x=>x.id));
    const checked=await db.query('SELECT id FROM flow_client_services WHERE unit_id=$1 AND client_id=$2 AND active AND id=ANY($3::bigint[]) ORDER BY id FOR UPDATE',[unit,user.client_id,d.nodes.map(n=>n.serviceId)]);if(checked.rowCount!==d.nodes.length)fail(409,'Serviço desativado ou não autorizado.');
    const version=(await db.query('SELECT COALESCE(max(version),0)+1 AS next FROM flow_workflow_versions WHERE unit_id=$1 AND start_service_id=$2',[unit,d.startServiceId])).rows[0].next;
    const q=await db.query('INSERT INTO flow_workflow_versions(unit_id,start_service_id,version,name,definition,published_by) VALUES($1,$2,$3,$4,$5::jsonb,$6) RETURNING id,version',[unit,d.startServiceId,version,d.name,JSON.stringify(d),user.id]);
    await db.query('INSERT INTO flow_workflow_active(unit_id,start_service_id,version_id,enabled) VALUES($1,$2,$3,true) ON CONFLICT(unit_id,start_service_id) DO UPDATE SET version_id=EXCLUDED.version_id,enabled=true,updated_at=now()',[unit,d.startServiceId,q.rows[0].id]);
    result={published:true,id:q.rows[0].id,version:q.rows[0].version};await audit(db,user,unit,'workflow_publish',{versionId:result.id,startServiceId:d.startServiceId});
   }else if(kind==='disable'){
    if(!id(a.startServiceId))fail(400,'Serviço inválido.');
    await db.query('SELECT id FROM flow_client_services WHERE id=$1 AND unit_id=$2 AND client_id=$3 FOR UPDATE',[a.startServiceId,unit,user.client_id]);
    const q=await db.query('UPDATE flow_workflow_active SET enabled=false,updated_at=now() WHERE unit_id=$1 AND start_service_id=$2 RETURNING version_id',[unit,a.startServiceId]);if(!q.rowCount)fail(404,'Fluxo não encontrado.');
    result={disabled:true};await audit(db,user,unit,'workflow_disable',{versionId:q.rows[0].version_id});
   }else if(['pause','resume'].includes(kind)){
    if(!id(a.destinationId)||linked&&!same(linked.destination_id,a.destinationId))fail(403,'Guichê não autorizado.');
    const state=await runtime(db,unit);
    const ok=await db.query('SELECT id FROM flow_client_destinations WHERE id=$1 AND unit_id=$2 AND client_id=$3 AND active FOR SHARE',[a.destinationId,unit,user.client_id]);if(!ok.rowCount)fail(403,'Guichê não autorizado.');
    if(kind==='pause'){
     if(state.currents?.[String(a.destinationId)])fail(409,'Conclua o atendimento em curso antes de pausar.');
     if(!['intervalo','manutencao','indisponibilidade','outro'].includes(a.reason)||!Number.isInteger(a.minutes)||a.minutes<5||a.minutes>120)fail(400,'Informe motivo e duração entre 5 e 120 minutos.');
     const p=await db.query('INSERT INTO flow_desk_pauses(destination_id,unit_id,reason,paused_by,expires_at) VALUES($1,$2,$3,$4,now()+make_interval(mins=>$5::integer)) ON CONFLICT(destination_id) DO UPDATE SET reason=EXCLUDED.reason,paused_by=EXCLUDED.paused_by,paused_at=now(),expires_at=EXCLUDED.expires_at,resumed_at=NULL RETURNING expires_at',[a.destinationId,unit,a.reason,user.id,a.minutes]);
     result={paused:true,expiresAt:p.rows[0].expires_at};await audit(db,user,unit,'desk_pause',{destinationId:Number(a.destinationId),reason:a.reason,minutes:a.minutes})
    }else{await db.query('UPDATE flow_desk_pauses SET resumed_at=now() WHERE unit_id=$1 AND destination_id=$2 AND resumed_at IS NULL',[unit,a.destinationId]);result={resumed:true};await audit(db,user,unit,'desk_resume',{destinationId:Number(a.destinationId)})}
   }else if(['approve','exception','redistribute'].includes(kind)){
    if(!uuid.test(String(a.journeyId||'')))fail(400,'Selecione uma jornada.');
    const state=await runtime(db,unit),found=findOpen(state,a.journeyId);if(!found.ticket)fail(404,'Jornada não encontrada na fila desta unidade.');
    const ticket=found.ticket;
    if(kind==='redistribute'){
     if(!found.queued||!id(a.targetServiceId))fail(409,'Selecione uma senha em espera e outro serviço.');
     const why=reason(a.reason);const s=await db.query('SELECT id FROM flow_client_services WHERE id=$1 AND unit_id=$2 AND client_id=$3 AND active',[a.targetServiceId,unit,user.client_id]);if(!s.rowCount)fail(403,'Serviço de destino não autorizado.');
     await core.transition(db,unit,ticket,Number(a.targetServiceId),a.outcome||'sempre',user,why);
     const {moved}=moveWaiting(state,a.journeyId,Number(a.targetServiceId));
     await journey.record(db,{id:unit,client_id:user.client_id},'transfer',ticket,{toServiceId:moved.serviceId},user);
     await db.query('UPDATE flow_client_runtime SET state=$2::jsonb,revision=revision+1,updated_at=now() WHERE unit_id=$1',[unit,JSON.stringify(state)]);
     await audit(db,user,unit,'workflow_redistribute',{journeyId:a.journeyId,fromServiceId:ticket.serviceId,toServiceId:moved.serviceId,reason:why});result={redistributed:true,code:moved.code}
    }else{
     const run=await core.getRun(db,a.journeyId,true);if(!run||run.status!=='running'||!same(run.unit_id,unit)||!same(run.current_service_id,ticket.serviceId))fail(409,'Fluxo ativo não encontrado nesta etapa.');
     if(kind==='approve'){
      const edge=core.transitionRule(run.definition,ticket.serviceId,a.targetServiceId,a.outcome);if(!edge?.approval)fail(400,'Transição não requer aprovação ou não está prevista.');
      const inserted=await db.query('INSERT INTO flow_workflow_approvals(journey_id,from_service_id,to_service_id,outcome,approved_by) VALUES($1,$2,$3,$4,$5) ON CONFLICT(journey_id,from_service_id,to_service_id,outcome) DO NOTHING RETURNING journey_id',[a.journeyId,ticket.serviceId,edge.to,edge.outcome,user.id]);if(inserted.rowCount){await core.event(db,a.journeyId,'approval',ticket.serviceId,edge.to,edge.outcome,null,user);await audit(db,user,unit,'workflow_approve',{journeyId:a.journeyId,from:ticket.serviceId,to:edge.to,outcome:edge.outcome})}result={approved:true,alreadyApproved:!inserted.rowCount}
     }else{
      const why=reason(a.reason);await db.query("UPDATE flow_workflow_runs SET status='exception',updated_at=now() WHERE journey_id=$1",[a.journeyId]);await core.event(db,a.journeyId,'exception',ticket.serviceId,null,null,why,user);await audit(db,user,unit,'workflow_exception',{journeyId:a.journeyId,reason:why});result={exception:true}
     }
    }
   }else fail(400,'Ação inválida.');
   await db.query('COMMIT');return send(res,200,result);
  }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e}finally{db.release()}
 }catch(e){if(e.code==='P1530')return send(res,403,{error:'Recurso não disponibilizado pelo Master para esta unidade.'});return send(res,e.status||503,{error:e.status?e.message:'Operação de fluxo indisponível.'})}
}
module.exports={handle,moveWaiting,findOpen};
