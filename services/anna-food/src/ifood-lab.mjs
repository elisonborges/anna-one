// AnnA Food lab adapter. All transport is a deterministic fake; no network fetch here.
import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {OrderError} from './pilot-orders.mjs';
const fail=(s,m)=>{throw new OrderError(s,m)},uuid=x=>typeof x==='string'&&isUuid(x),enc=new TextEncoder();
const events=Object.freeze({PLACED:'PLC',CONFIRMED:'CFM',PREPARATION_STARTED:'PRS',READY_TO_PICKUP:'RTP',DISPATCHED:'DSP',CONCLUDED:'CON',CANCELLED:'CAN',CANCELLATION_REQUESTED:'CAR',CANCELLATION_REQUEST_FAILED:'CARF',ORDER_PATCHED:'OPA',HANDSHAKE_DISPUTE:'HSD',HANDSHAKE_SETTLEMENT:'HSS',RECOMMENDED_PREPARATION_START:'RPS'});
export const scenarios=['delivery','pickup','cancellation','contingency'];
const iso=x=>{if(typeof x!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(x)||!Number.isFinite(Date.parse(x)))fail(400,'Horário de evento inválido.');return new Date(x).toISOString();};
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const digest=async s=>hex(await crypto.subtle.digest('SHA-256',typeof s==='string'?enc.encode(s):s));
const hmacKey=secret=>crypto.subtle.importKey('raw',secret,{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
export async function verifyIfoodSignature(raw,signature,secret){if(!(raw instanceof Uint8Array)||raw.byteLength>32768||typeof signature!=='string'||!(/^[0-9a-f]{64}$/i.test(signature))||!(secret instanceof Uint8Array)||!secret.byteLength)return false;const bytes=Uint8Array.from(signature.match(/../g).map(x=>parseInt(x,16)));return crypto.subtle.verify('HMAC',await hmacKey(secret),bytes,raw);}
export function normalizeIfoodEvent(e,merchantId,orderId){if(!e||Array.isArray(e)||!uuid(e.id)||!uuid(e.orderId)||!uuid(e.merchantId)||e.merchantId!==merchantId||e.orderId!==orderId||e.category!=='FOOD'||e.salesChannel!=='IFOOD'||typeof e.fullCode!=='string'||events[e.fullCode]!==e.code)fail(400,'Evento não reconhecido ou fora da loja/pedido fictício.');return {id:e.id,merchantId:e.merchantId,orderId:e.orderId,category:'FOOD',salesChannel:'IFOOD',code:e.code,fullCode:e.fullCode,createdAt:iso(e.createdAt)};}
const cent=n=>{if(typeof n!=='number'||!Number.isFinite(n)||n<0||n>10000000)fail(400,'Valor de pedido inválido.');const c=Math.round(n*100);if(Math.abs(n*100-c)>0.000001)fail(400,'Valor com fração de centavo.');return c;};
export function normalizeIfoodOrder(o,merchantId,orderId){
 if(!o||o.id!==orderId||o.merchant?.id!==merchantId||!uuid(merchantId)||!uuid(orderId)||o.isTest!==true||o.category!=='FOOD'||o.salesChannel!=='IFOOD'||!['DELIVERY','TAKEOUT'].includes(o.orderType)||o.orderTiming!=='IMMEDIATE'||typeof o.displayId!=='string'||!/^\d{4}$/.test(o.displayId)||!Array.isArray(o.items)||!o.items.length||o.items.length>40)fail(400,'Pedido de teste não reconhecido.');
 const items=o.items.map(i=>{if(typeof i.name!=='string'||!i.name||i.name.length>80||typeof i.externalCode!=='string'||!i.externalCode.startsWith('TEST-')||i.externalCode.length>40||i.unit!=='UN'||!Number.isSafeInteger(i.quantity)||i.quantity<1||i.quantity>99)fail(400,'Item fictício inválido.');const unitPriceCents=cent(i.unitPrice),optionsCents=cent(i.optionsPrice),customizationCents=cent(i.customizationPrice),totalCents=cent(i.totalPrice);
 if(unitPriceCents*i.quantity+optionsCents+customizationCents!==totalCents)fail(400,'Composição do item divergente.');
 return {externalCode:i.externalCode,name:i.name,quantity:i.quantity,unitPriceCents,optionsCents,customizationCents,totalCents,commerceMapping:null};});
 const t=o.total||{},p=o.payments||{},subtotalCents=cent(t.subTotal),deliveryFeeCents=cent(t.deliveryFee),benefitsCents=cent(t.benefits),additionalFeesCents=cent(t.additionalFees),totalCents=cent(t.orderAmount),prepaidCents=cent(p.prepaid),pendingCents=cent(p.pending);
 if(items.reduce((s,i)=>s+i.totalCents,0)!==subtotalCents||subtotalCents+deliveryFeeCents+additionalFeesCents-benefitsCents!==totalCents||prepaidCents+pendingCents!==totalCents||o.orderType==='TAKEOUT'&&deliveryFeeCents!==0)fail(400,'Totais do pedido de teste divergentes.');
 return {id:o.id,displayId:o.displayId,merchantId,channel:o.orderType==='DELIVERY'?'delivery':'pickup',createdAt:iso(o.createdAt),items,subtotalCents,deliveryFeeCents,benefitsCents,additionalFeesCents,totalCents,prepaidCents,pendingCents,isTest:true,financialSettlement:'not_reconciled',commercialRelease:false};
}
const next={PLACED:'received',CONFIRMED:'confirmed',PREPARATION_STARTED:'preparing',READY_TO_PICKUP:'ready',DISPATCHED:'dispatched',CONCLUDED:'delivered',CANCELLED:'canceled'};
const rank={received:1,confirmed:2,preparing:3,ready:4,dispatched:5,delivered:6};
export function projectIfoodEvents(rows,channel){let status='waiting',cancelRequested=false,reviewRequired=false;const applied=[];for(const e of [...rows].sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id))){const kind=e.fullCode,to=next[kind];if(kind==='CANCELLATION_REQUESTED'){cancelRequested=true;applied.push({id:e.id,outcome:'review'});continue}if(kind==='CANCELLATION_REQUEST_FAILED'){cancelRequested=false;reviewRequired=true;applied.push({id:e.id,outcome:'review'});continue}
 if(!to){if(kind!=='RECOMMENDED_PREPARATION_START')reviewRequired=true;applied.push({id:e.id,outcome:'review'});continue}
 if(status==='waiting'&&to!=='received'){reviewRequired=true;applied.push({id:e.id,outcome:'missing_initial'});continue}
 if(status==='canceled'||status==='delivered'){if(status!==to){reviewRequired=true;applied.push({id:e.id,outcome:'review_terminal'})}else applied.push({id:e.id,outcome:'unchanged'});continue}
 if(to==='canceled'){status=to;cancelRequested=false;applied.push({id:e.id,outcome:'applied'});continue}
 if(rank[to]<=rank[status]){applied.push({id:e.id,outcome:'stale'});continue}
 // A pickup can be concluded directly after ready; any missing prior signal is flagged.
 if(status!=='waiting'&&rank[to]>rank[status]+1&&!(channel==='pickup'&&status==='ready'&&to==='delivered'))reviewRequired=true;
 status=to;applied.push({id:e.id,outcome:'applied'});}
 return {status,cancelRequested,reviewRequired,applied};}
