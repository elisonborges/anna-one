import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {exact,int,fail,dateValid,civil} from './model.mjs';
const scope=(sql,o)=>sql`SELECT set_config('anna_auto.organization_id',${o},true)`,lock=(sql,o)=>sql`SELECT pg_advisory_xact_lock(hashtext(${o}))`;
const extra={term:['days','scope','reason'],return_open:['reason','odometer'],assessment:['caseId','finding','decision'],return_close:['caseId','resolution'],followup:['result','dueDay']};
const termScopes=['services','parts','both'],termReasons=['initial','correction'];
const returnReasons=['same_symptom','new_symptom','quality','scheduled_review','other'];
const findings=['same_issue','different_issue','not_reproduced','inspection_required'];
const decisions=['pending','covered_by_registered_term','separate_service','manual_review'];
const resolutions=['adjusted','repaired','orientation','new_quote','not_reproduced'];
const followupResults=['pending','contacted','satisfied','needs_attention','closed'];
const addDays=(day,n)=>new Date(Date.parse(day+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
export function validateAftercare(p,clock=()=>new Date()){
 if(!isUuid(p?.id)||!isUuid(p?.unitId)||!isUuid(p?.intakeId)||!int(p?.revision,0,49)||!Object.hasOwn(extra,p?.action)||!exact(p,['action','id','intakeId','revision','unitId',...extra[p.action]].sort().join(',')))fail(400,'Confira a OS, a revisão e os campos do pós-venda.');
 switch(p.action){
 case 'term':if(!int(p.days,1,365)||!termScopes.includes(p.scope)||!termReasons.includes(p.reason))fail(400,'Informe prazo adicional de 1 a 365 dias e escopo.');break;
 case 'return_open':if(!returnReasons.includes(p.reason)||!int(p.odometer,0,3000000))fail(400,'Informe motivo do retorno e km fictício.');break;
 case 'assessment':if(!isUuid(p.caseId)||!findings.includes(p.finding)||!decisions.includes(p.decision)||(p.finding==='inspection_required'&&p.decision!=='pending')||(p.decision==='covered_by_registered_term'&&p.finding!=='same_issue'))fail(400,'Confira a análise técnica.');break;
 case 'return_close':if(!isUuid(p.caseId)||!resolutions.includes(p.resolution))fail(400,'Informe resolução do retorno.');break;
 case 'followup':{const today=civil(clock());const needsDate=['pending','needs_attention'].includes(p.result);if(!followupResults.includes(p.result)||(needsDate?(!dateValid(p.dueDay)||p.dueDay<today||p.dueDay>addDays(today,90)):p.dueDay!==null))fail(400,'Informe situação e, se pendente, data nos próximos 90 dias.');break;}
 }
 return p;
}
// Domain model only; delivery facts are obtained from the immutable workshop event, never from the request.
export function aftercareTransition(previous,p,source,today){
 const state=previous?structuredClone(previous):{orderCode:source.orderCode,deliveryDay:source.deliveryDay,term:null,returns:[],followup:null};
 const conflict=m=>fail(409,m);
 if(state.orderCode!==source.orderCode||state.deliveryDay!==source.deliveryDay)conflict('OS original divergente.');
 if(p.action==='term'){
  if((state.term?'correction':'initial')!==p.reason)conflict('Confira a revisão do prazo registrado.');
  if(state.term&&state.term.days===p.days&&state.term.scope===p.scope)conflict('Prazo e escopo já registrados.');
  state.term={days:p.days,scope:p.scope,startsOn:source.deliveryDay,endsOn:addDays(source.deliveryDay,p.days),registeredOn:today,reason:p.reason};
 }else if(p.action==='return_open'){
  if(state.returns.length>=8||state.returns.some(x=>x.status!=='closed'))conflict('Conclua o retorno em aberto antes de registrar outro.');
  const min=Math.max(source.minOdometer,...state.returns.map(x=>x.odometer));if(p.odometer<min)conflict('Quilometragem menor que o histórico do veículo.');
  state.returns.push({id:p.id,code:'RT-'+p.id.replaceAll('-','').slice(0,8).toUpperCase(),status:'received',reason:p.reason,odometer:p.odometer,openedOn:today,term:state.term?structuredClone(state.term):null,termAtOpening:!state.term?'not_registered':today<=state.term.endsOn?'within':'outside',assessment:null,resolution:null,closedOn:null});
 }else if(p.action==='assessment'||p.action==='return_close'){
  const r=state.returns.find(x=>x.id===p.caseId);
  if(!r||r.status==='closed')conflict('Retorno não encontrado ou já encerrado.');
  if(p.action==='assessment'){
   // No automatic refusal, even outside the recorded administrative term. A coverage classification is a manual pilot decision.
   if(p.decision==='covered_by_registered_term'&&!r.term)conflict('Não há prazo adicional registrado na abertura; use análise manual.');
   r.assessment={finding:p.finding,decision:p.decision,day:today};r.status=p.decision==='pending'?'received':'assessed';
  }else{
   if(r.status!=='assessed'||!r.assessment||r.assessment.decision==='pending')conflict('Conclua a análise antes de resolver o retorno.');
   r.resolution=p.resolution;r.status='closed';r.closedOn=today;
  }
 }else if(p.action==='followup'){
  state.followup={result:p.result,dueDay:p.dueDay,day:today};
 }else conflict('Ação não reconhecida.');
 return state;
}
export async function listAftercare(sql,s,u){
 if(!isUuid(u))fail(400,'Selecione o estabelecimento.');
 const o=s.organizationId;
 const [,unit,rows]=await sql.transaction([scope(sql,o),sql`SELECT 1 FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND NOT public_enabled`,sql`SELECT intake_id AS "intakeId",revision,id,action,snapshot,created_at AS "createdAt" FROM anna_auto.pilot_aftercare_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid ORDER BY intake_id,revision LIMIT 501`]);
 if(!unit.length)fail(404,'Estabelecimento indisponível.');
 if(rows.length>500)fail(409,'Limite do histórico de pós-venda atingido.');
 return rows;
}
export async function mutateAftercare(sql,s,raw,clock=()=>new Date()){
 const p=validateAftercare(raw,clock),o=s.organizationId,u=p.unitId,i=p.intakeId,id=p.id,req=JSON.stringify(p),today=civil(clock());
 const inspect=()=>sql.transaction([scope(sql,o),
  sql`SELECT id,request=${req}::jsonb same FROM anna_auto.pilot_aftercare_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`,
  sql`SELECT revision,snapshot,delivery_revision AS "deliveryRevision" FROM anna_auto.pilot_aftercare_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND intake_id=${i}::uuid ORDER BY revision DESC LIMIT 1`,
  sql`SELECT w.revision,w.snapshot->'order'->>'code' AS "orderCode",w.created_at AS "deliveredAt",GREATEST(v.odometer,(SELECT max(j.odometer) FROM anna_auto.pilot_intakes j WHERE j.organization_id=n.organization_id AND j.unit_id=n.unit_id AND j.vehicle_id=n.vehicle_id)) AS "minOdometer"
   FROM anna_auto.pilot_workshop_events w JOIN anna_auto.pilot_intakes n ON n.organization_id=w.organization_id AND n.unit_id=w.unit_id AND n.id=w.intake_id JOIN anna_auto.pilot_vehicles v ON v.organization_id=n.organization_id AND v.unit_id=n.unit_id AND v.id=n.vehicle_id
   WHERE w.organization_id=${o}::uuid AND w.unit_id=${u}::uuid AND w.intake_id=${i}::uuid AND w.action='deliver' AND w.snapshot->'order'->>'status'='delivered' LIMIT 2`]);
 const [,seen,latest,delivered]=await inspect();
 if(seen.length){if(!seen[0].same)fail(409,'Identificador já utilizado.');return {saved:true,id,replayed:true}}
 if(delivered.length!==1)fail(409,'Somente uma OS efetivamente entregue pode ter pós-venda.');
 const d=delivered[0],deliveryDay=civil(new Date(d.deliveredAt));
 if(!/^OS-[A-F0-9]{8}$/.test(d.orderCode)||today<deliveryDay||(latest[0]?.revision||0)!==p.revision||(latest.length&&latest[0].deliveryRevision!==d.revision))fail(409,'OS original ou revisão divergente. Atualize.');
 const next=aftercareTransition(latest[0]?.snapshot,p,{orderCode:d.orderCode,deliveryDay,minOdometer:Number(d.minOdometer)},today),snapshot=JSON.stringify(next),km=p.action==='return_open'?p.odometer:null;
 try{
  const [,,inserted,replayed]=await sql.transaction([scope(sql,o),lock(sql,o),
  sql`INSERT INTO anna_auto.pilot_aftercare_events(organization_id,unit_id,intake_id,delivery_revision,revision,id,action,request,snapshot,actor)
  SELECT ${o}::uuid,${u}::uuid,${i}::uuid,${d.revision},${p.revision+1},${id}::uuid,${p.action},${req}::jsonb,${snapshot}::jsonb,${s.subject}::uuid
  WHERE EXISTS(SELECT 1 FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND active AND NOT public_enabled)
   AND EXISTS(SELECT 1 FROM anna_auto.pilot_workshop_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND intake_id=${i}::uuid AND revision=${d.revision} AND action='deliver' AND snapshot->'order'->>'status'='delivered')
   AND COALESCE((SELECT max(revision) FROM anna_auto.pilot_aftercare_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND intake_id=${i}::uuid),0)=${p.revision}
   AND (SELECT count(*) FROM anna_auto.pilot_aftercare_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid)<500
   AND (${km}::int IS NULL OR NOT EXISTS(SELECT 1 FROM anna_auto.pilot_intakes j JOIN anna_auto.pilot_intakes n ON n.organization_id=j.organization_id AND n.unit_id=j.unit_id AND n.vehicle_id=j.vehicle_id WHERE n.organization_id=${o}::uuid AND n.unit_id=${u}::uuid AND n.id=${i}::uuid AND j.odometer>${km}::int))
   ON CONFLICT DO NOTHING RETURNING id`,
  sql`SELECT id,request=${req}::jsonb same FROM anna_auto.pilot_aftercare_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`]);
  if(replayed.length!==1||!replayed[0].same)fail(409,'Revisão conflitante, km alterado, limite ou unidade inativa. Atualize.');
  return {saved:true,id,replayed:!inserted.length};
 }catch(e){if(['23503','23505','23514','40001'].includes(e?.code))fail(409,'Registro conflitante. Atualize o pós-venda.');throw e;}
}
