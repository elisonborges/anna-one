'use strict';
const auth=require('./auth-api'),central=require('./central-auth'),m=require('./supervision-metrics');
const fail=(status,message)=>{throw Object.assign(Error(message),{status})},same=(x,y)=>String(x)===String(y),id=v=>/^\d+$/.test(String(v??''))&&Number.isSafeInteger(Number(v))&&Number(v)>0;
const localSQL='SELECT u.id,u.name,c.name AS institution_name FROM flow_user_units a JOIN flow_client_units u ON u.id=a.unit_id AND u.client_id=a.client_id JOIN flow_clients c ON c.id=u.client_id WHERE a.user_id=$1 AND a.client_id=$2 AND u.active AND c.active';
const centerSQL='SELECT DISTINCT u.id,u.name,c.name AS institution_name FROM flow_organ_units l JOIN flow_organs o ON o.id=l.organ_id AND o.active JOIN flow_centers ce ON ce.id=o.center_id AND ce.active JOIN flow_clients owner ON owner.id=ce.owner_client_id AND owner.active JOIN flow_client_units u ON u.id=l.unit_id AND u.client_id=l.participant_client_id AND u.active JOIN flow_clients c ON c.id=u.client_id AND c.active WHERE o.center_id=$1 AND l.active';
async function identify(req,pool){const user=await auth.session(req,pool)||await auth.adminPageSession(req,pool);if(user){if(user.role!=='admin')fail(403,'Administrador institucional necessário.');return {kind:'institution',ref:'user:'+user.id,user}}const master=await central.session(req,pool);if(!master)fail(403,'Sessão institucional ou Master necessária.');return {kind:'master',ref:'master:'+master.id}}
async function read(req){let raw='';for await(const c of req){raw+=c;if(raw.length>4096)fail(413,'Dados excessivos.')}try{return JSON.parse(raw)}catch{fail(400,'JSON inválido.')}}
async function resolveScope(db,actor,url){
 const q=url.searchParams,client=q.get('client'),center=q.get('center'),organ=q.get('organ'),unit=q.get('unit');
 for(const v of [client,center,organ,unit])if(v&&!id(v))fail(400,'Filtro inválido.');
 if(client&&center||organ&&!center)fail(400,'Selecione instituição ou central.');
 let units,clients=[],centers=[],organs=[];
 if(actor.kind==='institution'){
  if(client||center||organ)fail(403,'Seu acesso se restringe às unidades atribuídas.');
  units=(await db.query(localSQL+' ORDER BY u.name',[actor.user.id,actor.user.client_id])).rows;
 }else{
  [clients,centers]=await Promise.all([db.query('SELECT id,name FROM flow_clients WHERE active ORDER BY name'),db.query('SELECT ce.id,ce.name FROM flow_centers ce JOIN flow_clients c ON c.id=ce.owner_client_id AND c.active WHERE ce.active ORDER BY ce.name')]).then(x=>x.map(v=>v.rows));
  if(!client&&!center){if(unit)fail(400,'Selecione instituição ou central primeiro.');return {actor:actor.kind,selectionRequired:true,clients,centers,organs,units:[],selected:[]}}
  if(client){
   if(!clients.some(x=>same(x.id,client)))fail(403,'Instituição indisponível.');
   units=(await db.query('SELECT u.id,u.name,c.name AS institution_name FROM flow_client_units u JOIN flow_clients c ON c.id=u.client_id AND c.active WHERE u.client_id=$1 AND u.active ORDER BY u.name',[client])).rows;
  }else{
   if(!centers.some(x=>same(x.id,center)))fail(403,'Central indisponível.');
   organs=(await db.query('SELECT id,name FROM flow_organs WHERE center_id=$1 AND active ORDER BY name',[center])).rows;
   if(organ&&!organs.some(x=>same(x.id,organ)))fail(403,'Órgão não pertence à central.');
   units=(await db.query(centerSQL+(organ?' AND o.id=$2':'')+' ORDER BY c.name,u.name',organ?[center,organ]:[center])).rows;
  }
 }
 if(unit&&!units.some(x=>same(x.id,unit)))fail(403,'Unidade não autorizada.');
 const selected=unit?units.filter(x=>same(x.id,unit)):units;
 if(selected.length>100)fail(400,'Selecione uma unidade para limitar a consulta operacional.');
 return {actor:actor.kind,selectionRequired:false,clients,centers,organs,units,selected}
}
async function rawSnapshot(db,units){
 const ids=units.map(u=>u.id);if(!ids.length)return {units,services:[],runtime:[],destinations:[],devices:[],workflow:[],panels:[],policies:[]};
 const qs=await Promise.all([
  db.query('SELECT id,unit_id,name,active FROM flow_client_services WHERE unit_id=ANY($1::bigint[]) ORDER BY unit_id,name',[ids]),
  db.query(`SELECT unit_id,jsonb_build_object('queue',COALESCE(state->'queue','[]'::jsonb),'currents',COALESCE(state->'currents','{}'::jsonb),'current',state->'current') AS state FROM flow_client_runtime WHERE unit_id=ANY($1::bigint[])`,[ids]),
  db.query(`SELECT d.id,d.unit_id,d.name,mem.desk_id AS shared_desk_id,g.active AS shared_active,mem.starts_at,mem.ends_at,cl.destination_id AS claim_destination_id,p.expires_at AS pause_until FROM flow_client_destinations d LEFT JOIN flow_shared_desk_members mem ON mem.destination_id=d.id AND mem.active LEFT JOIN flow_shared_desks g ON g.id=mem.desk_id LEFT JOIN flow_shared_desk_claims cl ON cl.desk_id=mem.desk_id LEFT JOIN flow_desk_pauses p ON p.destination_id=d.id AND p.resumed_at IS NULL AND p.expires_at>now() WHERE d.unit_id=ANY($1::bigint[]) AND d.active ORDER BY d.unit_id,d.name`,[ids]),
  db.query('SELECT id,unit_id,name,kind,active,last_seen,created_at,revoked_at FROM flow_devices WHERE unit_id=ANY($1::bigint[]) AND active AND revoked_at IS NULL ORDER BY unit_id,kind,name',[ids]),
  db.query("SELECT r.unit_id,r.current_service_id,r.entered_at,v.definition FROM flow_workflow_runs r JOIN flow_workflow_versions v ON v.id=r.version_id WHERE r.unit_id=ANY($1::bigint[]) AND r.status='running'",[ids]),
  db.query("SELECT p.id,p.unit_id,EXISTS(SELECT 1 FROM flow_devices d WHERE d.panel_id=p.id AND d.kind='tv' AND d.active AND d.revoked_at IS NULL) AS monitored FROM flow_signage_profiles p WHERE p.unit_id=ANY($1::bigint[]) AND p.active",[ids]),
  db.query("SELECT * FROM flow_supervision_policies WHERE unit_id=ANY($1::bigint[]) AND flow_feature_allowed(unit_id,'supervision')",[ids])
 ]);const [services,runtime,destinations,devices,workflow,panels,policies]=qs.map(x=>x.rows);return {units,services,runtime,destinations,devices,workflow,panels,policies}
}
// Historical events are counted at the source for cross-organ transfers. Wait and service
// durations are paired inside the same journey and service, with invalid pairs excluded.
const historySQL=`
WITH base AS (
 SELECT e.* FROM flow_journey_events e WHERE e.unit_id=ANY($1::bigint[]) AND e.occurred_at>=now()-make_interval(days=>$2::integer)
 AND ($3::bigint IS NULL OR e.service_id=$3) AND ($4::bigint IS NULL OR e.destination_id=$4)
 AND (e.kind<>'transfer' OR e.source_unit_id IS NULL OR e.unit_id=e.source_unit_id)
), counts AS (
 SELECT unit_id,service_id,count(*) FILTER(WHERE kind='issue') AS issued,count(*) FILTER(WHERE kind='call') AS calls,count(*) FILTER(WHERE kind='recall') AS recalls,count(*) FILTER(WHERE kind='finish') AS finished,count(*) FILTER(WHERE kind='transfer') AS transfers,count(*) FILTER(WHERE kind='no_show') AS no_shows,count(*) FILTER(WHERE kind='cancel') AS cancelled,count(*) FILTER(WHERE kind='return_queue') AS returns
 FROM base GROUP BY GROUPING SETS ((unit_id,service_id),())
), waits AS (
 SELECT b.unit_id,b.service_id,extract(epoch FROM (b.occurred_at-ent.occurred_at))/60 AS minutes,p.wait_minutes AS target
 FROM base b JOIN LATERAL (
 SELECT e.id,e.occurred_at FROM flow_journey_events e WHERE e.journey_id=b.journey_id AND e.id<b.id AND e.kind IN ('issue','return_queue','transfer')
 AND CASE WHEN e.kind='transfer' THEN COALESCE(e.target_unit_id,e.unit_id) ELSE e.unit_id END=b.unit_id
 AND CASE WHEN e.kind='transfer' THEN COALESCE(e.target_service_id,e.service_id) ELSE e.service_id END=b.service_id
 AND (e.kind<>'transfer' OR e.target_unit_id IS NULL OR e.unit_id=e.target_unit_id)
 ORDER BY e.id DESC LIMIT 1
 ) ent ON true LEFT JOIN flow_supervision_policies p ON p.unit_id=b.unit_id
 WHERE b.kind='call' AND b.occurred_at>=ent.occurred_at AND NOT EXISTS(SELECT 1 FROM flow_journey_events x WHERE x.journey_id=b.journey_id AND x.id>ent.id AND x.id<b.id AND x.kind='call' AND x.unit_id=b.unit_id AND x.service_id=b.service_id)
), durations AS (
 SELECT b.unit_id,b.service_id,extract(epoch FROM (b.occurred_at-cal.occurred_at))/60 AS minutes FROM base b JOIN LATERAL (
 SELECT e.id,e.occurred_at FROM flow_journey_events e WHERE e.journey_id=b.journey_id AND e.id<b.id AND e.kind='call' AND e.unit_id=b.unit_id AND e.service_id=b.service_id AND e.destination_id=b.destination_id ORDER BY e.id DESC LIMIT 1
 ) cal ON true WHERE b.kind IN ('finish','transfer') AND b.occurred_at>=cal.occurred_at
 AND NOT EXISTS(SELECT 1 FROM flow_journey_events x WHERE x.journey_id=b.journey_id AND x.id>cal.id AND x.id<b.id AND x.kind IN ('no_show','return_queue','finish','transfer') AND x.unit_id=b.unit_id)
), w AS (
 SELECT unit_id,service_id,count(*) AS wait_samples,round((percentile_cont(.5) WITHIN GROUP(ORDER BY minutes))::numeric,1) AS wait_median,round((percentile_cont(.9) WITHIN GROUP(ORDER BY minutes))::numeric,1) AS wait_p90,count(*) FILTER(WHERE target IS NOT NULL) AS target_samples,count(*) FILTER(WHERE target IS NOT NULL AND minutes<=target) AS target_met FROM waits GROUP BY GROUPING SETS((unit_id,service_id),())
), d AS (
 SELECT unit_id,service_id,count(*) AS service_samples,round((percentile_cont(.5) WITHIN GROUP(ORDER BY minutes))::numeric,1) AS service_median,round((percentile_cont(.9) WITHIN GROUP(ORDER BY minutes))::numeric,1) AS service_p90 FROM durations GROUP BY GROUPING SETS((unit_id,service_id),())
)
SELECT c.*,w.wait_samples,w.wait_median,w.wait_p90,w.target_samples,w.target_met,d.service_samples,d.service_median,d.service_p90 FROM counts c LEFT JOIN w ON w.unit_id IS NOT DISTINCT FROM c.unit_id AND w.service_id IS NOT DISTINCT FROM c.service_id LEFT JOIN d ON d.unit_id IS NOT DISTINCT FROM c.unit_id AND d.service_id IS NOT DISTINCT FROM c.service_id ORDER BY c.unit_id NULLS FIRST,c.service_id NULLS FIRST
`;
async function history(db,ids,days,service,dest){
 if(!ids.length)return {total:m.historical({}),rows:[]};
 const q=await db.query(historySQL,[ids,days,service||null,dest||null]);const rows=q.rows.map(m.historical);return {total:rows.find(x=>x.unitId===null)||m.historical({}),rows:rows.filter(x=>x.unitId!==null)}
}
async function supplements(db,ids,days,service){
 if(!ids.length)return {appointments:[],experience:[]};
 const [a,e]=await Promise.all([
  db.query("SELECT ev.kind,count(*)::int AS count FROM flow_appointment_events ev JOIN flow_appointments a ON a.id=ev.appointment_id WHERE a.unit_id=ANY($1::bigint[]) AND ev.occurred_at>=now()-make_interval(days=>$2::integer) AND ($3::bigint IS NULL OR a.service_id=$3) GROUP BY ev.kind",[ids,days,service||null]),
  db.query("SELECT kind,count(*)::int AS count,CASE WHEN kind='survey' AND count(*)>=5 THEN round(avg(rating),1)::float ELSE NULL END AS average FROM flow_experience_actions WHERE unit_id=ANY($1::bigint[]) AND created_at>=now()-make_interval(days=>$2::integer) GROUP BY kind",[ids,days])
 ]);return {appointments:a.rows,experience:e.rows}
}
async function incidents(db,ids){if(!ids.length)return [];return (await db.query('SELECT id,unit_id,kind,source_key,severity,message,value,threshold,opened_at,last_seen_at,acknowledged_at,resolved_at,resolution FROM flow_supervision_incidents WHERE unit_id=ANY($1::bigint[]) AND (resolved_at IS NULL OR resolved_at>=now()-interval \'7 days\') ORDER BY resolved_at NULLS FIRST, opened_at DESC LIMIT 300',[ids])).rows}
async function reconcile(db,raw,view){
 const byUnit=new Map(raw.policies.map(x=>[String(x.unit_id),x]));const found=m.candidates(view,raw.policies);let opened=0,resolved=0;
 for(const unit of raw.units){
  const p=byUnit.get(String(unit.id));if(!p?.enabled)continue;
  const relevant=found.filter(x=>same(x.unitId,unit.id)),keys=relevant.map(x=>x.kind+':'+x.key);
  for(const x of relevant){
   const q=await db.query("INSERT INTO flow_supervision_incidents(unit_id,kind,source_key,severity,message,value,threshold) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(unit_id,kind,source_key) WHERE resolved_at IS NULL DO UPDATE SET acknowledged_at=CASE WHEN flow_supervision_incidents.severity='warning' AND EXCLUDED.severity='critical' THEN NULL ELSE flow_supervision_incidents.acknowledged_at END,acknowledged_by=CASE WHEN flow_supervision_incidents.severity='warning' AND EXCLUDED.severity='critical' THEN NULL ELSE flow_supervision_incidents.acknowledged_by END,severity=EXCLUDED.severity,value=EXCLUDED.value,threshold=EXCLUDED.threshold,last_seen_at=now(),message=EXCLUDED.message RETURNING (xmax=0) AS inserted",[unit.id,x.kind,x.key,x.severity,x.message,x.value,x.threshold]);if(q.rows[0]?.inserted)opened++
  }
  const q=await db.query("UPDATE flow_supervision_incidents SET resolved_at=now(),resolution='recovered' WHERE unit_id=$1 AND resolved_at IS NULL AND NOT (kind||':'||source_key=ANY($2::text[]))",[unit.id,keys]);resolved+=q.rowCount||0;
 }
 return {opened,resolved}
}
async function audit(db,actor,ids,action,details){if(ids.length)await db.query('INSERT INTO flow_supervision_audit(unit_id,actor_ref,action,details) SELECT unnest($1::bigint[]),$2,$3,$4::jsonb',[ids,actor.ref,action,JSON.stringify(details)])}
async function handle(req,res,{pool,send}){
 try{
  const actor=await identify(req,pool),url=new URL(req.url,'http://localhost'),q=url.searchParams;
  const service=q.get('service'),dest=q.get('destination'),days=Number(q.get('days')||1);
  if(service&&!id(service)||dest&&!id(dest)||![1,7,30].includes(days))fail(400,'Filtro inválido.');
  if(!['GET','POST'].includes(req.method))fail(405,'Método inválido.');
  const a=req.method==='POST'?await read(req):null;
  if(a&&!['scan','policy','acknowledge','export'].includes(a.action))fail(400,'Ação inválida.');
  const db=await pool.connect();
  try{
   await db.query(req.method==='GET'?'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY':'BEGIN');
   const sc=await resolveScope(db,actor,url);
   if(!actor.master&&actor.kind==='institution'&&sc.selected.length&&!['policy','acknowledge'].includes(a?.action)){const allow=(await db.query("SELECT id FROM flow_client_units WHERE id=ANY($1::bigint[]) AND flow_feature_allowed(id,'supervision')",[sc.selected.map(x=>x.id)])).rows;sc.selected=sc.selected.filter(x=>allow.some(y=>same(y.id,x.id)));if(!sc.selected.length)fail(403,'Supervisão não disponibilizada pelo Master para esta unidade.')}
   const ids=sc.selected.map(x=>x.id);
   if(sc.selectionRequired||!ids.length){if(a)fail(400,'Selecione unidades autorizadas.');await db.query('COMMIT');return send(res,200,{...sc,services:[],destinations:[]})}
   let result;
   if(a?.action==='policy'){
    if(!id(a.unitId)||!ids.some(x=>same(x,a.unitId)))fail(403,'Unidade não autorizada.');
    const p=m.normalizePolicy(a);
    await db.query('INSERT INTO flow_supervision_policies(unit_id,enabled,queue_limit,wait_minutes,device_minutes,workflow_limit) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(unit_id) DO UPDATE SET enabled=EXCLUDED.enabled,queue_limit=EXCLUDED.queue_limit,wait_minutes=EXCLUDED.wait_minutes,device_minutes=EXCLUDED.device_minutes,workflow_limit=EXCLUDED.workflow_limit,updated_at=now()',[a.unitId,p.enabled,p.queue_limit,p.wait_minutes,p.device_minutes,p.workflow_limit]);
    if(!p.enabled)await db.query("UPDATE flow_supervision_incidents SET resolved_at=now(),resolution='monitoring_disabled' WHERE unit_id=$1 AND resolved_at IS NULL",[a.unitId]);
    await audit(db,actor,[a.unitId],'policy',p);result={policy:p}
   }else if(a?.action==='acknowledge'){
    if(!id(a.incidentId))fail(400,'Alerta inválido.');
    const r=await db.query('UPDATE flow_supervision_incidents SET acknowledged_at=now(),acknowledged_by=$3 WHERE id=$1 AND unit_id=ANY($2::bigint[]) AND resolved_at IS NULL AND acknowledged_at IS NULL RETURNING unit_id',[a.incidentId,ids,actor.ref]);if(!r.rowCount){const existing=await db.query('SELECT 1 FROM flow_supervision_incidents WHERE id=$1 AND unit_id=ANY($2::bigint[]) AND resolved_at IS NULL AND acknowledged_at IS NOT NULL',[a.incidentId,ids]);if(!existing.rowCount)fail(404,'Alerta aberto não encontrado no seu escopo.');result={acknowledged:true,alreadyAcknowledged:true}}else{await audit(db,actor,[r.rows[0].unit_id],'acknowledge',{incidentId:a.incidentId});result={acknowledged:true}}
   }else{
    if(a?.action==='scan')await db.query('SELECT unit_id FROM flow_supervision_policies WHERE unit_id=ANY($1::bigint[]) ORDER BY unit_id FOR UPDATE',[ids]);
    const raw=await rawSnapshot(db,sc.selected),view=m.snapshot(raw),services=raw.services.map(x=>({id:x.id,unitId:x.unit_id,name:x.name,active:x.active})),destinations=raw.destinations.map(x=>({id:x.id,unitId:x.unit_id,name:x.name}));
    if(service&&!services.some(s=>same(s.id,service))||dest&&!destinations.some(d=>same(d.id,dest)))fail(403,'Serviço ou guichê não autorizado.');
    if(a?.action==='scan'){const changes=await reconcile(db,raw,view);result={...changes,view,incidents:await incidents(db,ids),policies:raw.policies,asOf:view.asOf}}
    else if(!a&&q.get('live')==='1')result={...sc,services,destinations,view,incidents:await incidents(db,ids),policies:raw.policies,filters:{days,serviceId:service||null,destinationId:dest||null}};
    else{
     const [hist,extra,alerts]=await Promise.all([history(db,ids,days,service,dest),supplements(db,ids,days,service),incidents(db,ids)]);
     if(a?.action==='export')await audit(db,actor,ids,'export',{days,serviceId:service||null,destinationId:dest||null});
     result={...sc,services,destinations,view,history:hist,supplements:extra,incidents:alerts,policies:raw.policies,filters:{days,serviceId:service||null,destinationId:dest||null}}
    }
   }
   await db.query('COMMIT');return send(res,200,result)
  }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e}finally{db.release()}
 }catch(e){if(e.code==='P1530')return send(res,403,{error:'Recurso não disponibilizado pelo Master para esta unidade.'});return send(res,e.status||503,{error:e.status?e.message:'Supervisão temporariamente indisponível.'})}
}
module.exports={handle,resolveScope,historySQL,history,reconcile,supplements,rawSnapshot};
