'use strict';
const outcomes=['sempre','aprovado','pendencia','alternativa','retorno'];
const roles=['equipe','atendente'];
const fail=(status,message)=>{throw Object.assign(Error(message),{status})};
const same=(a,b)=>String(a)===String(b),id=x=>/^\d+$/.test(String(x??''))&&Number.isSafeInteger(Number(x))&&Number(x)>0;
function validateDefinition(a,allowed){
 if(!a||typeof a.name!=='string'||a.name.trim().length<2||a.name.length>100||!id(a.startServiceId)||!Array.isArray(a.nodes)||!Array.isArray(a.edges)||a.nodes.length<1||a.nodes.length>24||a.edges.length>96)fail(400,'Informe nome, início e etapas válidas.');
 const name=a.name.trim(),start=Number(a.startServiceId),allowedSet=new Set(allowed.map(Number)),seen=new Set(),nodes=[];
 for(const n of a.nodes){
  if(!id(n.serviceId)||!allowedSet.has(Number(n.serviceId))||seen.has(Number(n.serviceId))||typeof n.required!=='boolean'||!roles.includes(n.role)||!Number.isInteger(n.deadlineMinutes)||n.deadlineMinutes<0||n.deadlineMinutes>1440)fail(400,'Etapa repetida, inativa, não autorizada ou inválida.');
  const k=Number(n.serviceId);seen.add(k);nodes.push({serviceId:k,required:n.required,role:n.role,deadlineMinutes:n.deadlineMinutes})
 }
 if(!seen.has(start)||!nodes.find(n=>n.serviceId===start).required)fail(400,'A etapa inicial precisa ser obrigatória.');
 const edges=[],dups=new Set(),graph=new Map(nodes.map(n=>[n.serviceId,[]]));
 for(const e of a.edges){
  const from=Number(e.from),to=Number(e.to),outcome=e.outcome;
  if(!seen.has(from)||!seen.has(to)||from===to||!outcomes.includes(outcome)||typeof e.approval!=='boolean')fail(400,'Transição inválida.');
  const key=[from,to,outcome].join(':');if(dups.has(key))fail(400,'Transição repetida.');dups.add(key);edges.push({from,to,outcome,approval:e.approval});graph.get(from).push(to)
 }
 const visiting=new Set(),visited=new Set();
 function visit(n){if(visiting.has(n))fail(400,'O fluxo contém um ciclo. Configure o retorno como nova etapa ou nova jornada.');if(visited.has(n))return;visiting.add(n);for(const child of graph.get(n))visit(child);visiting.delete(n);visited.add(n)}
 visit(start);if(visited.size!==nodes.length)fail(400,'Há etapas não alcançáveis a partir do início.');
 const terminals=nodes.filter(n=>graph.get(n.serviceId).length===0).map(n=>n.serviceId);
 if(!terminals.length)fail(400,'O fluxo precisa de uma etapa final.');
 // Each mandatory node must dominate every terminal. Avoid exponential enumeration.
 for(const n of nodes.filter(x=>x.required&&x.serviceId!==start)){
  const reachable=new Set(),todo=[start];
  while(todo.length){const cur=todo.pop();if(cur===n.serviceId||reachable.has(cur))continue;reachable.add(cur);todo.push(...graph.get(cur))}
  if(terminals.some(t=>reachable.has(t)))fail(400,'Uma etapa obrigatória pode ser ignorada por alguma rota.');
 }
 return {name,startServiceId:start,nodes,edges}
}
function transitionRule(def,from,to,outcome='sempre'){return def.edges.find(e=>same(e.from,from)&&same(e.to,to)&&e.outcome===outcome)||null}
function roleAllowed(node,user){return !!user&&['admin','atendente'].includes(user.role)&&(node.role==='equipe'||user.role===node.role)}
function allowedFinish(def,run,user){const n=def.nodes.find(x=>same(x.serviceId,run.current_service_id));return !!n&&roleAllowed(n,user)&&!def.edges.some(e=>same(e.from,run.current_service_id))}
const runSQL='SELECT r.*,v.version,v.name,v.definition FROM flow_workflow_runs r JOIN flow_workflow_versions v ON v.id=r.version_id WHERE r.journey_id=$1';
async function getRun(db,jid,lock=false){if(!jid)return null;return (await db.query(runSQL+(lock?' FOR UPDATE OF r':''),[jid])).rows?.[0]||null}
async function event(db,jid,kind,from,to,outcome,reason,user){await db.query('INSERT INTO flow_workflow_events(journey_id,kind,from_service_id,to_service_id,outcome,reason,actor_user_id) VALUES($1,$2,$3,$4,$5,$6,$7)',[jid,kind,from||null,to||null,outcome||null,reason||null,user?.id||null])}
async function pin(db,scope,ticket,user){
 const q=await db.query('SELECT v.id,v.definition FROM flow_workflow_active a JOIN flow_workflow_versions v ON v.id=a.version_id WHERE a.unit_id=$1 AND a.start_service_id=$2 AND a.enabled',[scope.id,ticket.serviceId]);const version=q.rows?.[0];if(!version?.id||!version.definition)return null;
 const def=version.definition;const active=await db.query('SELECT id FROM flow_client_services WHERE unit_id=$1 AND active AND id=ANY($2::bigint[])',[scope.id,def.nodes.map(n=>n.serviceId)]);
 if(active.rows.length!==def.nodes.length)fail(409,'Fluxo ativo contém serviço inativo. Procure a supervisão.');
 await db.query('INSERT INTO flow_workflow_runs(journey_id,unit_id,start_service_id,version_id,current_service_id) VALUES($1,$2,$3,$4,$3)',[ticket.journeyId,scope.id,ticket.serviceId,version.id]);
 await event(db,ticket.journeyId,'start',null,ticket.serviceId,null,null,user);return version.id
}
async function transition(db,unit,ticket,target,outcome,user,reason=null){
 const run=await getRun(db,ticket.journeyId,true);if(!run||run.status==='exception')return null;
 if(run.status!=='running'||!same(run.unit_id,unit)||!same(run.current_service_id,ticket.serviceId))fail(409,'Fluxo ou etapa não corresponde à jornada.');
 const node=run.definition.nodes.find(n=>same(n.serviceId,ticket.serviceId));if(!node||!roleAllowed(node,user))fail(403,'Perfil não autorizado para esta etapa.');
 const edge=transitionRule(run.definition,ticket.serviceId,target,outcome||'sempre');if(!edge)fail(409,'Transição não prevista na versão desta jornada.');
 if(edge.approval){
  const a=await db.query('UPDATE flow_workflow_approvals SET used_at=now() WHERE journey_id=$1 AND from_service_id=$2 AND to_service_id=$3 AND outcome=$4 AND used_at IS NULL RETURNING journey_id',[ticket.journeyId,ticket.serviceId,target,edge.outcome]);if(!a.rowCount)fail(409,'Transição aguarda aprovação da administração.');
 }
 await db.query('UPDATE flow_workflow_runs SET current_service_id=$2,entered_at=now(),updated_at=now() WHERE journey_id=$1',[ticket.journeyId,target]);
 await event(db,ticket.journeyId,'transition',ticket.serviceId,target,edge.outcome,reason,user);return edge
}
async function finish(db,unit,ticket,user){
 const run=await getRun(db,ticket.journeyId,true);if(!run||run.status==='exception')return;
 if(run.status!=='running'||!same(run.unit_id,unit)||!same(run.current_service_id,ticket.serviceId)||!allowedFinish(run.definition,run,user))fail(409,'O fluxo possui etapas pendentes ou exige outro perfil. Não conclua antes da etapa final.');
 await db.query("UPDATE flow_workflow_runs SET status='finished',updated_at=now() WHERE journey_id=$1",[ticket.journeyId]);await event(db,ticket.journeyId,'finish',ticket.serviceId,null,null,null,user)
}
async function cancel(db,jid){const q=await db.query("UPDATE flow_workflow_runs SET status='cancelled',updated_at=now() WHERE journey_id=$1 AND status='running' RETURNING current_service_id",[jid]);if(q.rows?.length)await event(db,jid,'cancel',q.rows[0].current_service_id,null,null,null,null)}
async function assertCrossAllowed(db,jid){const r=await getRun(db,jid,true);if(r?.status==='running')fail(409,'Fluxo local ativo: encaminhamento entre órgãos exige revisão ou exceção aprovada.')}
async function assertDeskAvailable(db,unit,dest){const r=await db.query('SELECT 1 FROM flow_desk_pauses WHERE unit_id=$1 AND destination_id=$2 AND resumed_at IS NULL AND expires_at>now()',[unit,dest]);if(r.rowCount&&r.rows?.length)fail(409,'Guichê em pausa. Retome o atendimento antes de chamar.')}
async function checkServingRole(db,ticket,user){const r=await getRun(db,ticket.journeyId);if(r?.status==='running'){const node=r.definition.nodes.find(n=>same(n.serviceId,ticket.serviceId));if(!node||!roleAllowed(node,user))fail(403,'Perfil não autorizado para chamar esta etapa.');}}
function summarize(run){if(!run)return null;const current=run.definition.nodes.find(n=>same(n.serviceId,run.current_service_id));return {name:run.name,version:run.version,status:run.status,currentServiceId:run.current_service_id,role:current?.role||null,deadlineMinutes:current?.deadlineMinutes||0,enteredAt:run.entered_at,canFinish:!run.definition.edges.some(e=>same(e.from,run.current_service_id)),transitions:run.status==='running'?run.definition.edges.filter(e=>same(e.from,run.current_service_id)).map(e=>({to:e.to,outcome:e.outcome,approval:e.approval})):[]}}
module.exports={outcomes,roles,validateDefinition,transitionRule,roleAllowed,allowedFinish,getRun,event,pin,transition,finish,cancel,assertCrossAllowed,assertDeskAvailable,checkServingRole,summarize};
