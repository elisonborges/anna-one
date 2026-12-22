'use strict';
const workflow=require('./workflow-core');
const auth=require('./auth-api'),central=require('./central-auth'),journey=require('./journey-events');
const id=v=>{if(typeof v==='boolean'||!/^\d+$/.test(String(v??''))||!Number.isSafeInteger(Number(v))||Number(v)<1)throw new Invalid(400,'Identificador inválido');return Number(v)};
const same=(a,b)=>String(a)===String(b);
class Invalid extends Error{constructor(status,message){super(message);this.status=status}}
const fail=(s,m)=>{throw new Invalid(s,m)};
async function read(req){let body='';for await(const c of req){body+=c;if(body.length>4096)fail(413,'Dados excessivos')}try{return JSON.parse(body)}catch{fail(400,'JSON inválido')}}
const activeMembers=`SELECT DISTINCT o.center_id,u.id AS unit_id,u.client_id
 FROM flow_organ_units l JOIN flow_organs o ON o.id=l.organ_id AND o.participant_client_id=l.participant_client_id
 JOIN flow_centers c ON c.id=o.center_id
 JOIN flow_client_units u ON u.id=l.unit_id AND u.client_id=l.participant_client_id
 JOIN flow_clients cl ON cl.id=u.client_id JOIN flow_clients owner ON owner.id=c.owner_client_id
 WHERE l.active AND o.active AND c.active AND u.active AND cl.active AND owner.active`;
const routeSelect=`SELECT r.id,r.center_id,r.source_service_id,r.target_service_id,r.require_acceptance,s.unit_id AS source_unit_id,s.client_id AS source_client_id,t.unit_id AS target_unit_id,t.client_id AS target_client_id,t.name AS target_name,tu.name AS unit_name,tc.name AS client_name
 FROM flow_center_routes r
 JOIN flow_client_services s ON s.id=r.source_service_id AND s.active
 JOIN flow_client_services t ON t.id=r.target_service_id AND t.active
 JOIN flow_client_units tu ON tu.id=t.unit_id JOIN flow_clients tc ON tc.id=t.client_id
 WHERE r.active AND s.unit_id<>t.unit_id
 AND EXISTS(SELECT 1 FROM (${activeMembers}) m WHERE m.center_id=r.center_id AND m.unit_id=s.unit_id)
 AND EXISTS(SELECT 1 FROM (${activeMembers}) m WHERE m.center_id=r.center_id AND m.unit_id=t.unit_id)`;
const grantSelect=`SELECT DISTINCT s.id,s.name,s.priority_enabled,s.unit_id,u.name AS unit_name,c.name AS client_name
 FROM flow_center_device_services g JOIN flow_devices d ON d.id=g.device_id
 JOIN flow_client_services s ON s.id=g.service_id AND s.active
 JOIN flow_client_units u ON u.id=s.unit_id JOIN flow_clients c ON c.id=u.client_id
 WHERE g.active AND d.active AND d.revoked_at IS NULL
 AND flow_feature_allowed(d.unit_id,'centers') AND flow_feature_allowed(s.unit_id,'centers')
 AND EXISTS(SELECT 1 FROM (${activeMembers}) m WHERE m.center_id=g.center_id AND m.unit_id=d.unit_id)
 AND EXISTS(SELECT 1 FROM (${activeMembers}) m WHERE m.center_id=g.center_id AND m.unit_id=s.unit_id)`;
