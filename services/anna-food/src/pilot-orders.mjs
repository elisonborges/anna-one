import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {quoteFood,advanceFood,foodOrderTime} from '../../../shared/commercial-core/food-order.mjs';
const own=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===k;
const UUID=x=>typeof x==='string'&&isUuid(x);
export class OrderError extends Error{constructor(status,message){super(message);this.status=status}}
const fail=(s,m)=>{throw new OrderError(s,m)};
const scope=(sql,o)=>sql`SELECT set_config('anna_food.organization_id',${o},true)`;
const lock=(sql,o)=>sql`SELECT pg_advisory_xact_lock(hashtext(${o}))`;
const view=r=>({comandaId:r.comandaId??null,tableNumber:r.tableNumber??null,id:r.id,code:r.code,unitId:r.unitId,revision:r.revision,day:r.day,status:r.status,version:r.version,quote:r.quote,createdAt:r.createdAt,customer:'Cliente fictício',paymentStatus:'not_registered',fiscalStatus:'not_issued'});
const validCommand=p=>{
 if(!(own(p,'channel,lines,requestId,revision,unitId')||own(p,'channel,lines,requestId,revision,scheduledFor,unitId')&&p.scheduledFor!==null&&['pickup','delivery'].includes(p.channel)||own(p,'channel,comandaId,lines,requestId,revision,unitId')&&UUID(p.comandaId)&&p.channel==='table')||!UUID(p.unitId)||!UUID(p.requestId)||!Number.isSafeInteger(p.revision)||p.revision<1||!['pickup','delivery','table','counter'].includes(p.channel)||!Array.isArray(p.lines)||!p.lines.length||p.lines.length>40)fail(400,'Confira o pedido de teste.');
 for(const l of p.lines){if(!own(l,'choices,itemId,note,quantity,variantId')||typeof l.itemId!=='string'||typeof l.variantId!=='string'||l.note!==''||!Number.isInteger(l.quantity)||l.quantity<1||l.quantity>99||!l.choices||typeof l.choices!=='object'||Array.isArray(l.choices))fail(400,'Pedido fictício inválido. Não inclua dados pessoais.');}
 const json=JSON.stringify(p);if(new TextEncoder().encode(json).length>25000)fail(413,'Pedido excede o limite.');return json;
};
const saoPaulo=now=>{const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Fortaleza',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now).map(x=>[x.type,x.value]));return {date:parts.year+'-'+parts.month+'-'+parts.day,time:parts.hour+':'+parts.minute};};
async function existing(sql,o,u,id,cmd,guestHash=null){const [,r]=await sql.transaction([scope(sql,o),sql`SELECT comanda_id AS "comandaId",id,code,unit_id AS "unitId",menu_revision AS revision,service_day::text AS day,status,version,quote,created_at AS "createdAt",command=${cmd}::jsonb AS matches FROM anna_food.pilot_orders WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid AND (${guestHash}::text IS NULL OR EXISTS(SELECT 1 FROM anna_food.pilot_guest_links l WHERE l.organization_id=${o}::uuid AND l.unit_id=${u}::uuid AND l.id=${id}::uuid AND l.token_hash=${guestHash} AND l.revoked_at IS NULL AND l.expires_at>clock_timestamp()))`]);if(r.length&&r[0].matches!==true)fail(409,'Identificador já usado com outro conteúdo.');return r[0]?view(r[0]):null;}
export async function submitPilotOrder(sql,s,p,clock=()=>new Date(),guestHash=null){
 const cmd=validCommand(p),o=s.organizationId,u=p.unitId,id=p.requestId,c=p.comandaId??null;if(guestHash&&c)fail(400,'Comanda reservada à equipe.');
 const old=await existing(sql,o,u,id,cmd,guestHash);if(old)return {order:old,replayed:true};
 const [,rows]=await sql.transaction([scope(sql,o),sql`SELECT u.active,u.slug,u.current_revision AS revision,m.document AS menu FROM anna_food.units u JOIN anna_food.menu_revisions m ON m.organization_id=u.organization_id AND m.unit_id=u.id AND m.revision=u.current_revision WHERE u.organization_id=${o}::uuid AND u.id=${u}::uuid AND NOT u.public_enabled`]);
 const current=rows[0];if(!current||!current.active||!current.slug.startsWith('cozinha-ficticia-'))fail(409,'Selecione uma cozinha fictícia ativa no piloto.');
 if(!current.menu.fulfillment)fail(409,'Salve as modalidades de atendimento antes do teste.');if(current.revision!==p.revision)fail(409,'Cardápio alterado. Atualize.');
 let time,quote;try{time=foodOrderTime(current.menu,saoPaulo(clock()),p.scheduledFor,p.channel);quote=quoteFood(current.menu,{...p,...time});if(p.scheduledFor)quote={...quote,scheduledFor:time}}catch(e){fail(409,e instanceof RangeError?e.message:'Pedido inválido.')}
 const q=JSON.stringify(quote),capacity=JSON.stringify(current.menu.items.map(x=>({id:x.id,quantity:x.quantity}))),code=id.replaceAll('-','').slice(0,8).toUpperCase();
 try{const [,,r]=await sql.transaction([scope(sql,o),lock(sql,o),sql`
 WITH requested AS(SELECT x->>'itemId' item_id,sum((x->>'quantity')::int) n FROM jsonb_array_elements(${q}::jsonb->'items') x GROUP BY 1),
 used AS(SELECT x->>'itemId' item_id,sum((x->>'quantity')::int) n FROM anna_food.pilot_orders a CROSS JOIN LATERAL jsonb_array_elements(a.quote->'items') x WHERE a.organization_id=${o}::uuid AND a.unit_id=${u}::uuid AND a.service_day=${time.date}::date AND (a.status<>'canceled' OR EXISTS(SELECT 1 FROM anna_food.pilot_order_events e WHERE e.organization_id=a.organization_id AND e.unit_id=a.unit_id AND e.order_id=a.id AND e.status IN('preparing','ready','dispatched'))) GROUP BY 1),
 capacity AS(SELECT x->>'id' item_id,(x->>'quantity')::int n FROM jsonb_array_elements(${capacity}::jsonb) x),
 ins AS(INSERT INTO anna_food.pilot_orders(organization_id,unit_id,id,code,menu_revision,service_day,command,quote,created_by,comanda_id)
 SELECT ${o}::uuid,${u}::uuid,${id}::uuid,${code},${p.revision},${time.date}::date,${cmd}::jsonb,${q}::jsonb,${s.subject}::uuid,${c}::uuid
 WHERE EXISTS(SELECT 1 FROM anna_food.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND active AND NOT public_enabled AND slug LIKE 'cozinha-ficticia-%' AND current_revision=${p.revision})
 AND (${c}::uuid IS NULL OR EXISTS(SELECT 1 FROM anna_food.pilot_comandas z WHERE z.organization_id=${o}::uuid AND z.unit_id=${u}::uuid AND z.id=${c}::uuid AND z.closed_at IS NULL))
 AND ((${guestHash}::text IS NULL AND NOT EXISTS(SELECT 1 FROM anna_food.pilot_guest_links l WHERE l.organization_id=${o}::uuid AND l.unit_id=${u}::uuid AND l.id=${id}::uuid)) OR (${guestHash}::text IS NOT NULL AND EXISTS(SELECT 1 FROM anna_food.pilot_guest_links l WHERE l.organization_id=${o}::uuid AND l.unit_id=${u}::uuid AND l.id=${id}::uuid AND l.token_hash=${guestHash} AND l.revoked_at IS NULL AND l.expires_at>clock_timestamp())))
 AND NOT EXISTS(SELECT 1 FROM requested r LEFT JOIN used us USING(item_id) LEFT JOIN capacity c USING(item_id) WHERE c.n IS NULL OR r.n+coalesce(us.n,0)>c.n)
 AND (SELECT count(*) FROM anna_food.pilot_orders WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND service_day=${time.date}::date)<250
 ON CONFLICT DO NOTHING RETURNING *),
 ev AS(INSERT INTO anna_food.pilot_order_events(organization_id,unit_id,order_id,version,status,changed_by) SELECT organization_id,unit_id,id,version,status,created_by FROM ins RETURNING order_id)
 SELECT comanda_id AS "comandaId",id,code,unit_id AS "unitId",menu_revision AS revision,service_day::text AS day,status,version,quote,created_at AS "createdAt" FROM ins`]);if(r[0])return {order:view(r[0]),replayed:false};const replay=await existing(sql,o,u,id,cmd,guestHash);if(replay)return {order:replay,replayed:true};fail(409,'Capacidade, horário de atendimento, revisão ou código indisponível. Atualize o pedido.');}catch(e){if(e instanceof OrderError)throw e;if(e?.code==='23505'||e?.code==='40001')fail(409,'Conflito de pedido. Atualize antes de repetir.');throw e;}
}
export async function listPilotOrders(sql,s,u,mode='all'){if(!UUID(u)||!['all','active'].includes(mode))fail(400,'Selecione o estabelecimento.');const o=s.organizationId;const [,r]=await sql.transaction([scope(sql,o),sql`SELECT comanda_id AS "comandaId",(SELECT c.table_number FROM anna_food.pilot_comandas c WHERE c.organization_id=p.organization_id AND c.unit_id=p.unit_id AND c.id=p.comanda_id) AS "tableNumber",id,code,unit_id AS "unitId",menu_revision AS revision,service_day::text AS day,status,version,quote,created_at AS "createdAt" FROM anna_food.pilot_orders p WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND (${mode}='all' OR status NOT IN('delivered','canceled')) ORDER BY CASE WHEN ${mode}='active' THEN service_day END ASC,CASE WHEN ${mode}='active' THEN coalesce(quote->'scheduledFor'->>'time','00:00') END ASC,CASE WHEN ${mode}='active' THEN created_at END ASC,created_at DESC,id LIMIT ${mode==='active'?151:101}`]);const limit=mode==='active'?150:100;return {orders:r.slice(0,limit).map(view),truncated:r.length>limit,publicOrders:false};}
export async function transitionPilotOrder(sql,s,p,clock=()=>new Date()){
 if(!own(p,'id,status,unitId,version')||!UUID(p.id)||!UUID(p.unitId)||!Number.isInteger(p.version)||p.version<1||typeof p.status!=='string')fail(400,'Informe a atualização.');
 const o=s.organizationId,u=p.unitId,id=p.id;
 const [,r]=await sql.transaction([scope(sql,o),sql`SELECT status,version,quote FROM anna_food.pilot_orders WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`]);const a=r[0];if(!a||a.version!==p.version)fail(409,'Pedido atualizado. Recarregue a lista.');
 if(a.quote.scheduledFor&&p.status==='preparing'&&a.quote.scheduledFor.date>saoPaulo(clock()).date)fail(409,'Aguarde o dia agendado para iniciar o preparo.');
 try{advanceFood({status:a.status,quote:a.quote,receivedCents:0,events:[]},p.status)}catch(e){fail(409,e.message)}
 const [,,out]=await sql.transaction([scope(sql,o),lock(sql,o),sql`WITH changed AS(UPDATE anna_food.pilot_orders SET status=${p.status},version=version+1 WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid AND version=${p.version} AND status=${a.status} RETURNING *),ev AS(INSERT INTO anna_food.pilot_order_events(organization_id,unit_id,order_id,version,status,changed_by) SELECT organization_id,unit_id,id,version,status,${s.subject}::uuid FROM changed RETURNING order_id) SELECT comanda_id AS "comandaId",id,code,unit_id AS "unitId",menu_revision AS revision,service_day::text AS day,status,version,quote,created_at AS "createdAt" FROM changed`]);if(!out[0])fail(409,'Pedido atualizado. Recarregue a lista.');return {order:view(out[0])};
}

const dayValid=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
export async function fulfillmentReport(sql,s,u,day){
 if(!UUID(u)||!dayValid(day))fail(400,'Selecione a cozinha e uma data válida.');
 const o=s.organizationId;
 const [,rows]=await sql.transaction([scope(sql,o),sql`SELECT p.code,p.status,p.quote->>'channel' AS channel,(p.quote->>'totalCents')::bigint AS "totalCents",p.created_at AS "createdAt",p.quote->'scheduledFor' AS "scheduledFor", (SELECT max(e.created_at) FROM anna_food.pilot_order_events e WHERE e.organization_id=p.organization_id AND e.unit_id=p.unit_id AND e.order_id=p.id AND e.status='ready') AS "readyAt", (SELECT max(e.created_at) FROM anna_food.pilot_order_events e WHERE e.organization_id=p.organization_id AND e.unit_id=p.unit_id AND e.order_id=p.id AND e.status='dispatched') AS "dispatchedAt", (SELECT max(e.created_at) FROM anna_food.pilot_order_events e WHERE e.organization_id=p.organization_id AND e.unit_id=p.unit_id AND e.order_id=p.id AND e.status='delivered') AS "deliveredAt" FROM anna_food.pilot_orders p JOIN anna_food.units u ON u.organization_id=p.organization_id AND u.id=p.unit_id WHERE p.organization_id=${o}::uuid AND p.unit_id=${u}::uuid AND p.service_day=${day}::date AND NOT u.public_enabled AND u.slug LIKE 'cozinha-ficticia-%' AND p.quote->>'channel' IN ('pickup','delivery') ORDER BY p.created_at,p.code LIMIT 251`]);
 if(rows.length>250)fail(409,'Limite diário excedido. Consulte o histórico de pedidos.');
 const counts={pickupReady:0,deliveryReady:0,inTransit:0,delivered:0,canceled:0,preparing:0,deliveredCents:0};
 const orders=rows.map(r=>{const totalCents=Number(r.totalCents);if(!Number.isSafeInteger(totalCents)||totalCents<0)fail(503,'Total de pedido não confirmado.');
 if(r.status==='ready')counts[r.channel==='pickup'?'pickupReady':'deliveryReady']++;
 else if(r.status==='dispatched')counts.inTransit++;
 else if(r.status==='delivered'){counts.delivered++;counts.deliveredCents+=totalCents;}
 else if(r.status==='canceled')counts.canceled++;else counts.preparing++;
 return {...r,totalCents};});
 if(!Number.isSafeInteger(counts.deliveredCents))fail(503,'Total apurado fora do limite.');
 return {day,timezone:'America/Fortaleza',counts,orders,publicOrders:false,paymentStatus:'not_registered',noticeMode:'in_app_only'};
}
