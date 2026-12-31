import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {makeFoodDraft} from '../../../shared/commercial-core/food-order.mjs';
import {OrderError} from './pilot-orders.mjs';
const fail=(s,m)=>{throw new OrderError(s,m)};
const uuid=x=>typeof x==='string'&&isUuid(x);
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===k;
const scope=(sql,o)=>sql`SELECT set_config('anna_food.organization_id',${o},true)`;
const lock=(sql,o)=>sql`SELECT pg_advisory_xact_lock(hashtext(${o}))`;
const view=x=>({id:x.id,tableNumber:x.tableNumber,openedAt:x.openedAt,closedAt:x.closedAt,totalCents:Number(x.totalCents||0),pending:Number(x.pending||0),orderCount:Number(x.orderCount||0)});
export async function listComandas(sql,s,u){
 if(!uuid(u))fail(400,'Selecione o estabelecimento.');
 const o=s.organizationId;const [,r]=await sql.transaction([scope(sql,o),sql`
 SELECT c.id,c.table_number AS "tableNumber",c.opened_at AS "openedAt",c.closed_at AS "closedAt",
 coalesce(sum((p.quote->>'totalCents')::bigint) FILTER(WHERE p.status<>'canceled'),0) AS "totalCents",
 count(p.id) FILTER(WHERE p.status NOT IN('delivered','canceled')) AS pending,count(p.id) AS "orderCount"
 FROM anna_food.pilot_comandas c LEFT JOIN anna_food.pilot_orders p ON p.organization_id=c.organization_id AND p.unit_id=c.unit_id AND p.comanda_id=c.id
 WHERE c.organization_id=${o}::uuid AND c.unit_id=${u}::uuid
 GROUP BY c.id,c.table_number,c.opened_at,c.closed_at ORDER BY c.closed_at IS NOT NULL,c.table_number,c.opened_at DESC LIMIT 151`]);
 return {comandas:r.slice(0,150).map(view),truncated:r.length>150,publicOrders:false};
}
export async function openComanda(sql,s,p){
 if(!exact(p,'id,tableNumber,unitId')||!uuid(p.id)||!uuid(p.unitId)||!Number.isInteger(p.tableNumber)||p.tableNumber<1||p.tableNumber>999)fail(400,'Informe o número da mesa de 1 a 999.');
 const o=s.organizationId,u=p.unitId,id=p.id,t=p.tableNumber;
 const [,,ins]=await sql.transaction([scope(sql,o),lock(sql,o),sql`
 INSERT INTO anna_food.pilot_comandas(organization_id,unit_id,id,table_number,opened_by)
 SELECT ${o}::uuid,${u}::uuid,${id}::uuid,${t},${s.subject}::uuid
 WHERE EXISTS(SELECT 1 FROM anna_food.units u JOIN anna_food.menu_revisions m ON m.organization_id=u.organization_id AND m.unit_id=u.id AND m.revision=u.current_revision WHERE u.organization_id=${o}::uuid AND u.id=${u}::uuid AND u.active AND NOT u.public_enabled AND u.slug LIKE 'cozinha-ficticia-%' AND m.document->>'name' ILIKE '%fictícia%')
 AND (SELECT count(*) FROM anna_food.pilot_comandas WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND closed_at IS NULL)<100
 ON CONFLICT DO NOTHING RETURNING id`]);
 const [,r]=await sql.transaction([scope(sql,o),sql`SELECT id,table_number AS "tableNumber",opened_at AS "openedAt",closed_at AS "closedAt" FROM anna_food.pilot_comandas WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`]);
 if(!r[0]||r[0].tableNumber!==t||r[0].closedAt)fail(409,'Mesa já ocupada ou unidade indisponível. Atualize.');
 return {comanda:view(r[0]),replayed:!ins.length};
}
export async function closeComanda(sql,s,p){
 if(!exact(p,'id,unitId')||!uuid(p.id)||!uuid(p.unitId))fail(400,'Selecione a comanda.');
 const o=s.organizationId,u=p.unitId,id=p.id;
 const [,,r]=await sql.transaction([scope(sql,o),lock(sql,o),sql`UPDATE anna_food.pilot_comandas c SET closed_at=clock_timestamp(),closed_by=${s.subject}::uuid WHERE c.organization_id=${o}::uuid AND c.unit_id=${u}::uuid AND c.id=${id}::uuid AND c.closed_at IS NULL AND NOT EXISTS(SELECT 1 FROM anna_food.pilot_orders p WHERE p.organization_id=c.organization_id AND p.unit_id=c.unit_id AND p.comanda_id=c.id AND p.status NOT IN('delivered','canceled')) AND NOT EXISTS(SELECT 1 FROM anna_food.pilot_table_requests t WHERE t.organization_id=c.organization_id AND t.unit_id=c.unit_id AND t.comanda_id=c.id AND t.submitted_at IS NOT NULL AND t.rejected_at IS NULL AND t.expires_at>clock_timestamp() AND NOT EXISTS(SELECT 1 FROM anna_food.pilot_orders p WHERE p.organization_id=t.organization_id AND p.unit_id=t.unit_id AND p.id=t.id)) RETURNING id`]);
 const [,check]=await sql.transaction([scope(sql,o),sql`SELECT closed_at AS "closedAt" FROM anna_food.pilot_comandas WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`]);
 if(!check[0]?.closedAt)fail(409,'Conclua ou cancele os pedidos antes de encerrar a comanda.');
 return {closed:true,replayed:!r.length,closedAt:check[0].closedAt};
}
export async function comandaDetail(sql,s,u,id){
 if(!uuid(u)||!uuid(id))fail(400,'Selecione a comanda.');const o=s.organizationId;
 const [,c,orders]=await sql.transaction([scope(sql,o),sql`SELECT id,table_number AS "tableNumber",opened_at AS "openedAt",closed_at AS "closedAt" FROM anna_food.pilot_comandas WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`,sql`SELECT id,code,status,quote,version FROM anna_food.pilot_orders WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND comanda_id=${id}::uuid ORDER BY created_at,id`]);
 if(!c[0])fail(404,'Comanda indisponível.');
 const active=orders.filter(x=>x.status!=='canceled'),totalCents=active.reduce((n,x)=>n+x.quote.totalCents,0),pending=active.filter(x=>x.status!=='delivered').length;
 return {comanda:{...view(c[0]),totalCents,pending,orderCount:orders.length},orders:orders.map(x=>({code:x.code,id:x.id,status:x.status,version:x.version,quote:x.quote})),drafts:c[0].closedAt?active.map(x=>makeFoodDraft(x.quote,{organizationId:o,unitId:u,requestId:x.id})):[],paymentStatus:'not_registered',publicOrders:false};
}
