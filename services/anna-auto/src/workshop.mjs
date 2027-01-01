import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {exact,int,fail} from './model.mjs';
import {CATALOG_CODE,resolveCatalogItems} from './materials.mjs';
export const ITEMS={evaluation:'Avaliação administrativa',service:'Mão de obra (simulação)',part:'Peça fictícia',tire:'Pneu fictício',other:'Outro item fictício'};
export const EXCEPTIONS=['cancel_os','reopen_os','correct_task'];
export const REASONS=['customer_request','duplicate','wrong_entry','unavailable_part','checked_by_mistake','redo_required','administrative'];
export const actions=['quote','approve','reject','open','start','task','review','deliver',...EXCEPTIONS];
const scope=(sql,o)=>sql`SELECT set_config('anna_auto.organization_id',${o},true)`;
const lock=(sql,o)=>sql`SELECT pg_advisory_xact_lock(hashtext(${o}))`;
const base='action,id,intakeId,revision,unitId';
const keys=(extra=[])=>[...base.split(','),...extra].sort().join(',');
export function validateWorkshop(p){
 if(!isUuid(p?.id)||!isUuid(p?.unitId)||!isUuid(p?.intakeId)||!int(p?.revision,0,49)||!actions.includes(p?.action))fail(400,'Confira a entrada e a revisão.');
 const extra=EXCEPTIONS.includes(p.action)?['reason','commerceChecked',...(p.action==='cancel_os'?[]:['index'])]:p.action==='quote'?['items']:p.action==='task'?['index']:p.action==='start'?['box']:[];
 if(!exact(p,keys(extra)))fail(400,'Dados não reconhecidos.');
 if(p.action==='quote'){
  if(!Array.isArray(p.items)||p.items.length<1||p.items.length>8||p.items.some(x=>!x||!int(x.qty,1,100)||!int(x.unitCents,1,1000000)||(x.code===CATALOG_CODE?(!exact(x,'code,partId,partRevision,qty,unitCents')||!isUuid(x.partId)||!int(x.partRevision,1,99)):(!exact(x,'code,qty,unitCents')||!Object.hasOwn(ITEMS,x.code)))))fail(400,'Use 1 a 8 itens fictícios, quantidades e valores válidos.');
  const linked=p.items.filter(x=>x.code===CATALOG_CODE);if(new Set(linked.map(x=>x.partId)).size!==linked.length)fail(400,'Agrupe a mesma peça em uma linha.');
  if(p.items.reduce((n,x)=>n+x.qty*x.unitCents,0)>100000000)fail(400,'Total do piloto acima do limite.');
 }
 if(EXCEPTIONS.includes(p.action)&&(!REASONS.includes(p.reason)||p.commerceChecked!==true||(p.action==='correct_task'&&!int(p.index,0,7))||(p.action==='reopen_os'&&p.index!==null&&!int(p.index,0,7))))fail(400,'Informe motivo e conferência administrativa; selecione o item quando aplicável.');
 if(p.action==='task'&&!int(p.index,0,7))fail(400,'Item inexistente.');
 if(p.action==='start'&&!int(p.box,1,8))fail(400,'Selecione um box válido.');
 return p;
}
export function transition(prev,p){
 const s=prev?structuredClone(prev):{quote:null,order:null};
 const q=s.quote,o=s.order;const conflict=()=>fail(409,'Etapa não disponível para esta revisão.');
 switch(p.action){
 case 'quote':
  if(o||q?.status==='approved'||(q?.number||0)>=8)conflict();
  s.quote={number:(q?.number||0)+1,status:'awaiting',items:p.items,totalCents:p.items.reduce((n,x)=>n+x.qty*x.unitCents,0)};break;
 case 'approve':case 'reject':
  if(o||q?.status!=='awaiting')conflict();q.status=p.action==='approve'?'approved':'rejected';q.decision='simulated_master';break;
 case 'open':
  if(o||q?.status!=='approved')conflict();
  s.order={code:'OS-'+p.id.replaceAll('-','').slice(0,8).toUpperCase(),status:'waiting',box:null,done:q.items.map(()=>false),quoteNumber:q.number};break;
 case 'start':
  if(o?.status!=='waiting')conflict();o.status='working';o.box=p.box;break;
 case 'task':
  if(o?.status!=='working'||p.index>=o.done.length||o.done[p.index])conflict();o.done[p.index]=true;break;
 case 'review':
  if(o?.status!=='working'||!o.done.every(Boolean))conflict();o.status='ready';o.box=null;break;
 case 'deliver':
  if(o?.status!=='ready')conflict();o.status='delivered';break;
 case 'cancel_os':
  if(!['waiting','working'].includes(o?.status)||o.done.some(Boolean))conflict();
  s.lastException={action:p.action,reason:p.reason,previousStatus:o.status,commerceChecked:true,index:null};o.status='canceled';o.box=null;break;
 case 'reopen_os':
  if(!['canceled','ready'].includes(o?.status)||p.revision>45)conflict();
  if(o.status==='canceled'){if(p.index!==null||o.done.some(Boolean))conflict()}else{if(!int(p.index,0,o.done.length-1)||!o.done[p.index])conflict();o.done[p.index]=false;}
  s.lastException={action:p.action,reason:p.reason,previousStatus:o.status,commerceChecked:true,index:p.index};o.status='waiting';o.box=null;delete s.supplements;break;
 case 'correct_task':
  if(o?.status!=='working'||!int(p.index,0,o.done.length-1)||!o.done[p.index]||p.revision>46)conflict();
  s.lastException={action:p.action,reason:p.reason,previousStatus:o.status,commerceChecked:true,index:p.index};o.done[p.index]=false;break;

 default:conflict();
 }
 return s;
}
export async function listWorkshop(sql,s,unitId){
 if(!isUuid(unitId))fail(400,'Selecione estabelecimento.');
 const o=s.organizationId;
 const [,u,r]=await sql.transaction([scope(sql,o),sql`SELECT 1 FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${unitId}::uuid AND NOT public_enabled`,sql`SELECT intake_id AS "intakeId",revision,id,COALESCE(exception_action,action) AS action,snapshot,created_at AS "createdAt" FROM anna_auto.pilot_workshop_events WHERE organization_id=${o}::uuid AND unit_id=${unitId}::uuid ORDER BY intake_id,revision LIMIT 1001`]);
 if(!u.length)fail(404,'Estabelecimento indisponível.');
 if(r.length>1000)fail(409,'Limite do histórico fictício atingido.');
 return r;
}
export async function mutateWorkshop(sql,s,raw){
 const p=validateWorkshop(raw),o=s.organizationId,u=p.unitId,i=p.intakeId,id=p.id,req=JSON.stringify(p);
 const inspect=()=>sql.transaction([scope(sql,o),sql`SELECT id,request=${req}::jsonb same FROM anna_auto.pilot_workshop_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`,sql`SELECT revision,snapshot FROM anna_auto.pilot_workshop_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND intake_id=${i}::uuid ORDER BY revision DESC LIMIT 1`]);
 const [,seen,latest]=await inspect();
 if(seen.length){if(!seen[0].same)fail(409,'Identificador já utilizado.');return {saved:true,id,replayed:true}}
 if((latest[0]?.revision||0)!==p.revision)fail(409,'Revisão desatualizada. Atualize o atendimento.');
 const resolved=p.action==='quote'?{...p,items:await resolveCatalogItems(sql,s,p)}:p;
 const linked=JSON.stringify(p.action==='quote'?p.items.filter(x=>x.code===CATALOG_CODE):[]);
 const next=transition(latest[0]?.snapshot,resolved);if(s.role==='owner'&&['approve','reject'].includes(p.action))next.quote.decision='simulated_owner';const snapshot=JSON.stringify(next),exception=EXCEPTIONS.includes(p.action)?p.action:null,ledgerAction=exception?'review':p.action,box=p.action==='start'?p.box:null;
 // Serialize all writes by organization; recheck version and box after acquiring lock.
 try{
 const [,,inserted,replayed]=await sql.transaction([scope(sql,o),lock(sql,o),
 sql`INSERT INTO anna_auto.pilot_workshop_events(organization_id,unit_id,intake_id,revision,id,action,request,snapshot,actor,exception_action)
 SELECT ${o}::uuid,${u}::uuid,${i}::uuid,${p.revision+1},${id}::uuid,${ledgerAction},${req}::jsonb,CASE WHEN ${p.action}='review' AND EXISTS(SELECT 1 FROM anna_auto.pilot_supplements g WHERE g.organization_id=${o}::uuid AND g.unit_id=${u}::uuid AND g.intake_id=${i}::uuid AND g.completed_at IS NOT NULL) THEN jsonb_set(${snapshot}::jsonb,'{supplements}',(SELECT jsonb_agg(jsonb_build_object('id',g.id,'code',g.code,'qty',g.qty,'unitCents',g.unit_cents) ORDER BY g.created_at,g.id) FROM anna_auto.pilot_supplements g WHERE g.organization_id=${o}::uuid AND g.unit_id=${u}::uuid AND g.intake_id=${i}::uuid AND g.completed_at IS NOT NULL)) ELSE ${snapshot}::jsonb END,${s.subject}::uuid,${exception}
 WHERE EXISTS(SELECT 1 FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND active AND NOT public_enabled AND (${box}::int IS NULL OR boxes>=${box}::int))
 AND EXISTS(SELECT 1 FROM anna_auto.pilot_intakes WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${i}::uuid)
 AND COALESCE((SELECT max(revision) FROM anna_auto.pilot_workshop_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND intake_id=${i}::uuid),0)=${p.revision}
 AND (SELECT count(*) FROM anna_auto.pilot_workshop_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid)<1000
 AND (${p.action} NOT IN('quote','deliver') OR EXISTS(SELECT 1 FROM anna_auto.pilot_intakes g WHERE g.organization_id=${o}::uuid AND g.unit_id=${u}::uuid AND g.id=${i}::uuid AND (NOT g.inspection_required OR EXISTS(SELECT 1 FROM anna_auto.pilot_inspections v WHERE v.organization_id=g.organization_id AND v.unit_id=g.unit_id AND v.intake_id=g.id AND v.phase=CASE WHEN ${p.action}='quote' THEN 'receipt' ELSE 'delivery' END))))
 AND (${p.action}<>'cancel_os' OR (
   NOT EXISTS(SELECT 1 FROM (SELECT DISTINCT ON(assignment_id) status FROM anna_auto.pilot_labor_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND intake_id=${i}::uuid ORDER BY assignment_id,revision DESC) l WHERE status IN('assigned','working','paused','completed'))
   AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_supplements g WHERE g.organization_id=${o}::uuid AND g.unit_id=${u}::uuid AND g.intake_id=${i}::uuid AND (g.decision IS NULL OR g.decision='approve'))
 ))
 AND (${p.action}<>'reopen_os' OR (NOT EXISTS(SELECT 1 FROM anna_auto.pilot_inspections g WHERE g.organization_id=${o}::uuid AND g.unit_id=${u}::uuid AND g.intake_id=${i}::uuid AND g.phase='delivery') AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_contract_services g WHERE g.organization_id=${o}::uuid AND g.unit_id=${u}::uuid AND g.intake_id=${i}::uuid)))
 AND (${p.action}<>'correct_task' OR NOT EXISTS(SELECT 1 FROM (SELECT DISTINCT ON(assignment_id) status FROM anna_auto.pilot_labor_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND intake_id=${i}::uuid AND item_index=${p.action==='correct_task'?p.index:null}::int ORDER BY assignment_id,revision DESC) l WHERE status IN('assigned','working','paused')))
 AND (${p.action}<>'review' OR NOT EXISTS(SELECT 1 FROM anna_auto.pilot_supplements g WHERE g.organization_id=${o}::uuid AND g.unit_id=${u}::uuid AND g.intake_id=${i}::uuid AND (g.decision IS NULL OR (g.decision='approve' AND g.completed_at IS NULL))))
 AND (${p.action}<>'task' OR NOT EXISTS(SELECT 1 FROM (SELECT DISTINCT ON(assignment_id) status FROM anna_auto.pilot_labor_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND intake_id=${i}::uuid AND item_index=${p.action==='task'?p.index:null}::int ORDER BY assignment_id,revision DESC) l WHERE status IN('assigned','working','paused')))
 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(${linked}::jsonb) x WHERE NOT EXISTS(SELECT 1 FROM anna_auto.pilot_part_revisions g WHERE g.organization_id=${o}::uuid AND g.unit_id=${u}::uuid AND g.part_id=(x->>'partId')::uuid AND g.revision=(x->>'partRevision')::int AND g.enabled AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_part_revisions newer WHERE newer.organization_id=g.organization_id AND newer.unit_id=g.unit_id AND newer.part_id=g.part_id AND newer.revision>g.revision)))
 AND (${box}::int IS NULL OR NOT EXISTS(SELECT 1 FROM (SELECT DISTINCT ON(intake_id) snapshot FROM anna_auto.pilot_workshop_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND intake_id<>${i}::uuid ORDER BY intake_id,revision DESC) AS latest WHERE snapshot->'order'->>'status'='working' AND snapshot->'order'->>'box'=${box}::text))
 ON CONFLICT DO NOTHING RETURNING id`,
 sql`SELECT id,request=${req}::jsonb same FROM anna_auto.pilot_workshop_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`]);
 if(replayed.length!==1||!replayed[0].same)fail(409,'Revisão conflitante, box ocupado, vistoria, mão de obra ou adicional: confira as condições da etapa e unidade ativa.');
 return {saved:true,id,replayed:!inserted.length};
 }catch(e){if(['23503','23505','23514','40001'].includes(e?.code))fail(409,'Registro conflitante. Atualize a oficina.');throw e;}
}
