import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {exact,int,dateValid,fail} from './model.mjs';
const scope=(sql,o)=>sql`SELECT set_config('anna_auto.organization_id',${o},true)`,lock=(sql,o)=>sql`SELECT pg_advisory_xact_lock(hashtext(${o}))`;
const caseKeys='conditions,documents,scope',billingKeys='acceptance,amount,documentReference';
const check=(v,k)=>exact(v,k)&&Object.values(v).every(x=>typeof x==='boolean');
const transition=(p,k)=>{if(!['draft','reviewed','closed','cancelled'].includes(p.status)||!check(p.checklist,k)||(['reviewed','closed'].includes(p.status)&&!Object.values(p.checklist).every(Boolean)))fail(400,'Confira a situação e a lista de conferência.');};
export async function listInstitutional(sql,s,u){
 if(!isUuid(u))fail(400,'Selecione estabelecimento.');
 const o=s.organizationId;
 const [,unit,cases,billing]=await sql.transaction([scope(sql,o),sql`SELECT 1 FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND NOT public_enabled`,
 sql`SELECT case_id AS "caseId",revision,id,customer_id AS "customerId",contract_id AS "contractId",label,kind,deadline::text,status,checklist,created_at AS "createdAt" FROM anna_auto.pilot_institutional_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid ORDER BY case_id,revision LIMIT 501`,
 sql`SELECT b.billing_id AS "billingId",b.revision,b.id,b.case_id AS "caseId",b.case_revision AS "caseRevision",b.service_id AS "serviceId",b.status,b.checklist,b.created_at AS "createdAt",cs.order_code AS "orderCode",cs.total_cents AS "totalCents",cs.delivered_on::text AS "deliveredOn" FROM anna_auto.pilot_billing_revisions b JOIN anna_auto.pilot_contract_services cs ON cs.organization_id=b.organization_id AND cs.unit_id=b.unit_id AND cs.id=b.service_id WHERE b.organization_id=${o}::uuid AND b.unit_id=${u}::uuid ORDER BY billing_id,revision LIMIT 1001`]);
 if(!unit.length)fail(404,'Estabelecimento indisponível.');
 if(cases.length>500||billing.length>1000)fail(409,'Limite de histórico do piloto atingido.');
 return {cases,billing};
}
export async function mutateInstitutional(sql,s,type,p){
 if(!isUuid(p?.id)||!isUuid(p?.unitId)||!int(p?.revision,0,9))fail(400,'Confira identificação e revisão.');
 const o=s.organizationId,u=p.unitId,id=p.id,req=JSON.stringify(p);
 let q,seen;
 if(type==='institutional-case'){
  if(!isUuid(p.caseId))fail(400,'Confira processo.');
  transition(p,caseKeys);
  if(p.revision===0){
   if(!exact(p,'caseId,checklist,contractId,customerId,deadline,id,kind,label,revision,status,unitId')||id!==p.caseId||!isUuid(p.customerId)||(p.contractId!==null&&!isUuid(p.contractId))||!/^Processo fictício [0-9]{1,6}$/.test(p.label)||!['tender','institutional'].includes(p.kind)||!dateValid(p.deadline)||p.status!=='draft')fail(400,'Informe processo, cliente, prazo e referência fictícia.');
   q=sql`INSERT INTO anna_auto.pilot_institutional_revisions(organization_id,unit_id,case_id,revision,id,customer_id,contract_id,contract_revision,label,kind,deadline,status,checklist,request,actor)
   SELECT ${o}::uuid,${u}::uuid,${p.caseId}::uuid,1,${id}::uuid,${p.customerId}::uuid,${p.contractId}::uuid,CASE WHEN ${p.contractId}::uuid IS NULL THEN NULL ELSE 1 END,${p.label},${p.kind},${p.deadline}::date,'draft',${JSON.stringify(p.checklist)}::jsonb,${req}::jsonb,${s.subject}::uuid
   WHERE EXISTS(SELECT 1 FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND active AND NOT public_enabled)
   AND EXISTS(SELECT 1 FROM anna_auto.pilot_customers WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${p.customerId}::uuid AND (kind='public_body' OR (kind='company' AND ${p.kind}='institutional')))
   AND (${p.contractId}::uuid IS NULL OR EXISTS(SELECT 1 FROM anna_auto.pilot_contract_revisions r JOIN anna_auto.pilot_fleets f ON f.organization_id=r.organization_id AND f.unit_id=r.unit_id AND f.id=r.fleet_id WHERE r.organization_id=${o}::uuid AND r.unit_id=${u}::uuid AND r.contract_id=${p.contractId}::uuid AND r.revision=1 AND f.customer_id=${p.customerId}::uuid))
   AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_institutional_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND label=${p.label})
   AND (SELECT count(*) FROM anna_auto.pilot_institutional_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid)<500 ON CONFLICT DO NOTHING RETURNING id`;
  }else{
   if(!exact(p,'caseId,checklist,id,revision,status,unitId'))fail(400,'Confira revisão.');
   q=sql`INSERT INTO anna_auto.pilot_institutional_revisions(organization_id,unit_id,case_id,revision,id,customer_id,contract_id,contract_revision,label,kind,deadline,status,checklist,request,actor)
   SELECT r.organization_id,r.unit_id,r.case_id,r.revision+1,${id}::uuid,r.customer_id,r.contract_id,r.contract_revision,r.label,r.kind,r.deadline,${p.status},${JSON.stringify(p.checklist)}::jsonb,${req}::jsonb,${s.subject}::uuid FROM anna_auto.pilot_institutional_revisions r
   WHERE r.organization_id=${o}::uuid AND r.unit_id=${u}::uuid AND r.case_id=${p.caseId}::uuid AND r.revision=${p.revision}
   AND ((r.status='draft' AND ${p.status} IN('draft','reviewed','cancelled')) OR (r.status='reviewed' AND ${p.status} IN('closed','cancelled')))
   AND EXISTS(SELECT 1 FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND active AND NOT public_enabled)
   AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_institutional_revisions n WHERE n.organization_id=r.organization_id AND n.unit_id=r.unit_id AND n.case_id=r.case_id AND n.revision>r.revision)
   AND (${p.status} NOT IN('closed','cancelled') OR NOT EXISTS(SELECT 1 FROM (SELECT DISTINCT ON(billing_id) status FROM anna_auto.pilot_billing_revisions WHERE organization_id=r.organization_id AND unit_id=r.unit_id AND case_id=r.case_id ORDER BY billing_id,revision DESC) b WHERE b.status IN('draft','reviewed')))
   AND (SELECT count(*) FROM anna_auto.pilot_institutional_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid)<500 ON CONFLICT DO NOTHING RETURNING id`;
  }
  seen=sql`SELECT request=${req}::jsonb same FROM anna_auto.pilot_institutional_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`;
 }else if(type==='institutional-billing'){
  if(!isUuid(p.billingId))fail(400,'Confira dossiê.');
  transition(p,billingKeys);
  if(p.revision===0){
   if(!exact(p,'billingId,caseId,caseRevision,checklist,id,revision,serviceId,status,unitId')||id!==p.billingId||!isUuid(p.caseId)||!int(p.caseRevision,1,10)||!isUuid(p.serviceId)||p.status!=='draft')fail(400,'Selecione processo revisado e OS vinculada.');
   q=sql`INSERT INTO anna_auto.pilot_billing_revisions(organization_id,unit_id,billing_id,revision,id,case_id,case_revision,service_id,status,checklist,request,actor)
   SELECT r.organization_id,r.unit_id,${p.billingId}::uuid,1,${id}::uuid,r.case_id,r.revision,cs.id,'draft',${JSON.stringify(p.checklist)}::jsonb,${req}::jsonb,${s.subject}::uuid FROM anna_auto.pilot_institutional_revisions r
   JOIN anna_auto.pilot_contract_services cs ON cs.organization_id=r.organization_id AND cs.unit_id=r.unit_id AND cs.contract_id=r.contract_id AND cs.id=${p.serviceId}::uuid
   WHERE r.organization_id=${o}::uuid AND r.unit_id=${u}::uuid AND r.case_id=${p.caseId}::uuid AND r.revision=${p.caseRevision} AND r.status='reviewed'
   AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_institutional_revisions n WHERE n.organization_id=r.organization_id AND n.unit_id=r.unit_id AND n.case_id=r.case_id AND n.revision>r.revision)
   AND EXISTS(SELECT 1 FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND active AND NOT public_enabled)
   AND (SELECT count(*) FROM anna_auto.pilot_billing_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid)<1000 ON CONFLICT DO NOTHING RETURNING id`;
  }else{
   if(!exact(p,'billingId,checklist,id,revision,status,unitId'))fail(400,'Confira revisão.');
   q=sql`INSERT INTO anna_auto.pilot_billing_revisions(organization_id,unit_id,billing_id,revision,id,case_id,case_revision,service_id,status,checklist,request,actor)
   SELECT b.organization_id,b.unit_id,b.billing_id,b.revision+1,${id}::uuid,b.case_id,b.case_revision,b.service_id,${p.status},${JSON.stringify(p.checklist)}::jsonb,${req}::jsonb,${s.subject}::uuid FROM anna_auto.pilot_billing_revisions b
   WHERE b.organization_id=${o}::uuid AND b.unit_id=${u}::uuid AND b.billing_id=${p.billingId}::uuid AND b.revision=${p.revision}
   AND ((b.status='draft' AND ${p.status} IN('draft','reviewed','cancelled')) OR (b.status='reviewed' AND ${p.status} IN('closed','cancelled')))
   AND EXISTS(SELECT 1 FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND active AND NOT public_enabled)
   AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_billing_revisions n WHERE n.organization_id=b.organization_id AND n.unit_id=b.unit_id AND n.billing_id=b.billing_id AND n.revision>b.revision)
   AND (SELECT count(*) FROM anna_auto.pilot_billing_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid)<1000 ON CONFLICT DO NOTHING RETURNING id`;
  }
  seen=sql`SELECT request=${req}::jsonb same FROM anna_auto.pilot_billing_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`;
 }else fail(404,'Operação indisponível.');
 try{const [,,inserted,replayed]=await sql.transaction([scope(sql,o),lock(sql,o),q,seen]);if(replayed.length!==1||!replayed[0].same)fail(409,'Confira situação, revisão, vínculo, duplicidade, pendências e piloto ativo.');return {saved:true,id,replayed:!inserted.length};}catch(e){if(['23503','23505','23514','40001'].includes(e?.code))fail(409,'Registro conflitante. Atualize.');throw e;}
}
