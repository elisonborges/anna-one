import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {exact,int,fail} from './model.mjs';
import {ITEMS} from './workshop.mjs';
const scope=(sql,o)=>sql`SELECT set_config('anna_auto.organization_id',${o},true)`,lock=(sql,o)=>sql`SELECT pg_advisory_xact_lock(hashtext(${o}))`;
const roles=['mechanic','assistant','electrical','tires','advisor','other'],activeStatuses=['assigned','working','paused'];
const validLabel=v=>typeof v==='string'&&/^Profissional fictício [0-9]{1,6}$/.test(v);
const conflicts=e=>['23503','23505','23514','40001'].includes(e?.code);
export function validateTeam(type,p){
 if(!isUuid(p?.id)||!isUuid(p?.unitId)||!isUuid(p?.professionalId)||!int(p?.revision,0,98))fail(400,'Confira identificação do profissional e revisão.');
 if(type==='team-save'){if(!exact(p,'hourlyCents,id,label,professionalId,revision,role,unitId')||!validLabel(p.label)||!roles.includes(p.role)||!int(p.hourlyCents,0,1000000)||(!p.revision&&p.id!==p.professionalId))fail(400,'Use identificação fictícia, função e custo/hora estimado válido.');}
 else if(type==='team-toggle'){if(!exact(p,'active,id,professionalId,revision,unitId')||typeof p.active!=='boolean'||p.revision<1)fail(400,'Confira o status do profissional.');}
 else fail(404,'Operação indisponível.');
 return p;
}
export async function listTeam(sql,s,u){
 if(!isUuid(u))fail(400,'Selecione estabelecimento.');
 const o=s.organizationId;
 const [,unit,staff,labor]=await sql.transaction([scope(sql,o),sql`SELECT 1 FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND NOT public_enabled`,sql`SELECT professional_id AS "professionalId",revision,id,label,role,hourly_cents AS "hourlyCents",active,created_at AS "createdAt" FROM anna_auto.pilot_team_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid ORDER BY professional_id,revision LIMIT 501`,sql`SELECT assignment_id AS "assignmentId",revision,id,intake_id AS "intakeId",item_index AS "itemIndex",professional_id AS "professionalId",workshop_revision AS "workshopRevision",action,status,snapshot,created_at AS "createdAt" FROM anna_auto.pilot_labor_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid ORDER BY assignment_id,revision LIMIT 1001`]);
 if(!unit.length)fail(404,'Estabelecimento indisponível.');
 if(staff.length>500||labor.length>1000)fail(409,'Limite do histórico fictício atingido.');
 return {staff,labor};
}
export async function mutateTeam(sql,s,type,raw){
 const p=validateTeam(type,raw),o=s.organizationId,u=p.unitId,id=p.id,f=p.professionalId,req=JSON.stringify(p);
 const [,seen,latest]=await sql.transaction([scope(sql,o),sql`SELECT id,request=${req}::jsonb same FROM anna_auto.pilot_team_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`,sql`SELECT revision,label,role,hourly_cents AS "hourlyCents",active FROM anna_auto.pilot_team_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND professional_id=${f}::uuid ORDER BY revision DESC LIMIT 1`]);
 if(seen.length){if(!seen[0].same)fail(409,'Identificador já utilizado.');return {saved:true,id,replayed:true}}
 const old=latest[0];if((old?.revision||0)!==p.revision)fail(409,'Cadastro alterado. Atualize.');
 const next=type==='team-save'?{label:p.label,role:p.role,hourlyCents:p.hourlyCents,active:old?.active??true}:{...old,active:p.active};
 if(type==='team-save'&&old&&(old.label!==p.label||(old.role===p.role&&old.hourlyCents===p.hourlyCents)))fail(409,'Identificação imutável ou nenhum dado alterado.');
 if(type==='team-toggle'&&(!old||old.active===p.active))fail(409,'Status já registrado.');
 try{
 const [,,inserted,replayed]=await sql.transaction([scope(sql,o),lock(sql,o),
 sql`INSERT INTO anna_auto.pilot_team_revisions(organization_id,unit_id,professional_id,revision,id,label,role,hourly_cents,active,request,actor)
 SELECT ${o}::uuid,${u}::uuid,${f}::uuid,${p.revision+1},${id}::uuid,${next.label},${next.role},${next.hourlyCents},${next.active},${req}::jsonb,${s.subject}::uuid
 WHERE EXISTS(SELECT 1 FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND active AND NOT public_enabled)
 AND COALESCE((SELECT max(revision) FROM anna_auto.pilot_team_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND professional_id=${f}::uuid),0)=${p.revision}
 AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_team_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND label=${next.label} AND professional_id<>${f}::uuid)
 AND (${p.revision}>0 OR (SELECT count(DISTINCT professional_id) FROM anna_auto.pilot_team_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid)<50)
 AND (SELECT count(*) FROM anna_auto.pilot_team_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid)<500
 AND (${next.active} OR NOT EXISTS(SELECT 1 FROM (SELECT DISTINCT ON(assignment_id) status FROM anna_auto.pilot_labor_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND professional_id=${f}::uuid ORDER BY assignment_id,revision DESC) x WHERE status IN('assigned','working','paused')))
 ON CONFLICT DO NOTHING RETURNING id`,
 sql`SELECT id,request=${req}::jsonb same FROM anna_auto.pilot_team_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`]);
 if(replayed.length!==1||!replayed[0].same)fail(409,'Cadastro conflitante, profissional com serviços abertos, limite ou unidade inativa.');
 return {saved:true,id,replayed:!inserted.length};
 }catch(e){if(conflicts(e))fail(409,'Registro conflitante. Atualize.');throw e;}
}
export function validateLabor(p){
 if(!isUuid(p?.id)||!isUuid(p?.unitId)||!isUuid(p?.assignmentId)||!int(p?.revision,0,49)||!int(p?.workshopRevision,1,50))fail(400,'Confira atribuição e revisões.');
 if(p.action==='assign'){if(!exact(p,'action,assignmentId,id,intakeId,itemIndex,professionalId,professionalRevision,revision,unitId,workshopRevision')||p.revision!==0||p.assignmentId!==p.id||!isUuid(p.intakeId)||!isUuid(p.professionalId)||!int(p.itemIndex,0,7)||!int(p.professionalRevision,1,99))fail(400,'Selecione OS, item e profissional.');}
 else if(!['start','pause','resume','complete','cancel'].includes(p.action)||!exact(p,'action,assignmentId,id,revision,unitId,workshopRevision')||p.revision<1)fail(400,'Operação de mão de obra inválida.');
 return p;
}
const estimated=(ms,hourly)=>Math.round(ms*hourly/3600000);
export function laborTransition(previous,p,source,now){
 const conflict=m=>fail(409,m),order=source.workshop?.order,quote=source.workshop?.quote;
 if(!order||!quote||quote.status!=='approved'||order.quoteNumber!==quote.number||!['waiting','working'].includes(order.status)||order.done[source.itemIndex]!==false)conflict('OS ou item não está disponível para atribuição.');
 const at=new Date(now).toISOString(),ms=new Date(at).getTime();
 if(p.action==='assign'){
  if(previous||!source.staff?.active)conflict('Profissional inativo ou atribuição existente.');
  const item=quote.items[source.itemIndex];if(!item)conflict('Item não encontrado.');
  return {orderCode:order.code,quoteNumber:quote.number,itemIndex:source.itemIndex,itemTitle:item.code==='catalog_part'?item.catalog?.title:ITEMS[item.code],quantity:item.qty,professionalId:source.staff.professionalId,professionalRevision:source.staff.revision,professionalLabel:source.staff.label,role:source.staff.role,hourlyCents:source.staff.hourlyCents,status:'assigned',workedMs:0,costCents:0,runningSince:null,lastActionAt:at,cancelled:false};
 }
 if(!previous||previous.orderCode!==order.code||previous.quoteNumber!==quote.number||previous.itemIndex!==source.itemIndex||!activeStatuses.includes(previous.status)||!source.staff?.active)conflict('Atribuição indisponível.');
 if(ms<Date.parse(previous.lastActionAt))conflict('Relógio inconsistente. Atualize.');
 const n=structuredClone(previous);
 if(p.action==='start'||p.action==='resume'){
  if(order.status!=='working'||n.status!==(p.action==='start'?'assigned':'paused'))conflict('Inicie a OS e confira a situação da tarefa.');
  n.status='working';n.runningSince=at;
 }else if(p.action==='pause'||p.action==='complete'){
  if(order.status!=='working'||(p.action==='pause'?n.status!=='working':!['working','paused'].includes(n.status)))conflict('Inicie o trabalho antes de concluir.');
  if(n.status==='working'){const delta=ms-Date.parse(n.runningSince);if(!Number.isSafeInteger(delta)||delta<0||!Number.isSafeInteger(n.workedMs+delta))conflict('Tempo inconsistente.');n.workedMs+=delta;}
  n.runningSince=null;n.status=p.action==='pause'?'paused':'completed';n.costCents=estimated(n.workedMs,n.hourlyCents);
 }else if(p.action==='cancel'){
  if(n.status==='working')conflict('Pause antes de cancelar.');n.status='cancelled';n.cancelled=true;
 }else conflict('Ação inválida.');
 n.lastActionAt=at;return n;
}
export async function mutateLabor(sql,s,raw,clock=()=>new Date()){
 const p=validateLabor(raw),o=s.organizationId,u=p.unitId,id=p.id,a=p.assignmentId,req=JSON.stringify(p);
 const [,seen,prior]=await sql.transaction([scope(sql,o),sql`SELECT id,request=${req}::jsonb same FROM anna_auto.pilot_labor_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`,sql`SELECT revision,intake_id AS "intakeId",item_index AS "itemIndex",professional_id AS "professionalId",professional_revision AS "professionalRevision",snapshot FROM anna_auto.pilot_labor_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND assignment_id=${a}::uuid ORDER BY revision DESC LIMIT 1`]);
 if(seen.length){if(!seen[0].same)fail(409,'Identificador já utilizado.');return {saved:true,id,replayed:true}}
 const old=prior[0];if((old?.revision||0)!==p.revision)fail(409,'Atribuição alterada. Atualize.');
 if(p.action!=='assign'&&!old)fail(409,'Atribuição não encontrada.');
 const i=old?.intakeId??p.intakeId,idx=old?.itemIndex??p.itemIndex,f=old?.professionalId??p.professionalId,fr=old?.professionalRevision??p.professionalRevision;
 const [,work,person]=await sql.transaction([scope(sql,o),sql`SELECT revision,snapshot FROM anna_auto.pilot_workshop_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND intake_id=${i}::uuid ORDER BY revision DESC LIMIT 1`,sql`SELECT professional_id AS "professionalId",revision,label,role,hourly_cents AS "hourlyCents",active FROM anna_auto.pilot_team_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND professional_id=${f}::uuid ORDER BY revision DESC LIMIT 1`]);
 if(work[0]?.revision!==p.workshopRevision||!person[0]?.active||(p.action==='assign'&&person[0].revision!==fr))fail(409,'OS ou cadastro alterado. Atualize.');
 const currentPersonRevision=person[0].revision,next=laborTransition(old?.snapshot,p,{workshop:work[0].snapshot,itemIndex:idx,staff:person[0]},clock()),snapshot=JSON.stringify(next);
 try{
 const [,,inserted,replayed]=await sql.transaction([scope(sql,o),lock(sql,o),
 sql`INSERT INTO anna_auto.pilot_labor_events(organization_id,unit_id,assignment_id,revision,id,intake_id,item_index,professional_id,professional_revision,workshop_revision,action,status,request,snapshot,actor)
 SELECT ${o}::uuid,${u}::uuid,${a}::uuid,${p.revision+1},${id}::uuid,${i}::uuid,${idx},${f}::uuid,${fr},${p.workshopRevision},${p.action},${next.status},${req}::jsonb,${snapshot}::jsonb,${s.subject}::uuid
 WHERE EXISTS(SELECT 1 FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND active AND NOT public_enabled)
 AND COALESCE((SELECT max(revision) FROM anna_auto.pilot_labor_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND assignment_id=${a}::uuid),0)=${p.revision}
 AND (SELECT count(*) FROM anna_auto.pilot_labor_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid)<1000
 AND EXISTS(SELECT 1 FROM anna_auto.pilot_team_revisions t WHERE t.organization_id=${o}::uuid AND t.unit_id=${u}::uuid AND t.professional_id=${f}::uuid AND t.revision=${currentPersonRevision} AND t.active AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_team_revisions newer WHERE newer.organization_id=t.organization_id AND newer.unit_id=t.unit_id AND newer.professional_id=t.professional_id AND newer.revision>t.revision))
 AND EXISTS(SELECT 1 FROM anna_auto.pilot_workshop_events w WHERE w.organization_id=${o}::uuid AND w.unit_id=${u}::uuid AND w.intake_id=${i}::uuid AND w.revision=${p.workshopRevision} AND w.snapshot->'order'->>'status' IN('waiting','working') AND w.snapshot->'order'->'done'->${idx}::int='false'::jsonb AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_workshop_events newer WHERE newer.organization_id=w.organization_id AND newer.unit_id=w.unit_id AND newer.intake_id=w.intake_id AND newer.revision>w.revision))
 AND (${p.action}<>'assign' OR NOT EXISTS(SELECT 1 FROM (SELECT DISTINCT ON(assignment_id) status FROM anna_auto.pilot_labor_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND intake_id=${i}::uuid AND item_index=${idx} AND assignment_id<>${a}::uuid ORDER BY assignment_id,revision DESC) x WHERE status<>'cancelled'))
 AND (${next.status}<>'working' OR NOT EXISTS(SELECT 1 FROM (SELECT DISTINCT ON(assignment_id) status FROM anna_auto.pilot_labor_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND professional_id=${f}::uuid AND assignment_id<>${a}::uuid ORDER BY assignment_id,revision DESC) x WHERE status='working'))
 ON CONFLICT DO NOTHING RETURNING id`,
 sql`SELECT id,request=${req}::jsonb same FROM anna_auto.pilot_labor_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`]);
 if(replayed.length!==1||!replayed[0].same)fail(409,'Item já atribuído, profissional em execução, revisão conflitante, limite ou unidade inativa. Atualize.');
 return {saved:true,id,replayed:!inserted.length};
 }catch(e){if(conflicts(e))fail(409,'Registro conflitante. Atualize.');throw e;}
}