async function deviceServices(db,deviceId){return (await db.query(grantSelect+' AND d.id=$1 ORDER BY client_name,unit_name,name',[deviceId])).rows}
async function lockMembership(db,center,unit){
 const q=await db.query(`SELECT l.organ_id FROM flow_organ_units l JOIN flow_organs o ON o.id=l.organ_id AND o.participant_client_id=l.participant_client_id
 JOIN flow_centers c ON c.id=o.center_id JOIN flow_client_units u ON u.id=l.unit_id AND u.client_id=l.participant_client_id
 JOIN flow_clients cl ON cl.id=u.client_id JOIN flow_clients owner ON owner.id=c.owner_client_id
 WHERE c.id=$1 AND u.id=$2 AND l.active AND o.active AND c.active AND u.active AND cl.active AND owner.active FOR SHARE OF l,o,c,u,cl,owner`,[center,unit]);
 return q.rowCount>0
}
async function hasDeviceService(db,deviceId,unit,service,lock=false){
 const args=[deviceId,unit,service??null];
 if(lock){
  const q=await db.query(`SELECT g.center_id,d.unit_id AS home_unit FROM flow_center_device_services g JOIN flow_devices d ON d.id=g.device_id JOIN flow_client_services s ON s.id=g.service_id
   WHERE g.active AND d.active AND d.revoked_at IS NULL AND d.kind IN ('totem','recepcao') AND s.active AND d.id=$1 AND s.unit_id=$2 AND s.id=$3 AND flow_feature_allowed(d.unit_id,'centers') AND flow_feature_allowed(s.unit_id,'centers') FOR SHARE OF g,d,s`,args);
  for(const r of q.rows)if(await lockMembership(db,r.center_id,r.home_unit)&&await lockMembership(db,r.center_id,unit))return true;
  return false
 }
 return (await db.query(grantSelect+' AND d.id=$1 AND s.unit_id=$2 AND ($3::bigint IS NULL OR s.id=$3)',args)).rowCount>0
}
async function membership(db,center,unit){
 return (await db.query('SELECT 1 FROM ('+activeMembers+') m WHERE center_id=$1 AND unit_id=$2',[center,unit])).rowCount>0
}
async function transaction(pool,fn){const cx=await pool.connect();try{await cx.query('BEGIN');const result=await fn(cx);await cx.query('COMMIT');return result}catch(e){await cx.query('ROLLBACK').catch(()=>{});throw e}finally{cx.release()}}
async function config(req,pool){
 const master=await central.session(req,pool);if(!master)fail(403,'Administração Master necessária');
 const client=id(new URL(req.url,'http://localhost').searchParams.get('client'));
 if(req.method==='GET'){
  const [centers,services,devices,routes,grants]=await Promise.all([
   pool.query('SELECT id,name FROM flow_centers WHERE owner_client_id=$1 AND active ORDER BY name',[client]),
   pool.query(`SELECT m.center_id,s.id,s.name,s.unit_id,u.name AS unit_name,c.name AS client_name FROM (${activeMembers}) m JOIN flow_centers fc ON fc.id=m.center_id JOIN flow_client_services s ON s.unit_id=m.unit_id AND s.active JOIN flow_client_units u ON u.id=s.unit_id JOIN flow_clients c ON c.id=s.client_id WHERE fc.owner_client_id=$1 ORDER BY c.name,u.name,s.name`,[client]),
   pool.query(`SELECT m.center_id,d.id,d.name,d.kind,d.unit_id FROM (${activeMembers}) m JOIN flow_centers fc ON fc.id=m.center_id JOIN flow_devices d ON d.unit_id=m.unit_id AND d.active AND d.revoked_at IS NULL WHERE fc.owner_client_id=$1 AND d.kind IN ('totem','recepcao','tv') ORDER BY d.name`,[client]),
   pool.query('SELECT r.* FROM flow_center_routes r JOIN flow_centers c ON c.id=r.center_id WHERE c.owner_client_id=$1 ORDER BY r.id',[client]),
   pool.query('SELECT g.* FROM flow_center_device_services g JOIN flow_centers c ON c.id=g.center_id WHERE c.owner_client_id=$1 ORDER BY g.created_at',[client])
  ]);
  return {centers:centers.rows,services:services.rows,devices:devices.rows,routes:routes.rows,grants:grants.rows}
 }
 if(req.method!=='POST')fail(405,'Método inválido');
 const a=await read(req);if(!a||typeof a.active!=='boolean')fail(400,'Estado inválido');
 return transaction(pool,async db=>{
  const center=id(a.centerId);
  const c=await db.query('SELECT id,active FROM flow_centers WHERE id=$1 AND owner_client_id=$2 FOR UPDATE',[center,client]);
  if(!c.rowCount)fail(403,'Central não autorizada');if(a.active&&!c.rows[0].active)fail(409,'Central inativa');
  const service=async v=>{const q=await db.query('SELECT id,unit_id,active FROM flow_client_services WHERE id=$1',[id(v)]);if(!q.rowCount)fail(404,'Serviço inexistente');const s=q.rows[0];if(!s.active||!await membership(db,center,s.unit_id))fail(403,'Serviço sem vínculo ativo com a central');return s};
  let q;
  if(a.type==='route'){
   const source=id(a.sourceServiceId),target=id(a.targetServiceId);
   if(a.active){const s=await service(source),t=await service(target);if(same(s.unit_id,t.unit_id))fail(400,'Encaminhamento local já disponível');}
   q=a.active?await db.query('INSERT INTO flow_center_routes(center_id,source_service_id,target_service_id,require_acceptance) VALUES($1,$2,$3,$4) ON CONFLICT(center_id,source_service_id,target_service_id) DO UPDATE SET active=true,require_acceptance=EXCLUDED.require_acceptance RETURNING *',[center,source,target,a.requireAcceptance===true]):await db.query('UPDATE flow_center_routes SET active=false WHERE center_id=$1 AND source_service_id=$2 AND target_service_id=$3 RETURNING *',[center,source,target])
  }else if(a.type==='device'){
   const target=id(a.serviceId),device=String(a.deviceId||'');if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(device))fail(400,'Dispositivo inválido');
   if(a.active){const s=await service(target);const d=await db.query("SELECT unit_id,kind FROM flow_devices WHERE id=$1 AND active AND revoked_at IS NULL AND kind IN ('totem','recepcao','tv')",[device]);if(!d.rowCount||!await membership(db,center,d.rows[0].unit_id))fail(403,'Equipamento sem vínculo ativo na central');if(same(s.unit_id,d.rows[0].unit_id))fail(400,'Equipamento já possui escopo local');}
   q=a.active?await db.query('INSERT INTO flow_center_device_services(center_id,device_id,service_id) VALUES($1,$2,$3) ON CONFLICT(center_id,device_id,service_id) DO UPDATE SET active=true RETURNING *',[center,device,target]):await db.query('UPDATE flow_center_device_services SET active=false WHERE center_id=$1 AND device_id=$2 AND service_id=$3 RETURNING *',[center,device,target])
  }else fail(400,'Operação inválida');
  if(!q.rowCount)fail(404,'Vínculo não encontrado');
  await db.query('INSERT INTO flow_admin_audit(action,client_id,details) VALUES($1,$2,$3::jsonb)',['center_sharing',client,JSON.stringify({type:a.type,record:q.rows[0],actor:master.email||'master'})]);
  return {saved:q.rows[0]}
 })
}
function migrate(state){if(!state.currents||typeof state.currents!=='object'||Array.isArray(state.currents))state.currents={};if(state.current?.destinationId&&!state.currents[String(state.current.destinationId)])state.currents[String(state.current.destinationId)]=state.current;state.current=null;state.queue??=[];state.history??=[];state.noShows??=[];return state}
function moveTicket(source,target,desk,route,reason,now=new Date().toISOString()){
 const ticket=source.currents[String(desk)];if(!ticket||!same(ticket.serviceId,route.source_service_id))fail(409,'Senha atual não corresponde à rota');
 const jid=journey.ensure(ticket);
 if([...target.queue,...Object.values(target.currents),...target.noShows].some(x=>x.journeyId===jid||x.code===ticket.code))fail(409,'Senha já existente no destino; procure a supervisão');
 // No cross-institution payment/provider data or previous operational history.
 const cross=!same(route.source_client_id,route.target_client_id);
 if(cross&&target.coverageOptions?.enabled===true)fail(409,'Destino exige classificação de cobertura; encaminhamento indisponível');
 const moved={journeyId:jid,centerJourney:true,centerHandoff:{sourceUnitId:Number(route.source_unit_id)||null,sourceServiceId:Number(route.source_service_id),routeId:Number(route.id)||null,accepted:false,requiresAcceptance:route.require_acceptance===true},code:ticket.code,serviceId:Number(route.target_service_id),priority:ticket.priority,issuedAt:ticket.issuedAt||now,transferredAt:now,...(!cross&&ticket.paymentType?{paymentType:ticket.paymentType,providerName:ticket.providerName||null}:{})};
 const peers=target.queue.map((q,i)=>({q,i})).filter(x=>same(x.q.serviceId,moved.serviceId)&&x.q.priority===moved.priority);
 const policy=['start','end','original'].includes(target.transferPolicy)?target.transferPolicy:'end';
 if(policy==='end'||!peers.length)target.queue.push(moved);
 else if(policy==='start')target.queue.splice(peers[0].i,0,moved);
 else{const newer=peers.find(x=>Date.parse(x.q.issuedAt)>Date.parse(moved.issuedAt));target.queue.splice(newer?newer.i:peers.at(-1).i+1,0,moved)}
 const history=source.history.find(x=>x.code===ticket.code&&same(x.destinationId,desk)&&x.status==='chamado');
 if(history){history.status='encaminhado';history.transferredAt=now;history.transferredToServiceId=Number(route.target_service_id)}
 delete source.currents[String(desk)];
 return {journeyId:jid,code:ticket.code,fromServiceId:ticket.serviceId,toServiceId:moved.serviceId,targetUnitId:Number(route.target_unit_id),policy,transferred:true}
}
async function operation(req,pool,deviceApi){
 const user=await auth.session(req,pool);if(!user||!['admin','atendente'].includes(user.role))fail(403,'Funcionário autorizado necessário');
 const url=new URL(req.url,'http://localhost'),unit=id(url.searchParams.get('unit'));
 const linked=await deviceApi.device(req,pool);
 if(req.headers['x-flow-device']&&!linked)fail(403,'Vínculo do equipamento inválido ou revogado');
 if(linked&&(linked.kind!=='terminal'||!same(linked.unit_id,unit)))fail(403,'Equipamento não autorizado');
 const access=await pool.query('SELECT 1 FROM flow_user_units a JOIN flow_client_units u ON u.id=a.unit_id AND u.client_id=a.client_id JOIN flow_clients c ON c.id=u.client_id WHERE a.user_id=$1 AND a.client_id=$2 AND a.unit_id=$3 AND u.active AND c.active',[user.id,user.client_id,unit]);
 if(!access.rowCount)fail(403,'Unidade não autorizada');
 if(req.method==='GET'){
  const result=await pool.query(routeSelect+" AND flow_feature_allowed(s.unit_id,'centers') AND flow_feature_allowed(t.unit_id,'centers') AND"+' s.unit_id=$1 AND s.client_id=$2 ORDER BY tc.name,tu.name,t.name',[unit,user.client_id]);
  return {routes:result.rows.map(r=>({id:r.id,sourceServiceId:r.source_service_id,name:r.client_name+' · '+r.unit_name+' · '+r.target_name}))}
 }
 if(req.method!=='POST')fail(405,'Método inválido');
 const a=await read(req),rid=id(a.routeId),desk=id(a.destinationId);
 if(linked&&!same(linked.destination_id,desk))fail(403,'Guichê não autorizado');
 const reason=typeof a.reason==='string'?a.reason.trim():'';
 if(!reason||reason.length>240)fail(400,'Informe justificativa administrativa de até 240 caracteres, sem dados pessoais');
 return transaction(pool,async db=>{
  // Serialize against changes to the route; membership and active service are rechecked.
  const locked=await db.query('SELECT id FROM flow_center_routes WHERE id=$1 AND active FOR SHARE',[rid]);if(!locked.rowCount)fail(403,'Rota não autorizada');
  const q=await db.query(routeSelect+" AND flow_feature_allowed(s.unit_id,'centers') AND flow_feature_allowed(t.unit_id,'centers') AND"+' r.id=$1 AND s.unit_id=$2 AND s.client_id=$3',[rid,unit,user.client_id]);if(!q.rowCount)fail(403,'Rota não autorizada');
  const route=q.rows[0],target=id(route.target_unit_id);
  if(!await lockMembership(db,route.center_id,unit)||!await lockMembership(db,route.center_id,target))fail(403,'Vínculo inativo');
  if((await db.query('SELECT id FROM flow_client_services WHERE id=ANY($1::bigint[]) AND active ORDER BY id FOR SHARE',[[route.source_service_id,route.target_service_id]])).rowCount!==2)fail(403,'Serviço inativo');
  const d=await db.query('SELECT 1 FROM flow_client_destinations WHERE id=$1 AND unit_id=$2 AND client_id=$3 AND active FOR SHARE',[desk,unit,user.client_id]);if(!d.rowCount)fail(403,'Guichê não autorizado');
  const units=[unit,target].sort((x,y)=>x-y);
  for(const u of units)await db.query('INSERT INTO flow_client_runtime(unit_id) VALUES($1) ON CONFLICT DO NOTHING',[u]);
  const runtimes=await db.query('SELECT unit_id,state,revision FROM flow_client_runtime WHERE unit_id=ANY($1::bigint[]) ORDER BY unit_id FOR UPDATE',[units]);
  if(runtimes.rowCount!==2)fail(409,'Fila indisponível');
  const sourceRow=runtimes.rows.find(r=>same(r.unit_id,unit)),targetRow=runtimes.rows.find(r=>same(r.unit_id,target));
  const source=migrate(sourceRow.state),dest=migrate(targetRow.state);
  // Recheck following queue locks, so revoked routes and deactivated resources fail closed.
  if(!(await db.query(routeSelect+" AND flow_feature_allowed(s.unit_id,'centers') AND flow_feature_allowed(t.unit_id,'centers') AND"+' r.id=$1 AND s.unit_id=$2 AND s.client_id=$3',[rid,unit,user.client_id])).rowCount)fail(403,'Rota desativada');
  const current=source.currents[String(desk)];
  if(!current||current.code!==a.expectedCode||current.calledAt!==a.expectedCalledAt)fail(409,'A chamada mudou. Atualize o atendimento antes de encaminhar');
  await workflow.assertCrossAllowed(db,current.journeyId);
  const result=moveTicket(source,dest,desk,route,reason);
  await db.query('INSERT INTO flow_center_open_tickets(journey_id,origin_unit_id,code) VALUES($1,$2,$3) ON CONFLICT(journey_id) DO NOTHING',[result.journeyId,unit,result.code]);
  for(const r of runtimes.rows)await db.query('UPDATE flow_client_runtime SET state=$2::jsonb,revision=revision+1,updated_at=now() WHERE unit_id=$1',[r.unit_id,JSON.stringify(same(r.unit_id,unit)?source:dest)]);
  for(const [clientId,unitId,serviceId,destination,why] of [[route.source_client_id,unit,route.source_service_id,desk,reason],[route.target_client_id,target,route.target_service_id,null,null]]){
   await db.query("INSERT INTO flow_journey_events(journey_id,client_id,unit_id,kind,service_id,destination_id,target_service_id,actor_user_id,source_unit_id,target_unit_id,route_id,reason) VALUES($1,$2,$3,'transfer',$4,$5,$6,$7,$8,$9,$10,$11)",[result.journeyId,clientId,unitId,serviceId,destination,route.target_service_id,user.id,unit,target,rid,why]);
   await db.query('INSERT INTO flow_admin_audit(action,client_id,unit_id,details) VALUES($1,$2,$3,$4::jsonb)',['center_transfer',clientId,unitId,JSON.stringify({journeyId:result.journeyId,routeId:rid,actorId:user.id})]);
  }
  return {result,state:source}
 })
}
// Explicit administrative intake/return of incoming transfers, separate from calls.
async function handoff(req,pool,deviceApi){
 const user=await auth.session(req,pool);
 if(!user||!['admin','atendente'].includes(user.role))fail(403,'Funcionário autorizado necessário');
 const unit=id(new URL(req.url,'http://localhost').searchParams.get('unit'));
 const linked=await deviceApi.device(req,pool);
 if(req.headers['x-flow-device']&&!linked)fail(403,'Vínculo do equipamento inválido ou revogado');
 if(linked&&(linked.kind!=='terminal'||!same(linked.unit_id,unit)))fail(403,'Equipamento não autorizado');
 const scope=await pool.query('SELECT 1 FROM flow_user_units a JOIN flow_client_units u ON u.id=a.unit_id AND u.client_id=a.client_id JOIN flow_clients c ON c.id=u.client_id WHERE a.user_id=$1 AND a.client_id=$2 AND a.unit_id=$3 AND u.active AND c.active',[user.id,user.client_id,unit]);
 if(!scope.rowCount)fail(403,'Unidade não autorizada');
 const isPending=t=>t.centerHandoff&&!t.centerHandoff.accepted;
 const find=(state,jid)=>state.queue.find(t=>t.journeyId===jid&&isPending(t));
 if(req.method==='GET'){
  const [runtime,routes]=await Promise.all([pool.query('SELECT state FROM flow_client_runtime WHERE unit_id=$1',[unit]),pool.query(routeSelect+' AND s.unit_id=$1 AND s.client_id=$2',[unit,user.client_id])]);
  return {pending:(runtime.rows[0]?.state?.queue||[]).filter(isPending).map(t=>({journeyId:t.journeyId,code:t.code,serviceId:t.serviceId,priority:t.priority,transferredAt:t.transferredAt,reverseRoutes:routes.rows.filter(r=>same(r.source_service_id,t.serviceId)&&same(r.target_unit_id,t.centerHandoff.sourceUnitId)&&same(r.target_service_id,t.centerHandoff.sourceServiceId)).map(r=>({id:r.id,name:r.client_name+' · '+r.unit_name+' · '+r.target_name}))}))};
 }
 if(req.method!=='POST')fail(405,'Método inválido');
 const a=await read(req),jid=String(a.journeyId||'');
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(jid)||!['accept','return'].includes(a.action))fail(400,'Ação ou jornada inválida');
 const record=async(db,action,t,u,c,details)=>db.query('INSERT INTO flow_admin_audit(action,client_id,unit_id,details) VALUES($1,$2,$3,$4::jsonb)',[action,c,u,JSON.stringify({journeyId:t.journeyId,actorId:user.id,...details})]);
 return transaction(pool,async db=>{
  if(a.action==='accept'){
   const rt=await db.query('SELECT state FROM flow_client_runtime WHERE unit_id=$1 FOR UPDATE',[unit]);
   const state=migrate(rt.rows[0]?.state||{}),ticket=find(state,jid);
   if(!ticket)fail(409,'Encaminhamento já processado ou indisponível');
   ticket.centerHandoff.accepted=true;
   await db.query('UPDATE flow_client_runtime SET state=$2::jsonb,revision=revision+1,updated_at=now() WHERE unit_id=$1',[unit,JSON.stringify(state)]);
   await record(db,'center_handoff_accepted',ticket,unit,user.client_id,{routeId:ticket.centerHandoff.routeId,explicit:true});
   return {accepted:true,code:ticket.code};
  }
  const rid=id(a.reverseRouteId),reason=typeof a.reason==='string'?a.reason.trim():'';
  if(!reason||reason.length>240)fail(400,'Informe justificativa administrativa, sem dados pessoais');
  if(!(await db.query('SELECT id FROM flow_center_routes WHERE id=$1 AND active FOR SHARE',[rid])).rowCount)fail(403,'Rota reversa inativa');
  const r=await db.query(routeSelect+' AND r.id=$1 AND s.unit_id=$2 AND s.client_id=$3',[rid,unit,user.client_id]);
  if(!r.rowCount)fail(403,'Rota reversa não autorizada');
  const route=r.rows[0],target=id(route.target_unit_id);
  if(!await lockMembership(db,route.center_id,unit)||!await lockMembership(db,route.center_id,target))fail(403,'Vínculo inativo');
  if((await db.query('SELECT id FROM flow_client_services WHERE id=ANY($1::bigint[]) AND active ORDER BY id FOR SHARE',[[route.source_service_id,route.target_service_id]])).rowCount!==2)fail(403,'Serviço inativo');
  const units=[unit,target].sort((x,y)=>x-y);
  for(const u of units)await db.query('INSERT INTO flow_client_runtime(unit_id) VALUES($1) ON CONFLICT DO NOTHING',[u]);
  const rt=await db.query('SELECT unit_id,state FROM flow_client_runtime WHERE unit_id=ANY($1::bigint[]) ORDER BY unit_id FOR UPDATE',[units]);
  if(rt.rowCount!==2)fail(409,'Fila indisponível');
  const source=migrate(rt.rows.find(r=>same(r.unit_id,unit)).state),dest=migrate(rt.rows.find(r=>same(r.unit_id,target)).state);
  const ticket=find(source,jid);
  if(ticket&&!(await db.query('SELECT 1 FROM flow_center_routes WHERE id=$1 AND center_id=$2',[ticket.centerHandoff.routeId,route.center_id])).rowCount)fail(403,'Rota reversa fora da central original');
  if(!ticket||!same(ticket.serviceId,route.source_service_id)||!same(ticket.centerHandoff.sourceUnitId,target)||!same(ticket.centerHandoff.sourceServiceId,route.target_service_id))fail(409,'Encaminhamento alterado ou rota não corresponde à origem');
  // Reuse the queue placement, duplicate checks and data-minimization rules.
  const result=moveTicket({currents:{0:ticket},history:[]},dest,0,route,reason);
  source.queue.splice(source.queue.indexOf(ticket),1);
  for(const u of units)await db.query('UPDATE flow_client_runtime SET state=$2::jsonb,revision=revision+1,updated_at=now() WHERE unit_id=$1',[u,JSON.stringify(same(u,unit)?source:dest)]);
  for(const [c,u,s,why] of [[user.client_id,unit,route.source_service_id,reason],[route.target_client_id,target,route.target_service_id,null]]){
   await db.query("INSERT INTO flow_journey_events(journey_id,client_id,unit_id,kind,service_id,target_service_id,actor_user_id,source_unit_id,target_unit_id,route_id,reason) VALUES($1,$2,$3,'transfer',$4,$5,$6,$7,$8,$9,$10)",[jid,c,u,s,route.target_service_id,user.id,unit,target,rid,why]);
   await record(db,'center_handoff_returned',ticket,u,c,{routeId:rid});
  }
  return {returned:true,code:result.code};
 })
}
async function handle(req,res,{pool,send,deviceApi}){
 try{const p=new URL(req.url,'http://localhost').pathname;const result=p==='/api/center-sharing'?await config(req,pool):p==='/api/center-handoff'?await handoff(req,pool,deviceApi):await operation(req,pool,deviceApi);return send(res,200,result)}catch(e){if(e.code==='P1530')return send(res,403,{error:'Recurso não disponibilizado pelo Master para esta unidade.'});return send(res,e.status||503,{error:e.status?e.message:'Operação integrada indisponível'})}
}
module.exports={handle,deviceServices,hasDeviceService,moveTicket,migrate};
