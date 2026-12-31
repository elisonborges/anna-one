import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {quoteFood,advanceFood} from '../../../shared/commercial-core/food-order.mjs';
const own=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===k;
const UUID=x=>typeof x==='string'&&isUuid(x);
export class OrderError extends Error{constructor(status,message){super(message);this.status=status}}
const fail=(s,m)=>{throw new OrderError(s,m)};
const scope=(sql,o)=>sql`SELECT set_config('anna_food.organization_id',${o},true)`;
const lock=(sql,o)=>sql`SELECT pg_advisory_xact_lock(hashtext(${o}))`;
const view=r=>({id:r.id,code:r.code,unitId:r.unitId,revision:r.revision,day:r.day,status:r.status,version:r.version,quote:r.quote,createdAt:r.createdAt,customer:'Cliente fictício',paymentStatus:'not_registered',fiscalStatus:'not_issued'});
const validCommand=p=>{
 if(!own(p,'channel,lines,requestId,revision,unitId')||!UUID(p.unitId)||!UUID(p.requestId)||!Number.isSafeInteger(p.revision)||p.revision<1||!['pickup','delivery','table','counter'].includes(p.channel)||!Array.isArray(p.lines)||!p.lines.length||p.lines.length>40)fail(400,'Confira o pedido de teste.');
 for(const l of p.lines){if(!own(l,'choices,itemId,note,quantity,variantId')||typeof l.itemId!=='string'||typeof l.variantId!=='string'||l.note!==''||!Number.isInteger(l.quantity)||l.quantity<1||l.quantity>99||!l.choices||typeof l.choices!=='object'||Array.isArray(l.choices))fail(400,'Pedido fictício inválido. Não inclua dados pessoais.');}
 const json=JSON.stringify(p);if(new TextEncoder().encode(json).length>25000)fail(413,'Pedido excede o limite.');return json;
};
const saoPaulo=now=>{const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Fortaleza',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now).map(x=>[x.type,x.value]));return {date:parts.year+'-'+parts.month+'-'+parts.day,time:parts.hour+':'+parts.minute};};
async function existing(sql,o,u,id,cmd,guestHash=null){const [,r]=await sql.transaction([scope(sql,o),sql`SELECT id,code,unit_id AS "unitId",menu_revision AS revision,service_day::text AS day,status,version,quote,created_at AS "createdAt",command=${cmd}::jsonb AS matches FROM anna_food.pilot_orders WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid AND (${guestHash}::text IS NULL OR EXISTS(SELECT 1 FROM anna_food.pilot_guest_links l WHERE l.organization_id=${o}::uuid AND l.unit_id=${u}::uuid AND l.id=${id}::uuid AND l.token_hash=${guestHash} AND l.revoked_at IS NULL AND l.expires_at>clock_timestamp()))`]);if(r.length&&r[0].matches!==true)fail(409,'Identificador já usado com outro conteúdo.');return r[0]?view(r[0]):null;}
export async function submitPilotOrder(sql,s,p,clock=()=>new Date(),guestHash=null){
 const cmd=validCommand(p),o=s.organizationId,u=p.unitId,id=p.requestId;
 const old=await existing(sql,o,u,id,cmd,guestHash);if(old)return {order:old,replayed:true};
 const [,rows]=await sql.transaction([scope(sql,o),sql`SELECT u.active,u.slug,u.current_revision AS revision,m.document AS menu FROM anna_food.units u JOIN anna_food.menu_revisions m ON m.organization_id=u.organization_id AND m.unit_id=u.id AND m.revision=u.current_revision WHERE u.organization_id=${o}::uuid AND u.id=${u}::uuid AND NOT u.public_enabled`]);
 const current=rows[0];if(!current||!current.active||!current.slug.startsWith('cozinha-ficticia-'))fail(409,'Selecione uma cozinha fictícia ativa no piloto.');
 if(!current.menu.fulfillment)fail(409,'Salve as modalidades de atendimento antes do teste.');if(current.revision!==p.revision)fail(409,'Cardápio alterado. Atualize.');
 const time=saoPaulo(clock());let quote;try{quote=quoteFood(current.menu,{...p,...time})}catch(e){fail(409,e instanceof RangeError?e.message:'Pedido inválido.')}
 const q=JSON.stringify(quote),capacity=JSON.stringify(current.menu.items.map(x=>({id:x.id,quantity:x.quantity}))),code=id.replaceAll('-','').slice(0,8).toUpperCase();
 try{const [,,r]=await sql.transaction([scope(sql,o),lock(sql,o),sql`
 WITH requested AS(SELECT x->>'itemId' item_id,sum((x->>'quantity')::int) n FROM jsonb_array_elements(${q}::jsonb->'items') x GROUP BY 1),
 used AS(SELECT x->>'itemId' item_id,sum((x->>'quantity')::int) n FROM anna_food.pilot_orders a CROSS JOIN LATERAL jsonb_array_elements(a.quote->'items') x WHERE a.organization_id=${o}::uuid AND a.unit_id=${u}::uuid AND a.service_day=${time.date}::date AND (a.status<>'canceled' OR EXISTS(SELECT 1 FROM anna_food.pilot_order_events e WHERE e.organization_id=a.organization_id AND e.unit_id=a.unit_id AND e.order_id=a.id AND e.status IN('preparing','ready','dispatched'))) GROUP BY 1),
 capacity AS(SELECT x->>'id' item_id,(x->>'quantity')::int n FROM jsonb_array_elements(${capacity}::jsonb) x),
 ins AS(INSERT INTO anna_food.pilot_orders(organization_id,unit_id,id,code,menu_revision,service_day,command,quote,created_by)
 SELECT ${o}::uuid,${u}::uuid,${id}::uuid,${code},${p.revision},${time.date}::date,${cmd}::jsonb,${q}::jsonb,${s.subject}::uuid
 WHERE EXISTS(SELECT 1 FROM anna_food.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND active AND NOT public_enabled AND slug LIKE 'cozinha-ficticia-%' AND current_revision=${p.revision})
 AND ((${guestHash}::text IS NULL AND NOT EXISTS(SELECT 1 FROM anna_food.pilot_guest_links l WHERE l.organization_id=${o}::uuid AND l.unit_id=${u}::uuid AND l.id=${id}::uuid)) OR (${guestHash}::text IS NOT NULL AND EXISTS(SELECT 1 FROM anna_food.pilot_guest_links l WHERE l.organization_id=${o}::uuid AND l.unit_id=${u}::uuid AND l.id=${id}::uuid AND l.token_hash=${guestHash} AND l.revoked_at IS NULL AND l.expires_at>clock_timestamp())))
 AND NOT EXISTS(SELECT 1 FROM requested r LEFT JOIN used us USING(item_id) LEFT JOIN capacity c USING(item_id) WHERE c.n IS NULL OR r.n+coalesce(us.n,0)>c.n)
 AND (SELECT count(*) FROM anna_food.pilot_orders WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND service_day=${time.date}::date)<250
 ON CONFLICT DO NOTHING RETURNING *),
 ev AS(INSERT INTO anna_food.pilot_order_events(organization_id,unit_id,order_id,version,status,changed_by) SELECT organization_id,unit_id,id,version,status,created_by FROM ins RETURNING order_id)
 SELECT id,code,unit_id AS "unitId",menu_revision AS revision,service_day::text AS day,status,version,quote,created_at AS "createdAt" FROM ins`]);if(r[0])return {order:view(r[0]),replayed:false};const replay=await existing(sql,o,u,id,cmd,guestHash);if(replay)return {order:replay,replayed:true};fail(409,'Capacidade, horário de atendimento, revisão ou código indisponível. Atualize o pedido.');}catch(e){if(e instanceof OrderError)throw e;if(e?.code==='23505'||e?.code==='40001')fail(409,'Conflito de pedido. Atualize antes de repetir.');throw e;}
}
export async function listPilotOrders(sql,s,u,mode='all'){if(!UUID(u)||!['all','active'].includes(mode))fail(400,'Selecione o estabelecimento.');const o=s.organizationId;const [,r]=await sql.transaction([scope(sql,o),sql`SELECT id,code,unit_id AS "unitId",menu_revision AS revision,service_day::text AS day,status,version,quote,created_at AS "createdAt" FROM anna_food.pilot_orders WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND (${mode}='all' OR status NOT IN('delivered','canceled')) ORDER BY CASE WHEN ${mode}='active' THEN created_at END ASC,created_at DESC,id LIMIT ${mode==='active'?151:101}`]);const limit=mode==='active'?150:100;return {orders:r.slice(0,limit).map(view),truncated:r.length>limit,publicOrders:false};}
export async function transitionPilotOrder(sql,s,p){
 if(!own(p,'id,status,unitId,version')||!UUID(p.id)||!UUID(p.unitId)||!Number.isInteger(p.version)||p.version<1||typeof p.status!=='string')fail(400,'Informe a atualização.');
 const o=s.organizationId,u=p.unitId,id=p.id;
 const [,r]=await sql.transaction([scope(sql,o),sql`SELECT status,version,quote FROM anna_food.pilot_orders WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`]);const a=r[0];if(!a||a.version!==p.version)fail(409,'Pedido atualizado. Recarregue a lista.');
 try{advanceFood({status:a.status,quote:a.quote,receivedCents:0,events:[]},p.status)}catch(e){fail(409,e.message)}
 const [,,out]=await sql.transaction([scope(sql,o),lock(sql,o),sql`WITH changed AS(UPDATE anna_food.pilot_orders SET status=${p.status},version=version+1 WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid AND version=${p.version} AND status=${a.status} RETURNING *),ev AS(INSERT INTO anna_food.pilot_order_events(organization_id,unit_id,order_id,version,status,changed_by) SELECT organization_id,unit_id,id,version,status,${s.subject}::uuid FROM changed RETURNING order_id) SELECT id,code,unit_id AS "unitId",menu_revision AS revision,service_day::text AS day,status,version,quote,created_at AS "createdAt" FROM changed`]);if(!out[0])fail(409,'Pedido atualizado. Recarregue a lista.');return {order:view(out[0])};
}