const derive=async (run,label)=>{let h=await digest(run+':'+label);return h.slice(0,8)+'-'+h.slice(8,12)+'-4'+h.slice(13,16)+'-8'+h.slice(17,20)+'-'+h.slice(20,32);};
const fixedRaws=async(run,scenario,now)=>{const merchantId=await derive(run,'merchant'),orderId=await derive(run,'order'),pickup=scenario==='pickup',t=new Date(now).toISOString();
 const subtotal=23.5+5.5,fee=pickup?0:7.5,additionalFees=1,benefits=3,total=subtotal+fee+additionalFees-benefits;
 const order={id:orderId,displayId:'1234',category:'FOOD',salesChannel:'IFOOD',orderTiming:'IMMEDIATE',orderType:pickup?'TAKEOUT':'DELIVERY',createdAt:t,isTest:true,merchant:{id:merchantId,name:'Loja fictícia'},items:[{name:'Quentinha de teste',externalCode:'TEST-Q',quantity:1,unit:'UN',unitPrice:21.5,optionsPrice:2,customizationPrice:0,totalPrice:23.5},{name:'Suco de teste',externalCode:'TEST-S',quantity:1,unit:'UN',unitPrice:5.5,optionsPrice:0,customizationPrice:0,totalPrice:5.5}],total:{subTotal:subtotal,deliveryFee:fee,benefits,additionalFees,orderAmount:total},payments:{prepaid:20,pending:total-20}};
 const seq=scenario==='cancellation'?['PLACED','CONFIRMED','CANCELLATION_REQUESTED','CANCELLED']:['PLACED','CONFIRMED','PREPARATION_STARTED','READY_TO_PICKUP',...(pickup?[]:['DISPATCHED']),'CONCLUDED'];
 if(scenario==='contingency')seq.splice(3,0,'ORDER_PATCHED');
 const batch=await Promise.all(seq.map(async (fullCode,i)=>({id:await derive(run,'event-'+i),merchantId,orderId,code:events[fullCode],fullCode,category:'FOOD',salesChannel:'IFOOD',createdAt:new Date(+new Date(t)+i*60000).toISOString()})));
 return {merchantId,orderId,order,batch};};
