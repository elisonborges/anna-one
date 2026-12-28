import {COMMERCIAL_PILOT} from './commercial-entitlements.js';
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const num=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const stamp=v=>typeof v==='string'&&v.length<=80&&Number.isFinite(Date.parse(v.replace(/([+-]\d{2})$/,'$1:00')));
const localDay=now=>Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Fortaleza',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now)).map(x=>[x.type,x.value]));
const canonical=v=>v!==null&&typeof v==='object'?Array.isArray(v)?v.map(canonical):Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const same=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const tuple=(v)=>v===null||uuid(v);
const failShape=()=>{throw Error('Resposta de origem incompatível');};
export function projectionTarget(b){
 if(b?.source==='guia'&&uuid(b.order_id))return {source:'guia',external_key:b.order_id.toLowerCase()};
 if(b?.source==='media'&&num(b.campaign_id,1,2147483647)&&num(b.partner_id,1,2147483647))return {source:'media',external_key:'campaign:'+b.campaign_id+':partner:'+b.partner_id,url:'https://anna-media-network.elisonborg.workers.dev/api/integrations/business?institution='+COMMERCIAL_PILOT+'&campaign='+b.campaign_id+'&partner='+b.partner_id+'&contract=2'};
 return null;
}
export function normalizePartnerProjection(target,d,now=Date.now()){
 if(!d||d.institution_id!==COMMERCIAL_PILOT||!stamp(d.checked_at)||Math.abs(now-Date.parse(d.checked_at))>300000)failShape();
 const {checked_at}=d;
 let snapshot;
 if(target.source==='guia'){
  if(d.schema!=='anna-guia-business-v1'||d.order_id?.toLowerCase()!==target.external_key||!['catalog','featured'].includes(d.plan)||!num(d.duration_days,1,365)||!num(d.amount_cents,100,2147483647)||d.currency!=='BRL'
   ||!['pending','paid','cancelled','expired','refunded'].includes(d.payment_status)||typeof d.payment_recorded!=='boolean'||typeof d.applied!=='boolean'||d.financial_posting!==false
   ||![null,'active','paused','expired','cancelled'].includes(d.ad_status)||!(d.ad_starts_at===null||stamp(d.ad_starts_at))||!(d.ad_ends_at===null||stamp(d.ad_ends_at)))failShape();
  snapshot={schema:d.schema,institution_id:d.institution_id,order_id:d.order_id.toLowerCase(),plan:d.plan,duration_days:d.duration_days,amount_cents:d.amount_cents,currency:d.currency,payment_status:d.payment_status,payment_recorded:d.payment_recorded,applied:d.applied,ad_status:d.ad_status,ad_starts_at:d.ad_starts_at,ad_ends_at:d.ad_ends_at,financial_posting:false};
 }else{
  if(!['anna-media-business-v1','anna-media-business-v2'].includes(d.schema)||!num(d.campaign_id,1,2147483647)||!num(d.partner_id,1,2147483647)||'campaign:'+d.campaign_id+':partner:'+d.partner_id!==target.external_key||!date(d.start_date)||!date(d.end_date)||d.end_date<d.start_date
    ||!['draft','review','approved','paused'].includes(d.campaign_status)||typeof d.partner_active!=='boolean'||![d.business_order_id,d.business_contract_id,d.business_right_id].every(tuple)||!num(d.pilot_screens,0,2147483647)||!num(d.verified_plays,0,2147483647)||d.billable!==false||d.settlement_authorized!==false)failShape();
  snapshot={schema:d.schema,institution_id:d.institution_id,campaign_id:d.campaign_id,partner_id:d.partner_id,start_date:d.start_date,end_date:d.end_date,campaign_status:d.campaign_status,partner_active:d.partner_active,business_order_id:d.business_order_id,business_contract_id:d.business_contract_id,business_right_id:d.business_right_id,pilot_screens:d.pilot_screens,verified_plays:d.verified_plays,billable:false,settlement_authorized:false};
  if(d.schema==='anna-media-business-v2'){
   const day=localDay(now),today=day.year+'-'+day.month+'-'+day.day;
   if(Math.abs(now-Date.parse(d.checked_at))>60000||d.as_of_date!==today||typeof d.campaign_current!=='boolean'||d.campaign_current!==(d.campaign_status==='approved'&&d.terminal_kind===null&&today>=d.start_date&&today<=d.end_date)||!['completed','cancelled',null].includes(d.terminal_kind)||!num(d.lifecycle_revision,0,2147483647)||(d.terminal_kind===null)!==(d.lifecycle_revision===0)||d.terminal_kind!==null&&d.campaign_status!=='paused'||!(d.link_revision===null||stamp(d.link_revision))||typeof d.screen_scope_digest!=='string'||!/^[a-f0-9]{64}$/.test(d.screen_scope_digest)||!num(d.legacy_marked_plays,0,2147483647)||typeof d.proof_audited!=='boolean'||!d.proof_audited&&d.verified_plays!==0||d.commercial_release!==false)failShape();
   const allRefs=[d.business_order_id,d.business_contract_id,d.business_right_id];if(d.link_revision===null?allRefs.some(x=>x!==null):allRefs.some(x=>!uuid(x)))failShape();
   snapshot={...snapshot,link_revision:d.link_revision,terminal_kind:d.terminal_kind,lifecycle_revision:d.lifecycle_revision,as_of_date:d.as_of_date,campaign_current:d.campaign_current,screen_scope_digest:d.screen_scope_digest,legacy_marked_plays:d.legacy_marked_plays,proof_audited:d.proof_audited,commercial_release:false};
  }

 }
 return {source:target.source,external_key:target.external_key,snapshot,checked_at};
}
const MEDIA_ORIGIN='https://anna-media-network.elisonborg.workers.dev';
async function mediaRead(url,request,env,fail){
 if(typeof env.MEDIA_NETWORK?.fetch!=='function')fail(503,'Conector privado Media indisponível.');
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25000);
 let res,raw;try{res=await env.MEDIA_NETWORK.fetch(new Request(url,{headers:{Authorization:request.headers.get('Authorization'),Origin:'https://annaone.com.br',Accept:'application/json'},redirect:'manual',signal:controller.signal}));if(res.ok)raw=await res.text();}catch{fail(503,'Origem indisponível. Nenhum registro criado.');}finally{clearTimeout(timer);}
 if(!res.ok){if([400,401,403,404,409].includes(res.status))fail(res.status,'Referência ou acesso não confirmado na origem. Nenhum registro criado.');fail(503,'Origem indisponível. Nenhum registro criado.');}
 try{if(raw.length>32000)throw Error();return JSON.parse(raw)}catch{fail(503,'Resposta da origem incompatível.');}
}
const mediaEventTypes=new Set(['media.commercial.link_declared','media.commercial.link_removed']);
export function normalizeMediaEvents(d,expected=null,now=Date.now()){
 if(d?.schema!=='anna-media-connect-events-v1'||d.institution_id!==COMMERCIAL_PILOT||!stamp(d.checked_at)||Math.abs(Date.parse(d.checked_at)-now)>60000||d.automatic_delivery!==false||d.financial_posting!==false||d.commercial_release!==false||!Array.isArray(d.items)||d.items.length>50)failShape();
 const items=d.items.map(e=>{if(!uuid(e.event_id)||e.event_key!=='anna-media:'+e.event_id.toLowerCase()||e.source_module!=='anna-media-network'||!mediaEventTypes.has(e.event_type)||!/^campaign:[1-9]\d{0,9}$/.test(e.reference)||Number(e.reference.slice(9))>2147483647||!stamp(e.created_at))failShape();return {event_id:e.event_id.toLowerCase(),event_key:e.event_key,event_type:e.event_type,reference:e.reference};});
 if(new Set(items.map(e=>e.event_key)).size!==items.length||expected!==null&&(items.length!==1||items[0].event_id!==expected.toLowerCase()))failShape();
 return items;
}
async function freshProjection(target,request,env,fail){
 const d=await mediaRead(target.url,request,env,fail);try{const p=normalizePartnerProjection(target,d);if(p.snapshot.schema!=='anna-media-business-v2')failShape();return p;}catch{fail(503,'Origem atual não confirmada. Consulte novamente.');}
}
export async function partnerRoute({request,path,env,sql,tenant,user,execute,body,fail,send,masterInstitutions,requestId,trustedGuia=null,fetcher=(input,init)=>fetch(input,init)}){
 const E=(q,p=[],serial=false)=>execute(sql,tenant,user,q,p,serial);
 if((await E('SELECT 1')).role!=='owner')fail(403,'Integração comercial restrita ao proprietário.');
 if(!(await masterInstitutions(request,env)).has(COMMERCIAL_PILOT))fail(403,'Piloto AnnA One fora do escopo Master.');
 if(path==='/v1/partner-commercial/events'){
  if(!['GET','POST'].includes(request.method))return send({error:'Método não permitido'},405);
  if(trustedGuia)fail(400,'Conector restrito ao Guia.');
  const endpoint=MEDIA_ORIGIN+'/api/integrations/connect/events?institution='+COMMERCIAL_PILOT;
  if(request.method==='GET'){
   const d=await mediaRead(endpoint,request,env,fail);let items;try{items=normalizeMediaEvents(d)}catch{fail(503,'Eventos da origem incompatíveis.');}
   const known=(await E("SELECT event_key,event_type,reference,status FROM business.connect_events WHERE tenant_id=$1::uuid AND source='other' AND event_key=ANY($2::text[])",[tenant,items.map(e=>e.event_key)])).rows;
   return send({items:items.map(e=>{const k=known.find(r=>r.event_key===e.event_key);return {...e,queue_state:!k?'not_registered':k.event_type===e.event_type&&k.reference===e.reference?k.status:'conflict'}}),automatic_delivery:false,financial_posting:false,settlement_authorized:false});
  }
  const b=await body(request),op=requestId(b);if(b.confirmed!==true||!uuid(b.event_id))fail(400,'Confirme o evento a registrar na fila local.');
  const d=await mediaRead(endpoint+'&event='+b.event_id.toLowerCase(),request,env,fail);let e;try{[e]=normalizeMediaEvents(d,b.event_id)}catch{fail(503,'Evento da origem incompatível.');}
  const r=await E('SELECT item,reused FROM business.run_media_connect_event($1::uuid,$2::jsonb)',[op,JSON.stringify(e)],true),x=r.rows[0];if(!x?.item?.id||typeof x.reused!=='boolean')fail(503,'Recibo da fila não confirmado.');
  return send({item:x.item,reused:x.reused,automatic_delivery:false,financial_posting:false,settlement_authorized:false},x.reused?200:201);
 }
 if(path==='/v1/partner-commercial'&&request.method==='GET'){
  const r=await E(`WITH records AS (SELECT e.id,e.source,e.external_key,e.snapshot,e.checked_at,
   (SELECT max(x.created_at) FROM business.partner_commercial_receipts x WHERE x.tenant_id=e.tenant_id AND x.operation='record' AND x.result->>'id'=e.id::text) AS last_check,
   b.net_cents::text AS verified_net_cents
   FROM business.partner_commercial_evidence e LEFT JOIN LATERAL business.media_partner_base(e.tenant_id,CASE WHEN e.source='media' THEN e.snapshot ELSE '{}'::jsonb END) b ON true WHERE e.tenant_id=$1::uuid ORDER BY e.created_at DESC LIMIT 200),
   previews AS (SELECT p.id,p.evidence_id,p.base_cents::text,p.rate_bps,p.commission_cents::text,p.assumptions,p.created_at FROM business.partner_commission_previews p WHERE p.tenant_id=$1::uuid ORDER BY p.created_at DESC LIMIT 200)
   SELECT jsonb_build_object('items',COALESCE((SELECT jsonb_agg(to_jsonb(r)) FROM records r),'[]'::jsonb),'previews',COALESCE((SELECT jsonb_agg(to_jsonb(p)) FROM previews p),'[]'::jsonb)) AS data`,[tenant]);return send({...r.rows[0].data,financial_posting:false,settlement_authorized:false,pilot_exclusive:true});
 }
 const b=await body(request),op=requestId(b);
 if(b.confirmed!==true)fail(400,'Confirme a operação consultiva.');
 let kind,payload;
 if(path==='/v1/partner-commercial'&&request.method==='POST'){
  const target=projectionTarget(b);if(!target)fail(400,'Informe pedido Guia ou campanha/parceiro Media.');
  // A previous receipt is historical evidence; do not repeat the source call on an uncertain response.
  const prior=await E('SELECT operation,result FROM business.partner_commercial_receipts WHERE tenant_id=$1::uuid AND actor_id=$2::uuid AND request_id=$3::uuid',[tenant,user,op]);
  if(prior.rows.length){const x=prior.rows[0];if(x.operation!=='record'||x.result?.source!==target.source||x.result?.external_key!==target.external_key)fail(409,'Operação vinculada a outra referência.');return send({item:x.result,reused:true,financial_posting:false,settlement_authorized:false},200);}
  if(target.source==='guia'){
   // Only the private RPC entrypoint supplies trustedGuia; public request JSON is never used as evidence.
   if(!trustedGuia)fail(409,'Consulte o pedido pelo conector seguro do Guia.');
   if(trustedGuia.lookupOnly===true)return send({found:false,financial_posting:false,settlement_authorized:false});
   try{payload=normalizePartnerProjection(target,trustedGuia.projection);}catch{fail(503,'Resposta de origem não confirmada.');}
  }else{
  if(trustedGuia)fail(400,'Conector restrito ao Guia.');
  payload=await freshProjection(target,request,env,fail);
  }
  kind='record';
 }else if(path==='/v1/partner-commercial/preview'&&request.method==='POST'){
  const assumptions=typeof b.assumptions==='string'?b.assumptions.trim():'';
  if(!uuid(b.evidence_id)||!num(b.base_cents,1,9007199254740991)||!num(b.rate_bps,0,10000)||!assumptions||assumptions.length>500)fail(400,'Informe referência, valor, percentual e premissas.');
  kind='preview';payload={evidence_id:b.evidence_id,base_cents:b.base_cents,rate_bps:b.rate_bps,assumptions};
  const prior=(await E(`SELECT r.operation,r.result,p.evidence_id,p.base_cents::text,p.rate_bps,p.assumptions FROM business.partner_commercial_receipts r LEFT JOIN business.partner_commission_previews p ON p.tenant_id=r.tenant_id AND p.id::text=r.result->>'id' WHERE r.tenant_id=$1::uuid AND r.actor_id=$2::uuid AND r.request_id=$3::uuid`,[tenant,user,op])).rows[0];
  if(prior){if(prior.operation!=='preview'||prior.evidence_id!==b.evidence_id||prior.base_cents!==String(b.base_cents)||prior.rate_bps!==b.rate_bps||prior.assumptions!==assumptions||!prior.result?.id)fail(409,'Operação vinculada a outra simulação.');return send({item:prior.result,reused:true,historical_receipt:true,financial_posting:false,settlement_authorized:false},200);}
  const evidence=(await E("SELECT source,external_key,snapshot FROM business.partner_commercial_evidence WHERE tenant_id=$1::uuid AND id=$2::uuid AND source='media'",[tenant,b.evidence_id])).rows[0];
  if(!evidence||evidence.snapshot?.schema!=='anna-media-business-v2')fail(409,'Atualize a evidência Media antes de simular.');
  const target=projectionTarget({source:'media',campaign_id:evidence.snapshot.campaign_id,partner_id:evidence.snapshot.partner_id});
  if(!target||target.external_key!==evidence.external_key)fail(409,'Referência comercial inválida.');
  const check=await freshProjection(target,request,env,fail);
  if(!same(check.snapshot,evidence.snapshot))fail(409,'Origem alterada. Consulte e registre a evidência atual antes de simular.');
  if(check.snapshot.campaign_current!==true||check.snapshot.partner_active!==true||check.snapshot.pilot_screens<1||check.snapshot.proof_audited!==true||check.snapshot.verified_plays<1||check.snapshot.link_revision===null)fail(409,'Campanha, vínculo ou prova auditada não confirmados. Nenhuma simulação vinculada registrada.');
  payload.source_check=check;
 }else return send({error:'Método não permitido'},405);
 const r=await E('SELECT item,reused FROM business.run_partner_commercial($1,$2::uuid,$3::jsonb)',[kind,op,JSON.stringify(payload)],true),x=r.rows[0];
 if(!x?.item?.id||typeof x.reused!=='boolean')fail(503,'Recibo não confirmado.');
 return send({item:x.item,reused:x.reused,financial_posting:false,settlement_authorized:false},x.reused?200:201);
}
