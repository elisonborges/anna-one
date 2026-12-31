import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {validateMenu,foodHours} from '../../../shared/commercial-core/food-order.mjs';
import {OrderError,submitPilotOrder} from './pilot-orders.mjs';
const fail=(s,m)=>{throw new OrderError(s,m)},scope=(sql,o)=>sql`SELECT set_config('anna_food.organization_id',${o},true)`,lock=(sql,o)=>sql`SELECT pg_advisory_xact_lock(hashtext(${o}))`;
const exact=(p,keys)=>p&&typeof p==='object'&&!Array.isArray(p)&&Object.keys(p).sort().join(',')===keys;
const hex=a=>[...new Uint8Array(a)].map(x=>x.toString(16).padStart(2,'0')).join('');
const digest=async token=>hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token)));
const tokenFormat=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const obscure=()=>fail(404,'Link de teste inválido, expirado ou encerrado.');
const unitOkay=m=>m?.active===true&&m?.slug?.startsWith('cozinha-ficticia-')&&typeof m?.menu?.name==='string'&&/fictícia/i.test(m.menu.name);
export async function issueGuestLink(sql,s,p){
 if(!exact(p,'unitId')||!isUuid(p.unitId))fail(400,'Selecione uma unidade fictícia.');
 const o=s.organizationId,u=p.unitId,id=crypto.randomUUID(),token=hex(crypto.getRandomValues(new Uint8Array(32))),hash=await digest(token);
 const [,,r]=await sql.transaction([scope(sql,o),lock(sql,o),sql`WITH eligible AS(SELECT u.id FROM anna_food.units u JOIN anna_food.menu_revisions m ON m.organization_id=u.organization_id AND m.unit_id=u.id AND m.revision=u.current_revision WHERE u.organization_id=${o}::uuid AND u.id=${u}::uuid AND u.active AND NOT u.public_enabled AND u.slug LIKE 'cozinha-ficticia-%' AND m.document->>'name' ILIKE '%fictícia%' AND m.document->>'accepting'='true' AND m.document ? 'fulfillment' AND (SELECT count(*) FROM anna_food.pilot_guest_links WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND created_at>clock_timestamp()-interval '24 hours')<20),
 ended AS(UPDATE anna_food.pilot_guest_links SET revoked_at=clock_timestamp() WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND revoked_at IS NULL AND EXISTS(SELECT 1 FROM eligible) RETURNING id),
 stamp AS(SELECT clock_timestamp() AS t),
 ins AS(INSERT INTO anna_food.pilot_guest_links(organization_id,unit_id,id,token_hash,created_by,created_at,expires_at) SELECT ${o}::uuid,${u}::uuid,${id}::uuid,${hash},${s.subject}::uuid,t,t+interval '30 minutes' FROM stamp WHERE EXISTS(SELECT 1 FROM eligible) RETURNING expires_at)
 SELECT expires_at AS "expiresAt" FROM ins`]);if(!r[0])fail(409,'Ative uma unidade fictícia, aceite pedidos internos e salve. Limite de 20 links de teste por dia.');
 return {token,expiresAt:r[0].expiresAt,maxOrders:1,publicOrders:false};
}
export async function revokeGuestLink(sql,s,p){
 if(!exact(p,'unitId')||!isUuid(p.unitId))fail(400,'Selecione a unidade fictícia.');
 const o=s.organizationId,u=p.unitId;const [,,r]=await sql.transaction([scope(sql,o),lock(sql,o),sql`UPDATE anna_food.pilot_guest_links SET revoked_at=clock_timestamp() WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND revoked_at IS NULL RETURNING id`]);return {revoked:r.length,publicOrders:false};
}
export async function guestLinkState(sql,s,u){if(!isUuid(u))fail(400,'Selecione a unidade fictícia.');const o=s.organizationId;const [,r]=await sql.transaction([scope(sql,o),sql`SELECT CASE WHEN p.id IS NOT NULL THEN greatest(l.created_at+interval '4 hours',CASE WHEN p.quote ? 'scheduledFor' THEN (((p.quote->'scheduledFor'->>'date')||' '||(p.quote->'scheduledFor'->>'time'))::timestamp AT TIME ZONE 'America/Fortaleza') + interval '4 hours' ELSE l.created_at+interval '4 hours' END) ELSE l.expires_at END AS "expiresAt",(p.id IS NOT NULL) AS used FROM anna_food.pilot_guest_links l JOIN anna_food.units u ON u.organization_id=l.organization_id AND u.id=l.unit_id LEFT JOIN anna_food.pilot_orders p ON p.organization_id=l.organization_id AND p.unit_id=l.unit_id AND p.id=l.id WHERE l.organization_id=${o}::uuid AND l.unit_id=${u}::uuid AND l.revoked_at IS NULL AND (l.expires_at>clock_timestamp() OR (p.id IS NOT NULL AND greatest(l.created_at+interval '4 hours',CASE WHEN p.quote ? 'scheduledFor' THEN (((p.quote->'scheduledFor'->>'date')||' '||(p.quote->'scheduledFor'->>'time'))::timestamp AT TIME ZONE 'America/Fortaleza') + interval '4 hours' ELSE l.created_at+interval '4 hours' END)>clock_timestamp())) AND u.active AND NOT u.public_enabled ORDER BY l.created_at DESC LIMIT 1`]);return {active:!!r[0],expiresAt:r[0]?.expiresAt??null,used:r[0]?.used??false,publicOrders:false}}
async function guestLookup(sql,o,token,tracking=false){
 if(!tokenFormat(token))obscure();const hash=await digest(token);
 const [,r]=await sql.transaction([scope(sql,o),sql`SELECT l.id,l.unit_id AS "unitId",l.created_by AS "issuer",CASE WHEN p.id IS NOT NULL THEN greatest(l.created_at+interval '4 hours',CASE WHEN p.quote ? 'scheduledFor' THEN (((p.quote->'scheduledFor'->>'date')||' '||(p.quote->'scheduledFor'->>'time'))::timestamp AT TIME ZONE 'America/Fortaleza') + interval '4 hours' ELSE l.created_at+interval '4 hours' END) ELSE l.expires_at END AS "trackingExpiresAt",l.expires_at AS "expiresAt",u.active,u.slug,u.current_revision AS revision,m.document AS menu,p.code,p.status,p.version,p.quote,p.command->'lines' AS "repeatLines",p.service_day::text AS day,(SELECT coalesce(jsonb_agg(jsonb_build_object('status',e.status,'at',e.created_at) ORDER BY e.version),'[]'::jsonb) FROM anna_food.pilot_order_events e WHERE e.organization_id=p.organization_id AND e.unit_id=p.unit_id AND e.order_id=p.id) AS timeline FROM anna_food.pilot_guest_links l JOIN anna_food.units u ON u.organization_id=l.organization_id AND u.id=l.unit_id JOIN anna_food.menu_revisions m ON m.organization_id=u.organization_id AND m.unit_id=u.id AND m.revision=u.current_revision LEFT JOIN anna_food.pilot_orders p ON p.organization_id=l.organization_id AND p.unit_id=l.unit_id AND p.id=l.id WHERE l.organization_id=${o}::uuid AND l.token_hash=${hash} AND l.revoked_at IS NULL AND (l.expires_at>clock_timestamp() OR (${tracking}::boolean AND p.id IS NOT NULL AND greatest(l.created_at+interval '4 hours',CASE WHEN p.quote ? 'scheduledFor' THEN (((p.quote->'scheduledFor'->>'date')||' '||(p.quote->'scheduledFor'->>'time'))::timestamp AT TIME ZONE 'America/Fortaleza') + interval '4 hours' ELSE l.created_at+interval '4 hours' END)>clock_timestamp())) AND NOT u.public_enabled`]);const a=r[0];if(!a||!unitOkay(a))obscure();return {...a,hash};
}
const shopKey=(o,u)=>digest('food-favorites-v1:'+o+':'+u);
const safeOrder=a=>({code:a.code,status:a.status,version:a.version,quote:a.quote,day:a.day,timeline:a.timeline??[],repeatLines:a.repeatLines??[],paymentStatus:'not_registered',fiscalStatus:'not_issued'});
const civil=now=>{const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Fortaleza',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now).map(x=>[x.type,x.value]));return {date:parts.year+'-'+parts.month+'-'+parts.day,time:parts.hour+':'+parts.minute}};
export async function guestMenu(sql,o,p,clock){
 if(!exact(p,'token'))obscure();const a=await guestLookup(sql,o,p.token,true);if(a.code)return {order:safeOrder(a),shopKey:await shopKey(o,a.unitId),expiresAt:a.trackingExpiresAt,publicOrders:false};
 const source=validateMenu(a.menu),time=civil(clock()),hours=foodHours(source,time.date),accepting=source.accepting&&hours.enabled&&time.time>=hours.open&&time.time<hours.close;
 const {phone,instagram,...menu}=source;return {shopKey:await shopKey(o,a.unitId),scheduledAllowed:source.accepting&&source.fulfillment?.scheduled===true,menu:{...menu,accepting,items:menu.items.filter(i=>i.available&&i.quantity>0).map(i=>({...i,quantity:Math.min(i.quantity,99)}))},time,expiresAt:a.expiresAt,publicOrders:false};
}
export async function guestSubmit(sql,o,p,clock){
 if(!(exact(p,'channel,lines,revision,token')||exact(p,'channel,lines,revision,scheduledFor,token')&&p.scheduledFor!==null)||!['pickup','delivery'].includes(p.channel))fail(400,'Confira os dados do pedido fictício.');
 const a=await guestLookup(sql,o,p.token);
 const result=await submitPilotOrder(sql,{organizationId:o,subject:a.issuer},{unitId:a.unitId,requestId:a.id,revision:p.revision,channel:p.channel,lines:p.lines,...(p.scheduledFor!==undefined?{scheduledFor:p.scheduledFor}:{})},clock,a.hash);
 const confirmed=await guestLookup(sql,o,p.token,true);return {order:safeOrder(confirmed),shopKey:await shopKey(o,confirmed.unitId),expiresAt:confirmed.trackingExpiresAt,replayed:result.replayed,publicOrders:false};
}
