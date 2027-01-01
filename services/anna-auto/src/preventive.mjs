import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {exact,int,fail,dateValid,civil} from './model.mjs';
const scope=(sql,o)=>sql`SELECT set_config('anna_auto.organization_id',${o},true)`,lock=(sql,o)=>sql`SELECT pg_advisory_xact_lock(hashtext(${o}))`;
export const preventiveCategories=['oil','filters','tires','brakes','general','other'];
const nullable=(v,f)=>v===null||f(v);
export function validatePreventive(type,p){
 if(!isUuid(p?.id)||!isUuid(p?.unitId)||!isUuid(p?.planId)||!int(p?.revision,0,99))fail(400,'Confira plano e versão.');
 if(type==='preventive-save'){
  if(!exact(p,'category,dueDay,dueKm,id,intervalDays,intervalKm,planId,reminderEnabled,revision,unitId,vehicleId')||!isUuid(p.vehicleId)||!preventiveCategories.includes(p.category)||!nullable(p.dueDay,dateValid)||!nullable(p.dueKm,n=>int(n,0,3000000))||!nullable(p.intervalDays,n=>int(n,1,730))||!nullable(p.intervalKm,n=>int(n,1,100000))||(p.dueDay===null&&p.dueKm===null)||(p.intervalDays!==null&&p.dueDay===null)||(p.intervalKm!==null&&p.dueKm===null)||typeof p.reminderEnabled!=='boolean'||((p.revision===0)!==(p.id===p.planId)))fail(400,'Informe veículo fictício, serviço, data ou km e intervalos opcionais correspondentes.');
 }else if(type==='preventive-complete'){
  if(!exact(p,'confirmed,id,planId,revision,unitId')||p.confirmed!==true||p.revision===0||p.id===p.planId)fail(400,'Confirme a realização do serviço.');
 }else if(type==='preventive-toggle'){
  if(!exact(p,'active,id,planId,revision,unitId')||typeof p.active!=='boolean'||p.revision===0||p.id===p.planId)fail(400,'Confira situação do plano.');
 }else fail(404,'Operação indisponível.');
 return p;
}
export function preventiveStatus(p,m,today){
 const day=!!p.dueDay&&today>=p.dueDay,km=p.dueKm!==null&&m.odometer>=p.dueKm;
 return {status:!p.active?'inactive':day||km?'due':'planned',dueByDate:day,dueByKm:km,showReminder:p.active&&p.reminderEnabled&&(day||km)};
}
export async function listPreventive(sql,s,u,clock=()=>new Date()){
 if(!isUuid(u))fail(400,'Selecione estabelecimento.');
 const o=s.organizationId,today=civil(clock());
 const [,unit,revisions,meters]=await sql.transaction([scope(sql,o),sql`SELECT 1 FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND NOT public_enabled AND name ILIKE '%fictícia%'`,
 sql`SELECT plan_id AS "planId",revision,id,vehicle_id AS "vehicleId",category,action,due_day::text AS "dueDay",due_km AS "dueKm",interval_days AS "intervalDays",interval_km AS "intervalKm",active,reminder_enabled AS "reminderEnabled",completed_day::text AS "completedDay",completed_km AS "completedKm",created_at AS "createdAt" FROM anna_auto.pilot_preventive_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid ORDER BY plan_id,revision LIMIT 1001`,
 sql`SELECT vehicle_id AS "vehicleId",odometer,recorded_at AS "recordedAt",source FROM anna_auto.pilot_preventive_meter WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid ORDER BY vehicle_id LIMIT 1001`]);
 if(!unit.length)fail(404,'Estabelecimento indisponível.');
 if(revisions.length>1000||meters.length>1000)fail(409,'Limite do piloto atingido.');
 const byVehicle=new Map(meters.map(x=>[x.vehicleId,x])),latest=Object.values(Object.fromEntries(revisions.map(x=>[x.planId,x])));
 return {today,revisions,meters,plans:latest.map(p=>({...p,...preventiveStatus(p,byVehicle.get(p.vehicleId),today)}))};
}
export async function mutatePreventive(sql,s,type,p,clock=()=>new Date()){
 validatePreventive(type,p);const o=s.organizationId,u=p.unitId,id=p.id,c=p.planId,req=JSON.stringify(p),today=civil(clock());
 let query;
 if(type==='preventive-save'&&p.revision===0){
  query=sql`INSERT INTO anna_auto.pilot_preventive_revisions(organization_id,unit_id,plan_id,revision,id,vehicle_id,category,action,due_day,due_km,interval_days,interval_km,active,reminder_enabled,request,actor)
  SELECT ${o}::uuid,${u}::uuid,${c}::uuid,1,${id}::uuid,${p.vehicleId}::uuid,${p.category},'create',${p.dueDay}::date,${p.dueKm}::int,${p.intervalDays}::int,${p.intervalKm}::int,true,${p.reminderEnabled},${req}::jsonb,${s.subject}::uuid
  WHERE EXISTS(SELECT 1 FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND active AND NOT public_enabled AND name ILIKE '%fictícia%')
  AND EXISTS(SELECT 1 FROM anna_auto.pilot_vehicles WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${p.vehicleId}::uuid)
  AND (SELECT count(*) FROM anna_auto.pilot_preventive_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND revision=1)<100
  AND (SELECT count(*) FROM anna_auto.pilot_preventive_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid)<1000 ON CONFLICT DO NOTHING RETURNING id`;
 }else{
  const edit=type==='preventive-save',complete=type==='preventive-complete',action=edit?'edit':complete?'complete':'toggle';
  query=sql`INSERT INTO anna_auto.pilot_preventive_revisions(organization_id,unit_id,plan_id,revision,id,vehicle_id,category,action,due_day,due_km,interval_days,interval_km,active,reminder_enabled,completed_day,completed_km,request,actor)
  SELECT r.organization_id,r.unit_id,r.plan_id,r.revision+1,${id}::uuid,r.vehicle_id,CASE WHEN ${edit} THEN ${p.category??null} ELSE r.category END,${action},
  CASE WHEN ${edit} THEN ${p.dueDay??null}::date WHEN ${complete} AND (r.interval_days IS NOT NULL OR r.interval_km IS NOT NULL) THEN ${today}::date+r.interval_days ELSE r.due_day END,
  CASE WHEN ${edit} THEN ${p.dueKm??null}::int WHEN ${complete} AND (r.interval_days IS NOT NULL OR r.interval_km IS NOT NULL) THEN m.odometer+r.interval_km ELSE r.due_km END,
  CASE WHEN ${edit} THEN ${p.intervalDays??null}::int ELSE r.interval_days END,
  CASE WHEN ${edit} THEN ${p.intervalKm??null}::int ELSE r.interval_km END,
  CASE WHEN ${complete} THEN r.interval_days IS NOT NULL OR r.interval_km IS NOT NULL WHEN ${edit} THEN r.active ELSE ${p.active??null}::boolean END,
  CASE WHEN ${edit} THEN ${p.reminderEnabled??null}::boolean ELSE r.reminder_enabled END,
  CASE WHEN ${complete} THEN ${today}::date ELSE NULL END,CASE WHEN ${complete} THEN m.odometer ELSE NULL END,${req}::jsonb,${s.subject}::uuid
  FROM anna_auto.pilot_preventive_revisions r JOIN anna_auto.pilot_preventive_meter m ON m.organization_id=r.organization_id AND m.unit_id=r.unit_id AND m.vehicle_id=r.vehicle_id
  WHERE r.organization_id=${o}::uuid AND r.unit_id=${u}::uuid AND r.plan_id=${c}::uuid AND r.revision=${p.revision}
  AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_preventive_revisions newer WHERE newer.organization_id=r.organization_id AND newer.unit_id=r.unit_id AND newer.plan_id=r.plan_id AND newer.revision>r.revision)
  AND EXISTS(SELECT 1 FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND active AND NOT public_enabled AND name ILIKE '%fictícia%')
  AND (NOT ${edit} OR r.vehicle_id=${p.vehicleId??null}::uuid)
  AND (NOT ${complete} OR (r.active AND COALESCE(m.odometer+r.interval_km,0)<=3000000 AND COALESCE(${today}::date+r.interval_days,DATE '2000-01-01')<=DATE '2099-12-31'))
  AND (${edit} OR ${complete} OR (r.active IS DISTINCT FROM ${p.active??null}::boolean AND (r.action<>'complete' OR r.interval_days IS NOT NULL OR r.interval_km IS NOT NULL)))
  AND (SELECT count(*) FROM anna_auto.pilot_preventive_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid)<1000 ON CONFLICT DO NOTHING RETURNING id`;
 }
 const seen=sql`SELECT request=${req}::jsonb same FROM anna_auto.pilot_preventive_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`;
 try{const [,,inserted,replayed]=await sql.transaction([scope(sql,o),lock(sql,o),query,seen]);if(replayed.length!==1||!replayed[0].same)fail(409,'Plano alterado, veículo inválido, limite atingido ou piloto inativo. Atualize antes de tentar novamente.');return {saved:true,id,replayed:!inserted.length};}catch(e){if(['23503','23505','23514','40001'].includes(e?.code))fail(409,'Registro conflitante. Atualize.');throw e;}
}
