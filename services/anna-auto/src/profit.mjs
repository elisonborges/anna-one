import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {exact,int,fail} from './model.mjs';
const scope=(sql,o)=>sql`SELECT set_config('anna_auto.organization_id',${o},true)`,lock=(sql,o)=>sql`SELECT pg_advisory_xact_lock(hashtext(${o}))`;
const amount=x=>x===null||int(x,0,100000000), parts=['part','catalog_part','tire'];
const conflicts=e=>['23503','23505','23514','40001'].includes(e?.code);
export function validateProfit(p){
 if(!exact(p,'additionalCostCents,id,intakeId,laborExtraCents,partsCosts,revision,unitId,workshopRevision')||![p.id,p.intakeId,p.unitId].every(isUuid)||!int(p.revision,0,98)||!int(p.workshopRevision,1,50)||!amount(p.additionalCostCents)||!amount(p.laborExtraCents)||!Array.isArray(p.partsCosts)||p.partsCosts.length>8||p.partsCosts.some(x=>!exact(x,'costCents,index')||!int(x.index,0,7)||!amount(x.costCents))||new Set(p.partsCosts.map(x=>x.index)).size!==p.partsCosts.length)fail(400,'Confira os custos estimados, identificação e revisão.');
 return p;
}
const sum=(arr)=>arr.reduce((n,v)=>{if(!Number.isSafeInteger(v)||v<0||!Number.isSafeInteger(n+v))fail(409,'Limite de custos excedido.');return n+v;},0);
const percent=(gross,approved)=>approved?Number((BigInt(gross)*10000n+(gross>=0?1n:-1n)*BigInt(Math.floor(approved/2)))/BigInt(approved))/100:null;
export function profitSource(work,labor,supplements){
 const w=work?.snapshot,q=w?.quote,o=w?.order;
 if(!o||q?.status!=='approved'||o.quoteNumber!==q.number||!['waiting','working','ready','delivered'].includes(o.status))return null;
 const latest=new Map();
 for(const v of labor){if(!latest.has(v.assignmentId)||latest.get(v.assignmentId).revision<v.revision)latest.set(v.assignmentId,v);}
 const relevant=[...latest.values()].filter(v=>v.snapshot?.orderCode===o.code&&v.snapshot?.quoteNumber===q.number);
 const approved=supplements.filter(g=>['approve','completed'].includes(g.status));
 const completed=relevant.filter(v=>v.status==='completed');
 return {workshopRevision:work.revision,orderCode:o.code,status:o.status,originalApprovedCents:q.totalCents,additionalApprovedCents:sum(approved.map(g=>g.qty*g.unitCents)),laborCompletedCents:sum(completed.map(v=>v.snapshot.costCents)),laborOpen:relevant.some(v=>['assigned','working','paused'].includes(v.status)),parts:q.items.flatMap((v,index)=>parts.includes(v.code)?[{index,code:v.code,qty:v.qty,label:v.code==='catalog_part'?v.catalog?.title:'Peça/pneu fictício'}]:[]),
 laborVersions:relevant.map(v=>({id:v.assignmentId,revision:v.revision})).sort((a,b)=>a.id.localeCompare(b.id)),
 supplementVersions:approved.map(v=>({id:v.id,status:v.status})).sort((a,b)=>a.id.localeCompare(b.id))};
}
export function estimateProfit(source,p){
 if(!source||source.workshopRevision!==p.workshopRevision)fail(409,'OS cancelada ou alterada. Atualize.');
 if(p.partsCosts.length!==source.parts.length||source.parts.some(v=>!p.partsCosts.some(x=>x.index===v.index)))fail(409,'Informe todos os custos de aquisição das peças; deixe em branco os desconhecidos.');
 const correct=p.partsCosts.slice().sort((a,b)=>a.index-b.index);
 const material=correct.some(x=>x.costCents===null)?null:sum(correct.map(x=>x.costCents));
 const labor=p.laborExtraCents===null?null:sum([source.laborCompletedCents,p.laborExtraCents]);
 const complete=material!==null&&labor!==null&&p.additionalCostCents!==null&&!source.laborOpen;
 const revenue=sum([source.originalApprovedCents,source.additionalApprovedCents]);
 const cost=complete?sum([material,labor,p.additionalCostCents]):null,gross=cost===null?null:revenue-cost;
 return {...source,partsCosts:correct,laborExtraCents:p.laborExtraCents,additionalCostCents:p.additionalCostCents,materialCostCents:material,laborCostCents:labor,approvedCents:revenue,totalCostCents:cost,grossMarginCents:gross,grossMarginPercent:gross===null?null:percent(gross,revenue),complete};
}
const sameSource=(a,b)=>a?.workshopRevision===b?.workshopRevision&&JSON.stringify(a?.laborVersions)===JSON.stringify(b?.laborVersions)&&JSON.stringify(a?.supplementVersions)===JSON.stringify(b?.supplementVersions);
const sourceQueries=(sql,o,u)=>[
 sql`SELECT DISTINCT ON(intake_id) intake_id AS "intakeId",revision,snapshot FROM anna_auto.pilot_workshop_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid ORDER BY intake_id,revision DESC LIMIT 1001`,
 sql`SELECT DISTINCT ON(assignment_id) assignment_id AS "assignmentId",intake_id AS "intakeId",revision,status,snapshot FROM anna_auto.pilot_labor_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid ORDER BY assignment_id,revision DESC LIMIT 1001`,
 sql`SELECT id,intake_id AS "intakeId",qty,unit_cents AS "unitCents",CASE WHEN completed_at IS NOT NULL THEN 'completed' ELSE decision END status FROM anna_auto.pilot_supplements WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND decision='approve' ORDER BY id LIMIT 501`
];
export async function listProfit(sql,s,u){
 if(!isUuid(u))fail(400,'Selecione estabelecimento.');
 const o=s.organizationId;
 const [,unit,w,l,g,h]=await sql.transaction([scope(sql,o),sql`SELECT 1 FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND NOT public_enabled`,...sourceQueries(sql,o,u),sql`SELECT intake_id AS "intakeId",revision,id,workshop_revision AS "workshopRevision",snapshot,created_at AS "createdAt" FROM anna_auto.pilot_profit_estimates WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid ORDER BY intake_id,revision LIMIT 1001`]);
 if(!unit.length)fail(404,'Estabelecimento indisponível.');
 if(w.length>1000||l.length>1000||g.length>500||h.length>1000)fail(409,'Limite do histórico fictício atingido.');
 const orders=w.flatMap(x=>{const now=profitSource(x,l.filter(y=>y.intakeId===x.intakeId),g.filter(y=>y.intakeId===x.intakeId));if(!now)return [];const last=h.filter(y=>y.intakeId===x.intakeId).at(-1);return [{intakeId:x.intakeId,source:now,revision:last?.revision||0,estimate:last&&sameSource(now,last.snapshot)?last.snapshot:null,stale:!!last&&!sameSource(now,last.snapshot)}]});
 return {orders,history:h};
}
export async function mutateProfit(sql,s,raw){
 const p=validateProfit(raw),o=s.organizationId,u=p.unitId,i=p.intakeId,id=p.id,req=JSON.stringify(p);
 const [,seen]=await sql.transaction([scope(sql,o),sql`SELECT id,request=${req}::jsonb same FROM anna_auto.pilot_profit_estimates WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`]);
 if(seen.length){if(!seen[0].same)fail(409,'Identificador já utilizado.');return {saved:true,id,replayed:true};}
 const data=await listProfit(sql,s,u),current=data.orders.find(x=>x.intakeId===i);
 if(!current||current.revision!==p.revision)fail(409,'OS ou revisão indisponível. Atualize.');
 const n=estimateProfit(current.source,p),snap=JSON.stringify(n),lv=JSON.stringify(n.laborVersions),sv=JSON.stringify(n.supplementVersions);
 try{
 const [,,inserted,replayed]=await sql.transaction([scope(sql,o),lock(sql,o),sql`INSERT INTO anna_auto.pilot_profit_estimates(organization_id,unit_id,intake_id,revision,id,workshop_revision,request,snapshot,actor)
 SELECT ${o}::uuid,${u}::uuid,${i}::uuid,${p.revision+1},${id}::uuid,${p.workshopRevision},${req}::jsonb,${snap}::jsonb,${s.subject}::uuid
 WHERE EXISTS(SELECT 1 FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND active AND NOT public_enabled)
 AND COALESCE((SELECT max(revision) FROM anna_auto.pilot_profit_estimates WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND intake_id=${i}::uuid),0)=${p.revision}
 AND (SELECT count(*) FROM anna_auto.pilot_profit_estimates WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid)<1000
 AND EXISTS(SELECT 1 FROM anna_auto.pilot_workshop_events w WHERE w.organization_id=${o}::uuid AND w.unit_id=${u}::uuid AND w.intake_id=${i}::uuid AND w.revision=${p.workshopRevision} AND w.snapshot->'order'->>'status' IN('waiting','working','ready','delivered') AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_workshop_events newer WHERE newer.organization_id=w.organization_id AND newer.unit_id=w.unit_id AND newer.intake_id=w.intake_id AND newer.revision>w.revision))
 AND ${lv}::jsonb=COALESCE((SELECT jsonb_agg(jsonb_build_object('id',assignment_id,'revision',revision) ORDER BY assignment_id) FROM (SELECT DISTINCT ON(assignment_id) assignment_id,revision,snapshot FROM anna_auto.pilot_labor_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND intake_id=${i}::uuid ORDER BY assignment_id,revision DESC) x WHERE snapshot->>'orderCode'=${n.orderCode}),'[]'::jsonb)
 AND ${sv}::jsonb=COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'status',CASE WHEN completed_at IS NOT NULL THEN 'completed' ELSE decision END) ORDER BY id) FROM anna_auto.pilot_supplements WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND intake_id=${i}::uuid AND decision='approve'),'[]'::jsonb)
 ON CONFLICT DO NOTHING RETURNING id`,sql`SELECT id,request=${req}::jsonb same FROM anna_auto.pilot_profit_estimates WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`]);
 if(replayed.length!==1||!replayed[0].same)fail(409,'Dados ou custos alterados; atualize antes de salvar.');
 return {saved:true,id,replayed:!inserted.length};
 }catch(e){if(conflicts(e))fail(409,'Registro conflitante. Atualize.');throw e;}
}