export async function simulateIfood(run,scenario,now=new Date()){
 if(!uuid(run)||!scenarios.includes(scenario))fail(400,'Cenário fictício inválido.');
 const fixture=await fixedRaws(run,scenario,now),{merchantId,orderId}=fixture,secret=crypto.getRandomValues(new Uint8Array(32)),checks=[],accepted=new Map();
 // A sealed transport simulator: never calls fetch or consumes real credentials.
 let tokens=0,polls=0,details=0;const fake=async (path,token)=>{if(path==='/authentication/v1.0/oauth/token'){tokens++;return {status:200,body:{accessToken:'fixture-token-'+tokens,expiresIn:3600}}}if(token!=='fixture-token-'+tokens)return {status:401};if(path==='/events/v1.0/events:polling'){polls++;if(scenario==='contingency'&&polls===1)return {status:401};if(scenario==='contingency'&&polls===2)return {status:429};return {status:200,body:fixture.batch}}if(path==='/order/v1.0/orders/'+orderId){details++;if(scenario==='contingency'&&details===1)return {status:404};return {status:200,body:fixture.order}}return {status:404}};
 let token=(await fake('/authentication/v1.0/oauth/token')).body.accessToken,poll=await fake('/events/v1.0/events:polling',token);if(poll.status===401){token=(await fake('/authentication/v1.0/oauth/token')).body.accessToken;checks.push('token_renewed');poll=await fake('/events/v1.0/events:polling',token)}if(poll.status===429){checks.push('rate_limit_backoff_simulated');poll=await fake('/events/v1.0/events:polling',token)}if(poll.status!==200)fail(503,'Polling fictício indisponível.');
 let detail=await fake('/order/v1.0/orders/'+orderId,token);if(detail.status===404){checks.push('details_retry_simulated');detail=await fake('/order/v1.0/orders/'+orderId,token)}if(detail.status!==200)fail(503,'Detalhes fictícios indisponíveis.');
 const order=normalizeIfoodOrder(detail.body,merchantId,orderId);
 let duplicates=0,conflicts=0,rejected=0;async function ingest(raw){const e=normalizeIfoodEvent(raw,merchantId,orderId),hash=await digest(JSON.stringify(e));if(accepted.has(e.id)){if(accepted.get(e.id).hash===hash){duplicates++;return}conflicts++;return}accepted.set(e.id,{...e,hash});}
 // Out-of-order delivery and duplicate retries, matching at-least-once event delivery.
 const batch=[...poll.body];if(scenario==='contingency'){[batch[0],batch[1]]=[batch[1],batch[0]];checks.push('out_of_order');}for(const e of batch)await ingest(e);await ingest(batch[0]);
 const raw=enc.encode(JSON.stringify(batch[0])),sig=hex(await crypto.subtle.sign('HMAC',await hmacKey(secret),raw));if(!await verifyIfoodSignature(raw,sig,secret))fail(503,'Falha da assinatura simulada.');checks.push('signature_valid');
 const changed=enc.encode(JSON.stringify({...batch[0],createdAt:new Date(+now+86400000).toISOString()}));if(await verifyIfoodSignature(changed,sig,secret))fail(503,'Assinatura não rejeitou alteração.');rejected++;checks.push('signature_invalid_rejected');
 try{await ingest({...batch[0],merchantId:await derive(run,'other-merchant')});fail(503,'Loja divergente não rejeitada.')}catch(e){if(e.status!==400)throw e;rejected++;checks.push('foreign_merchant_rejected')}
 if(scenario==='contingency'){await ingest({...batch[0],createdAt:new Date(+now+86400000).toISOString()});checks.push('id_conflict_rejected')}
 const rows=[...accepted.values()],project=projectIfoodEvents(rows,order.channel);return {order,rows,project,checks,duplicates,conflicts,rejected,simulationOnly:true,externalRequests:0,credentialsConfigured:false};
}
