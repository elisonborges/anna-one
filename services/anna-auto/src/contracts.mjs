import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {exact,int,fail} from './model.mjs';
const scope=(sql,o)=>sql`SELECT set_config('anna_auto.organization_id',${o},true)`,lock=(sql,o)=>sql`SELECT pg_advisory_xact_lock(hashtext(${o}))`;
const day=v=>typeof v==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
export async function listContracts(sql,s,u){
 if(!isUuid(u))fail(400,'Selecione estabelecimento.');
 const o=s.organizationId;
 const [,unit,contracts,services]=await sql.transaction([scope(sql,o),sql`SELECT 1 FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND NOT public_enabled`,
 sql`SELECT contract_id AS "contractId",revision,id,fleet_id AS "fleetId",label,starts_on::text AS "startsOn",ends_on::text AS "endsOn",ceiling_cents AS "ceilingCents",interval_days AS "intervalDays",interval_km AS "intervalKm",active FROM anna_auto.pilot_contract_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid ORDER BY contract_id,revision LIMIT 201`,
 sql`SELECT id,contract_id AS "contractId",intake_id AS "intakeId",workshop_revision AS "workshopRevision",total_cents AS "totalCents",order_code AS "orderCode",delivered_on::text AS "deliveredOn" FROM anna_auto.pilot_contract_services WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid ORDER BY created_at LIMIT 1001`]);
 if(!unit.length)fail(404,'Estabelecimento indisponível.');
 if(contracts.length>200||services.length>1000)fail(409,'Limite do piloto atingido.');
 return {contracts,services};
}
export async function mutateContract(sql,s,type,p){
 if(!isUuid(p?.id)||!isUuid(p?.unitId)||!isUuid(p?.contractId))fail(400,'Confira a identificação do contrato.');
 const o=s.organizationId,u=p.unitId,id=p.id,c=p.contractId,req=JSON.stringify(p);
 let query,seen;
 if(type==='contract-save'){
  if(!exact(p,'ceilingCents,contractId,endsOn,fleetId,id,intervalDays,intervalKm,label,startsOn,unitId')||id!==c||!isUuid(p.fleetId)||!/^Contrato fictício [0-9]{1,6}$/.test(p.label)||!day(p.startsOn)||!day(p.endsOn)||p.startsOn>p.endsOn||!int(p.ceilingCents,1,1000000000)||!int(p.intervalDays,1,730)||!int(p.intervalKm,100,100000))fail(400,'Confira frota, referência fictícia, vigência, limite e intervalos.');
  query=sql`INSERT INTO anna_auto.pilot_contract_revisions(organization_id,unit_id,contract_id,revision,id,fleet_id,label,starts_on,ends_on,ceiling_cents,interval_days,interval_km,active,request,actor)
  SELECT ${o}::uuid,${u}::uuid,${c}::uuid,1,${id}::uuid,${p.fleetId}::uuid,${p.label},${p.startsOn}::date,${p.endsOn}::date,${p.ceilingCents},${p.intervalDays},${p.intervalKm},true,${req}::jsonb,${s.subject}::uuid
  WHERE EXISTS(SELECT 1 FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND active AND NOT public_enabled)
  AND EXISTS(SELECT 1 FROM anna_auto.pilot_fleets f JOIN anna_auto.pilot_customers k ON k.organization_id=f.organization_id AND k.unit_id=f.unit_id AND k.id=f.customer_id WHERE f.organization_id=${o}::uuid AND f.unit_id=${u}::uuid AND f.id=${p.fleetId}::uuid AND k.kind IN('company','public_body'))
  AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_contract_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND label=${p.label})
  AND (SELECT count(*) FROM anna_auto.pilot_contract_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND revision=1)<100 ON CONFLICT DO NOTHING RETURNING id`;
 } else if(type==='contract-close'){
  if(!exact(p,'contractId,id,unitId')||id===c)fail(400,'Confira encerramento.');
  query=sql`INSERT INTO anna_auto.pilot_contract_revisions(organization_id,unit_id,contract_id,revision,id,fleet_id,label,starts_on,ends_on,ceiling_cents,interval_days,interval_km,active,request,actor)
  SELECT organization_id,unit_id,contract_id,2,${id}::uuid,fleet_id,label,starts_on,ends_on,ceiling_cents,interval_days,interval_km,false,${req}::jsonb,${s.subject}::uuid FROM anna_auto.pilot_contract_revisions r
  WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND contract_id=${c}::uuid AND revision=1 AND active
  AND EXISTS(SELECT 1 FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND active AND NOT public_enabled)
  ON CONFLICT DO NOTHING RETURNING id`;
 } else if(type==='contract-service'){
  if(!exact(p,'contractId,id,intakeId,unitId,workshopRevision')||!isUuid(p.intakeId)||!int(p.workshopRevision,1,50))fail(400,'Selecione a OS entregue.');
  query=sql`INSERT INTO anna_auto.pilot_contract_services(organization_id,unit_id,id,contract_id,contract_revision,intake_id,workshop_revision,total_cents,order_code,delivered_on,request,actor)
  SELECT r.organization_id,r.unit_id,${id}::uuid,r.contract_id,1,w.intake_id,w.revision,((w.snapshot->'quote'->>'totalCents')::int+COALESCE((SELECT sum((x->>'qty')::int*(x->>'unitCents')::int) FROM jsonb_array_elements(COALESCE(w.snapshot->'supplements','[]'::jsonb)) x),0))::int,w.snapshot->'order'->>'code',(w.created_at AT TIME ZONE 'America/Fortaleza')::date,${req}::jsonb,${s.subject}::uuid
  FROM anna_auto.pilot_contract_revisions r
  JOIN anna_auto.pilot_intakes i ON i.organization_id=r.organization_id AND i.unit_id=r.unit_id AND i.id=${p.intakeId}::uuid
  JOIN anna_auto.pilot_vehicles v ON v.organization_id=i.organization_id AND v.unit_id=i.unit_id AND v.id=i.vehicle_id AND v.fleet_id=r.fleet_id
  JOIN anna_auto.pilot_workshop_events w ON w.organization_id=i.organization_id AND w.unit_id=i.unit_id AND w.intake_id=i.id AND w.revision=${p.workshopRevision}
  WHERE r.organization_id=${o}::uuid AND r.unit_id=${u}::uuid AND r.contract_id=${c}::uuid AND r.revision=1 AND r.active
  AND EXISTS(SELECT 1 FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND active AND NOT public_enabled)
  AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_contract_revisions r2 WHERE r2.organization_id=r.organization_id AND r2.unit_id=r.unit_id AND r2.contract_id=r.contract_id AND r2.revision=2)
  AND w.snapshot->'order'->>'status'='delivered' AND w.snapshot->'quote'->>'status'='approved'
  AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_workshop_events w2 WHERE w2.organization_id=w.organization_id AND w2.unit_id=w.unit_id AND w2.intake_id=w.intake_id AND w2.revision>w.revision)
  AND (w.created_at AT TIME ZONE 'America/Fortaleza')::date BETWEEN r.starts_on AND r.ends_on
  AND ((w.snapshot->'quote'->>'totalCents')::int+COALESCE((SELECT sum((x->>'qty')::int*(x->>'unitCents')::int) FROM jsonb_array_elements(COALESCE(w.snapshot->'supplements','[]'::jsonb)) x),0))::int+COALESCE((SELECT sum(total_cents) FROM anna_auto.pilot_contract_services WHERE organization_id=r.organization_id AND unit_id=r.unit_id AND contract_id=r.contract_id),0)<=r.ceiling_cents
  AND (SELECT count(*) FROM anna_auto.pilot_contract_services WHERE organization_id=r.organization_id AND unit_id=r.unit_id)<1000 ON CONFLICT DO NOTHING RETURNING id`;
 }else fail(404,'Operação indisponível.');
 seen=type==='contract-service'?sql`SELECT request=${req}::jsonb same FROM anna_auto.pilot_contract_services WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`:sql`SELECT request=${req}::jsonb same FROM anna_auto.pilot_contract_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`;
 try{const [,,,inserted,replayed]=await sql.transaction([scope(sql,o),lock(sql,o),sql`SELECT 1`,query,seen]);
 if(replayed.length!==1||!replayed[0].same)fail(409,'Confira vigência, frota, saldo, situação da OS, duplicidade e piloto ativo.');
 return {saved:true,id,replayed:!inserted.length};
 }catch(e){if(['23503','23505','23514','40001'].includes(e?.code))fail(409,'Registro conflitante. Atualize.');throw e;}
}
