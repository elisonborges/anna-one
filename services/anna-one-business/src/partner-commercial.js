import {COMMERCIAL_PILOT} from './commercial-entitlements.js';
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const num=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v));
const stamp=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const tuple=(v)=>v===null||uuid(v);
const failShape=()=>{throw Error('Resposta de origem incompatível');};
export function projectionTarget(b){
 if(b?.source==='guia'&&uuid(b.order_id))return {source:'guia',external_key:b.order_id.toLowerCase()};
 if(b?.source==='media'&&num(b.campaign_id,1,2147483647)&&num(b.partner_id,1,2147483647))return {source:'media',external_key:'campaign:'+b.campaign_id+':partner:'+b.partner_id,url:'https://anna-media-network.elisonborg.workers.dev/api/integrations/business?institution='+COMMERCIAL_PILOT+'&campaign='+b.campaign_id+'&partner='+b.partner_id};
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
  if(d.schema!=='anna-media-business-v1'||!num(d.campaign_id,1,2147483647)||!num(d.partner_id,1,2147483647)||'campaign:'+d.campaign_id+':partner:'+d.partner_id!==target.external_key||!date(d.start_date)||!date(d.end_date)||d.end_date<d.start_date
    ||!['draft','review','approved','paused'].includes(d.campaign_status)||typeof d.partner_active!=='boolean'||![d.business_order_id,d.business_contract_id,d.business_right_id].every(tuple)||!num(d.pilot_screens,0,2147483647)||!num(d.verified_plays,0,2147483647)||d.billable!==false||d.settlement_authorized!==false)failShape();
  snapshot={schema:d.schema,institution_id:d.institution_id,campaign_id:d.campaign_id,partner_id:d.partner_id,start_date:d.start_date,end_date:d.end_date,campaign_status:d.campaign_status,partner_active:d.partner_active,business_order_id:d.business_order_id,business_contract_id:d.business_contract_id,business_right_id:d.business_right_id,pilot_screens:d.pilot_screens,verified_plays:d.verified_plays,billable:false,settlement_authorized:false};
 }
 return {source:target.source,external_key:target.external_key,snapshot,checked_at};
}
export async function partnerRoute({request,path,env,sql,tenant,user,execute,body,fail,send,masterInstitutions,requestId,trustedGuia=null,fetcher=(input,init)=>fetch(input,init)}){
 const E=(q,p=[],serial=false)=>execute(sql,tenant,user,q,p,serial);
 if((await E('SELECT 1')).role!=='owner')fail(403,'Integração comercial restrita ao proprietário.');
 if(!(await masterInstitutions(request,env)).has(COMMERCIAL_PILOT))fail(403,'Piloto AnnA One fora do escopo Master.');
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
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25000);
  const options={headers:{Authorization:request.headers.get('Authorization'),Origin:'https://annaone.com.br',Accept:'application/json'},redirect:'error',signal:controller.signal};
  let res;try{res=target.source==='media'&&env.MEDIA_NETWORK?await env.MEDIA_NETWORK.fetch(new Request(target.url,{...options,redirect:'manual'})):await fetcher(target.url,options);}catch{fail(503,'Origem indisponível. Nenhuma referência registrada.');}finally{clearTimeout(timer);}
  if(!res.ok){
   if(res.status===404)fail(404,'Referência não encontrada na origem. Nenhum registro criado.');
   if(res.status===401||res.status===403)fail(res.status,'A origem não confirmou o acesso Master. Nenhum registro criado.');
   if(res.status===400||res.status===409)fail(res.status,'Referência não confirmada na origem. Nenhum registro criado.');
   fail(503,'Origem respondeu com indisponibilidade. Nenhum registro criado.');
  }
  try{const raw=await res.text();if(raw.length>8192)throw Error('Limite');payload=normalizePartnerProjection(target,JSON.parse(raw));}catch{fail(503,'Resposta de origem não confirmada.');}
  }
  kind='record';
 }else if(path==='/v1/partner-commercial/preview'&&request.method==='POST'){
  const assumptions=typeof b.assumptions==='string'?b.assumptions.trim():'';
  if(!uuid(b.evidence_id)||!num(b.base_cents,1,9007199254740991)||!num(b.rate_bps,0,10000)||!assumptions||assumptions.length>500)fail(400,'Informe referência, valor, percentual e premissas.');
  kind='preview';payload={evidence_id:b.evidence_id,base_cents:b.base_cents,rate_bps:b.rate_bps,assumptions};
 }else return send({error:'Método não permitido'},405);
 const r=await E('SELECT item,reused FROM business.run_partner_commercial($1,$2::uuid,$3::jsonb)',[kind,op,JSON.stringify(payload)],true),x=r.rows[0];
 if(!x?.item?.id||typeof x.reused!=='boolean')fail(503,'Recibo não confirmado.');
 return send({item:x.item,reused:x.reused,financial_posting:false,settlement_authorized:false},x.reused?200:201);
}
