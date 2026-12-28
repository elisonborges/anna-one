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

test('New simulation rechecks exact fresh source snapshot, never trusts submitted evidence, and receipts are historical',async()=>{
 const {projectionTarget,normalizePartnerProjection}=await import('../src/partner-commercial.js');
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Fortaleza',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const m={...media,schema:'anna-media-business-v2',start_date:today,end_date:today,as_of_date:today,campaign_current:true,terminal_kind:null,lifecycle_revision:0,link_revision:new Date().toISOString(),screen_scope_digest:'a'.repeat(64),legacy_marked_plays:0,proof_audited:true,commercial_release:false,checked_at:new Date().toISOString()};
 const target=projectionTarget({source:'media',campaign_id:1,partner_id:2}),evidence=normalizePartnerProjection(target,m),preview={evidence_id:id,base_cents:9700,rate_bps:2500,assumptions:'Teste fictício',confirmed:true,request_id:op,source_check:{forged:true}};
 let writes=0,calls=0;const exec=async(s,t,u,q,args,serial)=>{if(q==='SELECT 1')return {role:'owner',rows:[]};if(q.includes('FROM business.partner_commercial_receipts r'))return {role:'owner',rows:[]};if(q.includes('SELECT source,external_key,snapshot'))return {role:'owner',rows:[evidence]};assert.match(q,/run_partner_commercial/);assert.equal(serial,true);const p=JSON.parse(args[2]);assert.deepEqual(p.source_check.snapshot,evidence.snapshot);assert.equal(p.source_check.forged,undefined);writes++;return {rows:[{item:{id},reused:false}]};};
 const invokePreview=(projection,execute=exec,envOverride=null)=>partnerRoute({request:new Request('https://business.example/v1/partner-commercial/preview',{method:'POST',headers:{Authorization:'Bearer fixture'}}),path:'/v1/partner-commercial/preview',env:envOverride??{MEDIA_NETWORK:{fetch:async req=>{calls++;assert.match(req.url,/contract=2$/);return Response.json(projection)}}},sql:null,tenant:'t',user:'u',execute,body:async()=>preview,fail,send:(body,status=200)=>({body,status}),masterInstitutions:async()=>new Set([COMMERCIAL_PILOT]),requestId:x=>x.request_id,fetcher:()=>{throw Error('no public fallback')}});
 for(const x of [{...m,screen_scope_digest:'b'.repeat(64)},{...m,proof_audited:false,verified_plays:0},{...m,campaign_status:'paused',campaign_current:false},{...m,checked_at:'2020-01-01T00:00:00Z'}])await assert.rejects(invokePreview(x),e=>[409,503].includes(e.status));
 await assert.rejects(invokePreview(m,exec,{}),e=>e.status===503);assert.equal(writes,0);
 assert.equal((await invokePreview(m)).status,201);assert.equal(writes,1);
 const before=calls,replay=async(s,t,u,q)=>q==='SELECT 1'?{role:'owner',rows:[]}:{rows:[{operation:'preview',result:{id},evidence_id:id,base_cents:'9700',rate_bps:2500,assumptions:'Teste fictício'}]};
 const r=await invokePreview(m,replay);assert.equal(r.body.historical_receipt,true);assert.equal(calls,before);assert.equal(writes,1);
});
test('Connect imports only exact authenticated Media event to local queue; no forged payload or external delivery',async()=>{
 const event={event_id:id,event_key:'anna-media:'+id,event_type:'media.commercial.link_declared',reference:'campaign:1',created_at:new Date().toISOString(),source_module:'anna-media-network',reason:'private'};
 const data={schema:'anna-media-connect-events-v1',institution_id:COMMERCIAL_PILOT,checked_at:new Date().toISOString(),automatic_delivery:false,financial_posting:false,commercial_release:false,items:[event]};
 let writes=0;const exec=async(s,t,u,q,args,serial)=>{if(q==='SELECT 1')return {role:'owner',rows:[]};assert.match(q,/run_media_connect_event/);assert.equal(serial,true);const p=JSON.parse(args[1]);assert.equal(p.reason,undefined);assert.equal(p.reference,'campaign:1');writes++;return {rows:[{item:{id},reused:writes>1}]};};
 const invokeEvent=d=>partnerRoute({request:new Request('https://business.example/v1/partner-commercial/events',{method:'POST',headers:{Authorization:'Bearer fixture'}}),path:'/v1/partner-commercial/events',env:{MEDIA_NETWORK:{fetch:async req=>{assert.ok(req.url.endsWith('&event='+id));return Response.json(d)}}},sql:null,tenant:'t',user:'u',execute:exec,body:async()=>({event_id:id,request_id:op,confirmed:true,reference:'forged'}),fail,send:(body,status=200)=>({body,status}),masterInstitutions:async()=>new Set([COMMERCIAL_PILOT]),requestId:x=>x.request_id});
 await assert.rejects(invokeEvent({...data,items:[{...event,event_key:'evil'}]}),e=>e.status===503);await assert.rejects(invokeEvent({...data,financial_posting:true}),e=>e.status===503);assert.equal(writes,0);
 const r=await invokeEvent(data);assert.equal(r.status,201);assert.equal(r.body.automatic_delivery,false);assert.equal((await invokeEvent(data)).status,200);
});
