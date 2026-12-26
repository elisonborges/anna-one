import test from 'node:test';import assert from 'node:assert/strict';import {partnerRoute,projectionTarget,normalizePartnerProjection} from '../src/partner-commercial.js';import {COMMERCIAL_PILOT} from '../src/commercial-entitlements.js';
const order='11111111-1111-4111-8111-111111111111',op='22222222-2222-4222-8222-222222222222',id='33333333-3333-4333-8333-333333333333';
const guia={schema:'anna-guia-business-v1',institution_id:COMMERCIAL_PILOT,checked_at:new Date().toISOString(),order_id:order,plan:'catalog',duration_days:30,amount_cents:10001,currency:'BRL',payment_status:'paid',payment_recorded:true,applied:true,ad_status:'active',ad_starts_at:'2026-12-01T00:00:00Z',ad_ends_at:'2026-12-31T00:00:00Z',financial_posting:false};
const media={schema:'anna-media-business-v1',institution_id:COMMERCIAL_PILOT,checked_at:new Date().toISOString(),campaign_id:1,partner_id:2,start_date:'2026-12-01',end_date:'2026-12-31',campaign_status:'approved',partner_active:true,business_order_id:order,business_contract_id:order,business_right_id:order,pilot_screens:1,verified_plays:4,billable:false,settlement_authorized:false};
test('Source facts strictly scoped; minimization strips unrequested fields and rejects divergence',()=>{
 const g=projectionTarget({source:'guia',order_id:order});assert.equal(g.url,undefined);assert.equal(normalizePartnerProjection(g,{...guia,professional_name:'private',checkout_url:'private'}).snapshot.professional_name,undefined);
 assert.throws(()=>normalizePartnerProjection(g,{...guia,order_id:id}));assert.throws(()=>normalizePartnerProjection(g,{...guia,financial_posting:true}));assert.throws(()=>normalizePartnerProjection(g,{...guia,checked_at:'2020-01-01T00:00:00Z'}));
 const m=projectionTarget({source:'media',campaign_id:1,partner_id:2});assert.match(m.url,/^https:\/\/anna-media-network\.elisonborg\.workers\.dev/);assert.equal(normalizePartnerProjection(m,media).snapshot.verified_plays,4);assert.throws(()=>normalizePartnerProjection(m,{...media,partner_id:3}));assert.throws(()=>normalizePartnerProjection(m,{...media,settlement_authorized:true}));assert.equal(projectionTarget({source:'media',campaign_id:-1,partner_id:2}),null);
});
const payload={source:'guia',order_id:order,confirmed:true,request_id:op,snapshot:{financial_posting:true}};
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const invoke=({b=payload,scope=new Set([COMMERCIAL_PILOT]),execute,fetcher,env={},trustedGuia=null})=>partnerRoute({request:new Request('https://business.example/v1/partner-commercial',{method:'POST',headers:{Authorization:'Bearer fixture'}}),path:'/v1/partner-commercial',env,sql:null,tenant:'t',user:'u',execute,body:async()=>b,fail,send:(body,status=200)=>({body,status}),masterInstitutions:async()=>scope,requestId:x=>x.request_id,fetcher,trustedGuia});
test('Source unavailable or wrong context never creates snapshot; receipt replay never repeats call',async()=>{
 let calls=0;const exec=async(s,t,u,q)=>{if(q==='SELECT 1')return {role:'owner',rows:[]};if(q.includes('partner_commercial_receipts'))return {role:'owner',rows:[]};throw Error('Unexpected write');};
 await assert.rejects(invoke({scope:new Set(),execute:exec,fetcher:()=>{throw Error('unexpected');}}),e=>e.status===403);
 await assert.rejects(invoke({execute:exec,fetcher:()=>{throw Error('unexpected egress');}}),e=>e.status===409);
 const look=await invoke({execute:exec,trustedGuia:{lookupOnly:true}});assert.equal(look.body.found,false);assert.equal(look.body.financial_posting,false);
 await assert.rejects(invoke({execute:exec,trustedGuia:{lookupOnly:false,projection:{...guia,order_id:id}}}),e=>e.status===503);
 const replay=async(s,t,u,q)=>q==='SELECT 1'?{role:'owner',rows:[]}:{role:'owner',rows:[{operation:'record',result:{id,source:'guia',external_key:order}}]};
 const r=await invoke({execute:replay,fetcher:()=>{calls++;throw Error('unexpected');}});assert.equal(r.body.reused,true);assert.equal(calls,0);
});
test('Private Guide projection is normalized and caller-provided snapshot ignored',async()=>{
 let writes=0;const exec=async(s,t,u,q,args,serial)=>{if(q==='SELECT 1')return {role:'owner',rows:[]};if(q.includes('partner_commercial_receipts'))return {role:'owner',rows:[]};assert.match(q,/run_partner_commercial/);assert.equal(serial,true);const p=JSON.parse(args[2]);assert.equal(p.snapshot.financial_posting,false);assert.equal(p.snapshot.amount_cents,10001);writes++;return {role:'owner',rows:[{item:{id},reused:false}]};};
 const r=await invoke({execute:exec,trustedGuia:{lookupOnly:false,projection:guia},fetcher:()=>{throw Error('No public fetch');}});
 assert.equal(r.status,201);assert.equal(writes,1);assert.equal(r.body.settlement_authorized,false);
});

test('Media uses the internal service binding and never leaks authorization to another origin',async()=>{
 const exec=async(s,t,u,q)=>{if(q==='SELECT 1')return {role:'owner',rows:[]};if(q.includes('partner_commercial_receipts'))return {role:'owner',rows:[]};throw Error('Unexpected write');};
 let called=0;
 await assert.rejects(invoke({b:{source:'media',campaign_id:1,partner_id:2,confirmed:true,request_id:op},execute:exec,env:{MEDIA_NETWORK:{fetch:async req=>{called++;assert.equal(req.url,projectionTarget({source:'media',campaign_id:1,partner_id:2}).url);assert.equal(req.headers.get('Authorization'),'Bearer fixture');assert.equal(req.redirect,'manual');return Response.json({error:'Not found'},{status:404});}}},fetcher:()=>{throw Error('Public network must not be used');}}),e=>e.status===404);
 assert.equal(called,1);
});

test('Private binding does not accept Media data or a public caller payload',async()=>{
 const exec=async(s,t,u,q)=>{if(q==='SELECT 1')return {role:'owner',rows:[]};if(q.includes('partner_commercial_receipts'))return {role:'owner',rows:[]};throw Error('Unexpected write');};
 await assert.rejects(invoke({b:{...payload,projection:guia,trustedGuia:{projection:guia}},execute:exec}),e=>e.status===409);
 await assert.rejects(invoke({b:{source:'media',campaign_id:1,partner_id:2,confirmed:true,request_id:op},execute:exec,trustedGuia:{projection:media}}),e=>e.status===400);
});
