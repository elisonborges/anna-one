import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {OrderError} from './pilot-orders.mjs';
const fail=(s,m)=>{throw new OrderError(s,m)};
const uuid=x=>typeof x==='string'&&isUuid(x);
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===k;
const scope=(sql,o)=>sql`SELECT set_config('anna_food.organization_id',${o},true)`;
const lock=(sql,o)=>sql`SELECT pg_advisory_xact_lock(hashtext(${o}))`;
const kinds=['order','comanda'],methods=['cash','pix','debit','credit','other'];
const validDay=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const safe=n=>{n=Number(n);if(!Number.isSafeInteger(n)||n<0)fail(503,'Valor fora dos limites.');return n};
const account=r=>{const totalCents=safe(r.totalCents),receivedCents=safe(r.receivedCents),canceled=r.status==='canceled',pendingCents=canceled?0:totalCents-receivedCents;if(pendingCents<0||canceled&&receivedCents)fail(503,'Conciliação inconsistente.');return {...r,totalCents,receivedCents,pendingCents,simulationState:canceled?'canceled':receivedCents===0?'pending':pendingCents===0?'paid':'partial'};};
const roleOk=s=>{if(!['master','cashier'].includes(s.role))fail(403,'Acesso reservado ao caixa.');};
async function accounts(sql,s,u,day,kind=null,id=null){
 roleOk(s);if(!uuid(u)||day!==null&&!validDay(day)||kind!==null&&(!kinds.includes(kind)||!uuid(id)))fail(400,'Confira a data e o estabelecimento.');
 const o=s.organizationId;
 const [,rows]=await sql.transaction([scope(sql,o),sql`WITH a AS(
 SELECT p.id,'order'::text kind,p.code label,p.status,p.service_day AS service_date,(p.quote->>'totalCents')::bigint total_cents
 FROM anna_food.pilot_orders p WHERE p.organization_id=${o}::uuid AND p.unit_id=${u}::uuid AND p.comanda_id IS NULL AND (${day}::date IS NULL OR p.service_day=${day}::date) AND (${kind}::text IS NULL OR (${kind}='order' AND p.id=${id}::uuid))
 UNION ALL SELECT c.id,'comanda','Mesa '||c.table_number,'closed',(c.closed_at AT TIME ZONE 'America/Fortaleza')::date,coalesce(sum((p.quote->>'totalCents')::bigint) FILTER(WHERE p.status='delivered'),0)
 FROM anna_food.pilot_comandas c LEFT JOIN anna_food.pilot_orders p ON p.organization_id=c.organization_id AND p.unit_id=c.unit_id AND p.comanda_id=c.id WHERE c.organization_id=${o}::uuid AND c.unit_id=${u}::uuid AND c.closed_at IS NOT NULL AND (${day}::date IS NULL OR (c.closed_at AT TIME ZONE 'America/Fortaleza')::date=${day}::date) AND (${kind}::text IS NULL OR(${kind}='comanda' AND c.id=${id}::uuid)) GROUP BY c.id,c.table_number,c.closed_at),
 eligible AS(SELECT u.active FROM anna_food.units u WHERE u.organization_id=${o}::uuid AND u.id=${u}::uuid AND NOT u.public_enabled AND u.slug LIKE 'cozinha-ficticia-%' AND (${s.role}='master' OR (u.active AND EXISTS(SELECT 1 FROM anna_food.pilot_team_grants g WHERE g.organization_id=u.organization_id AND g.unit_id=u.id AND g.subject_id=${s.subject}::uuid AND g.role='cashier' AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp()))))
 SELECT a.id,a.kind,a.label,a.status,a.service_date::text AS "day",a.total_cents AS "totalCents",eligible.active AS "writable",
 coalesce((SELECT sum(CASE WHEN e.kind='receipt' THEN e.amount_cents ELSE -e.amount_cents END) FROM anna_food.pilot_payment_events e WHERE e.organization_id=${o}::uuid AND e.unit_id=${u}::uuid AND ((a.kind='order' AND e.order_id=a.id) OR (a.kind='comanda' AND e.comanda_id=a.id))),0) AS "receivedCents"
 FROM a CROSS JOIN eligible WHERE a.total_cents>0 ORDER BY a.service_date,a.kind,a.label LIMIT 501`]);
 if(rows.length>500)fail(409,'Limite de contas excedido. Reduza a consulta.');
 return rows.map(account);
}
export async function paymentReport(sql,s,u,day){
 if(!validDay(day))fail(400,'Escolha uma data válida.');const rows=await accounts(sql,s,u,day);
 const summary={totalCents:0,receivedCents:0,pendingCents:0,paid:0,partial:0,pending:0,canceled:0};for(const a of rows){summary[a.simulationState]++;if(a.simulationState!=='canceled')summary.totalCents+=a.totalCents;summary.receivedCents+=a.receivedCents;summary.pendingCents+=a.pendingCents;}
 for(const k of ['totalCents','receivedCents','pendingCents'])safe(summary[k]);
 const o=s.organizationId;const [,movements]=await sql.transaction([scope(sql,o),sql`SELECT e.method,coalesce(sum(e.amount_cents) FILTER(WHERE e.kind='receipt'),0) AS "receivedCents",coalesce(sum(e.amount_cents) FILTER(WHERE e.kind='reversal'),0) AS "reversedCents" FROM anna_food.pilot_payment_events e JOIN anna_food.units u ON u.organization_id=e.organization_id AND u.id=e.unit_id WHERE e.organization_id=${o}::uuid AND e.unit_id=${u}::uuid AND NOT u.public_enabled AND u.slug LIKE 'cozinha-ficticia-%' AND e.created_at>=(${day}::date::timestamp AT TIME ZONE 'America/Fortaleza') AND e.created_at<((${day}::date+1)::timestamp AT TIME ZONE 'America/Fortaleza') AND (${s.role}='master' OR (u.active AND EXISTS(SELECT 1 FROM anna_food.pilot_team_grants g WHERE g.organization_id=u.organization_id AND g.unit_id=u.id AND g.subject_id=${s.subject}::uuid AND g.role='cashier' AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp()))) GROUP BY e.method ORDER BY e.method`]);
 const daily=movements.map(x=>({...x,receivedCents:safe(x.receivedCents),reversedCents:safe(x.reversedCents)}));return {accounts:rows,summary,daily,publicOrders:false,mode:'simulation_only',fiscalStatus:'not_issued'};
}
export async function paymentDetail(sql,s,u,kind,id){
 const rows=await accounts(sql,s,u,null,kind,id);if(rows.length!==1)fail(404,'Conta indisponível.');
 const o=s.organizationId;
 const [,events]=await sql.transaction([scope(sql,o),sql`SELECT e.id,e.kind,e.method,e.amount_cents AS "amountCents",e.reverses_id AS "reversesId",e.created_at AS "createdAt",EXISTS(SELECT 1 FROM anna_food.pilot_payment_events x WHERE x.organization_id=e.organization_id AND x.unit_id=e.unit_id AND x.reverses_id=e.id) AS reversed FROM anna_food.pilot_payment_events e WHERE e.organization_id=${o}::uuid AND e.unit_id=${u}::uuid AND ((${kind}='order' AND e.order_id=${id}::uuid) OR (${kind}='comanda' AND e.comanda_id=${id}::uuid)) AND (${s.role}='master' OR EXISTS(SELECT 1 FROM anna_food.pilot_team_grants g JOIN anna_food.units u ON u.organization_id=g.organization_id AND u.id=g.unit_id WHERE g.organization_id=e.organization_id AND g.unit_id=e.unit_id AND g.subject_id=${s.subject}::uuid AND g.role='cashier' AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp() AND u.active AND NOT u.public_enabled)) ORDER BY e.created_at,e.id LIMIT 101`]);
 if(events.length>100)fail(409,'Limite de eventos excedido.');
 const net=events.reduce((v,e)=>v+(e.kind==='receipt'?1:-1)*safe(e.amountCents),0);if(net!==rows[0].receivedCents)fail(409,'Conta modificada. Atualize a consulta.');
 return {account:rows[0],events:events.map(e=>({...e,amountCents:safe(e.amountCents)})),mode:'simulation_only',fiscalStatus:'not_issued',publicOrders:false};
}
export async function recordPayment(sql,s,p){
 roleOk(s);const receipt=exact(p,'amountCents,id,kind,method,requestId,targetType,unitId')&&p.kind==='receipt',reverse=exact(p,'id,kind,requestId,reversesId,targetType,unitId')&&p.kind==='reversal';
 if(!receipt&&!reverse||!uuid(p.unitId)||!uuid(p.id)||!uuid(p.requestId)||!kinds.includes(p.targetType)||receipt&&(!methods.includes(p.method)||!Number.isSafeInteger(p.amountCents)||p.amountCents<1||p.amountCents>1000000000)||reverse&&!uuid(p.reversesId))fail(400,'Confira o lançamento fictício.');
 const o=s.organizationId,u=p.unitId,id=p.id,k=p.targetType,rid=p.requestId,oid=k==='order'?id:null,cid=k==='comanda'?id:null,rev=reverse?p.reversesId:null,method=receipt?p.method:null,amount=receipt?p.amountCents:null;
 const [,,rows]=await sql.transaction([scope(sql,o),lock(sql,o),sql`
 WITH eligible AS(SELECT u.id FROM anna_food.units u JOIN anna_food.menu_revisions m ON m.organization_id=u.organization_id AND m.unit_id=u.id AND m.revision=u.current_revision WHERE u.organization_id=${o}::uuid AND u.id=${u}::uuid AND u.active AND NOT u.public_enabled AND u.slug LIKE 'cozinha-ficticia-%' AND m.document->>'name' ILIKE '%fictícia%' AND (${s.role}='master' OR EXISTS(SELECT 1 FROM anna_food.pilot_team_grants g WHERE g.organization_id=u.organization_id AND g.unit_id=u.id AND g.subject_id=${s.subject}::uuid AND g.role='cashier' AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp()))),
 target AS(SELECT (p.quote->>'totalCents')::bigint total FROM anna_food.pilot_orders p WHERE p.organization_id=${o}::uuid AND p.unit_id=${u}::uuid AND p.id=${oid}::uuid AND p.comanda_id IS NULL AND p.status<>'canceled'
 UNION ALL SELECT coalesce(sum((p.quote->>'totalCents')::bigint) FILTER(WHERE p.status='delivered'),0) FROM anna_food.pilot_comandas c LEFT JOIN anna_food.pilot_orders p ON p.organization_id=c.organization_id AND p.unit_id=c.unit_id AND p.comanda_id=c.id WHERE c.organization_id=${o}::uuid AND c.unit_id=${u}::uuid AND c.id=${cid}::uuid AND c.closed_at IS NOT NULL GROUP BY c.id),
 prior AS(SELECT * FROM anna_food.pilot_payment_events e WHERE e.organization_id=${o}::uuid AND e.unit_id=${u}::uuid AND e.id=${rid}::uuid),
 ledger AS(SELECT * FROM anna_food.pilot_payment_events e WHERE e.organization_id=${o}::uuid AND e.unit_id=${u}::uuid AND e.order_id IS NOT DISTINCT FROM ${oid}::uuid AND e.comanda_id IS NOT DISTINCT FROM ${cid}::uuid),
 net AS(SELECT coalesce(sum(CASE WHEN kind='receipt' THEN amount_cents ELSE -amount_cents END),0) n,count(*) num FROM ledger),
 original AS(SELECT e.* FROM ledger e WHERE e.id=${rev}::uuid AND e.kind='receipt' AND NOT EXISTS(SELECT 1 FROM ledger x WHERE x.reverses_id=e.id)),
 ins AS(INSERT INTO anna_food.pilot_payment_events(organization_id,unit_id,id,order_id,comanda_id,kind,method,amount_cents,reverses_id,created_by)
 SELECT ${o}::uuid,${u}::uuid,${rid}::uuid,${oid}::uuid,${cid}::uuid,${p.kind},coalesce(${method},(SELECT method FROM original)),coalesce(${amount}::bigint,(SELECT amount_cents FROM original)),${rev}::uuid,${s.subject}::uuid
 FROM target,net WHERE EXISTS(SELECT 1 FROM eligible) AND NOT EXISTS(SELECT 1 FROM prior) AND total>0 AND num<100 AND ((${receipt}::boolean AND n+${amount}::bigint<=total AND n>=0) OR (${reverse}::boolean AND EXISTS(SELECT 1 FROM original WHERE amount_cents<=n))) ON CONFLICT DO NOTHING RETURNING id)
 SELECT id,false AS replayed FROM ins UNION ALL SELECT id,true FROM prior WHERE EXISTS(SELECT 1 FROM eligible) AND order_id IS NOT DISTINCT FROM ${oid}::uuid AND comanda_id IS NOT DISTINCT FROM ${cid}::uuid AND kind=${p.kind} AND ((${receipt}::boolean AND amount_cents=${amount}::bigint AND method=${method}) OR (${reverse}::boolean AND reverses_id=${rev}::uuid))`]);
 if(!rows.length)fail(409,'Valor, situação, acesso ou tentativa divergente. Confira antes de repetir.');
 return {...await paymentDetail(sql,s,u,k,id),replayed:rows[0].replayed};
}
