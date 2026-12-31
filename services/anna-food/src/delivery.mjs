import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {dueAt} from '../../../shared/food-kitchen.mjs';
import {OrderError} from './pilot-orders.mjs';
const fail=(s,m)=>{throw new OrderError(s,m)},exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===k;
const scope=(sql,o)=>sql`SELECT set_config('anna_food.organization_id',${o},true)`,lock=(sql,o)=>sql`SELECT pg_advisory_xact_lock(hashtext(${o}))`;
const validDay=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
export function expectedDelivery(o){
 const eta=o.quote?.deliveryRegion?.etaMinutes;if(!Number.isInteger(eta)||eta<5||eta>240)return null;
 const due=dueAt(o),dispatched=o.dispatchedAt?new Date(o.dispatchedAt).getTime():NaN;
 const estimate=Number.isFinite(dispatched)?dispatched+eta*60000:o.quote.scheduledFor?due:due===null?null:due+eta*60000;
 return estimate===null?null:new Date(estimate).toISOString();
}
export async function deliveryBoard(sql,s,u,day){
 if(s.role!=='master'||!isUuid(u)||!validDay(day))fail(400,'Selecione estabelecimento e dia.');const o=s.organizationId;
 const [,rows]=await sql.transaction([scope(sql,o),sql`SELECT p.id,p.code,p.status,p.quote,p.version,p.created_at AS "createdAt",p.service_day::text AS day,a.runner,a.revision AS "assignmentRevision",a.created_at AS "assignedAt",(SELECT max(e.created_at) FROM anna_food.pilot_order_events e WHERE e.organization_id=p.organization_id AND e.unit_id=p.unit_id AND e.order_id=p.id AND e.status='dispatched') AS "dispatchedAt",(SELECT max(e.created_at) FROM anna_food.pilot_order_events e WHERE e.organization_id=p.organization_id AND e.unit_id=p.unit_id AND e.order_id=p.id AND e.status='delivered') AS "deliveredAt" FROM anna_food.pilot_orders p JOIN anna_food.units u ON u.organization_id=p.organization_id AND u.id=p.unit_id LEFT JOIN LATERAL(SELECT runner,revision,created_at FROM anna_food.pilot_delivery_assignments a WHERE a.organization_id=p.organization_id AND a.unit_id=p.unit_id AND a.order_id=p.id ORDER BY revision DESC LIMIT 1) a ON true WHERE p.organization_id=${o}::uuid AND p.unit_id=${u}::uuid AND p.service_day=${day}::date AND NOT u.public_enabled AND u.slug LIKE 'cozinha-ficticia-%' AND p.quote->>'channel'='delivery' ORDER BY p.created_at,p.id LIMIT 251`]);
 if(rows.length>250)fail(409,'Relatório excede limite.');return {orders:rows.map(x=>({...x,expectedAt:expectedDelivery(x),assignmentRevision:x.assignmentRevision??0})),publicOrders:false,mode:'simulation_only',geolocation:false};
}
export async function assignDelivery(sql,s,p){
 if(s.role!=='master'||!exact(p,'id,requestId,revision,runner,unitId')||!isUuid(p.id)||!isUuid(p.unitId)||!isUuid(p.requestId)||!Number.isInteger(p.runner)||p.runner<1||p.runner>99||!Number.isInteger(p.revision)||p.revision<0)fail(400,'Confira o entregador e a revisão.');
 const o=s.organizationId,u=p.unitId,id=p.id;
 const [,,a]=await sql.transaction([scope(sql,o),lock(sql,o),sql`INSERT INTO anna_food.pilot_delivery_assignments(organization_id,unit_id,order_id,revision,request_id,runner,created_by) SELECT ${o}::uuid,${u}::uuid,${id}::uuid,${p.revision+1},${p.requestId}::uuid,${p.runner},${s.subject}::uuid WHERE EXISTS(SELECT 1 FROM anna_food.pilot_orders p JOIN anna_food.units u ON u.organization_id=p.organization_id AND u.id=p.unit_id WHERE p.organization_id=${o}::uuid AND p.unit_id=${u}::uuid AND p.id=${id}::uuid AND p.quote->>'channel'='delivery' AND p.status NOT IN('delivered','canceled') AND u.active AND NOT u.public_enabled AND u.slug LIKE 'cozinha-ficticia-%') AND coalesce((SELECT max(revision) FROM anna_food.pilot_delivery_assignments WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND order_id=${id}::uuid),0)=${p.revision} ON CONFLICT DO NOTHING RETURNING revision`]);
 const [,r]=await sql.transaction([scope(sql,o),sql`SELECT order_id,revision,runner FROM anna_food.pilot_delivery_assignments WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND request_id=${p.requestId}::uuid`]);if(r[0]?.order_id!==id||r[0]?.revision!==p.revision+1||r[0]?.runner!==p.runner)fail(409,'Atribuição indisponível ou já atualizada.');return {assigned:true,replayed:!a.length,revision:r[0].revision,publicOrders:false};
}
