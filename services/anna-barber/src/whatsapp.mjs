import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {CatalogError} from './catalog.mjs';
const fail=(status,message)=>{throw new CatalogError(status,message)};
const scope=(sql,org)=>sql`SELECT set_config('anna_barber.organization_id',${org},true)`;
function positive(v,max){return typeof v==='string'&&/^\d{1,4}$/.test(v)&&Number(v)>0&&Number(v)<=max?Number(v):0;}
// A single explicitly approved pilot establishment per sender. Secret values never leave the Worker.
export function whatsappConfig(env,{requireEnabled=true}={}){
 const org=env.PILOT_ORGANIZATION_ID,unit=env.WHATSAPP_PILOT_UNIT_ID,token=env.WHATSAPP_ACCESS_TOKEN,phoneId=env.WHATSAPP_PHONE_NUMBER_ID,template=env.WHATSAPP_TEMPLATE_NAME,version=env.WHATSAPP_GRAPH_VERSION,daily=positive(env.WHATSAPP_DAILY_LIMIT,100),monthly=positive(env.WHATSAPP_MONTHLY_LIMIT,3000);
 if((requireEnabled&&(env.WHATSAPP_AUTOMATION_ENABLED!=='true'||env.WHATSAPP_COST_APPROVED!=='true'))||!isUuid(org)||!isUuid(unit)||typeof token!=='string'||token.length<20||!/^\d{5,30}$/.test(phoneId||'')||!(/^[a-z0-9_]{1,100}$/.test(template||''))||!(/^v\d{1,2}\.0$/.test(version||''))||!daily||!monthly||daily>monthly||typeof env.WHATSAPP_APP_SECRET!=='string'||env.WHATSAPP_APP_SECRET.length<20||typeof env.WHATSAPP_VERIFY_TOKEN!=='string'||env.WHATSAPP_VERIFY_TOKEN.length<24)return null;
 return {org,unit,token,phoneId,template,version,daily,monthly};
}
export function whatsappStatus(env,unit){const c=whatsappConfig(env);return {available:!!c&&c.unit===unit,dailyLimit:c?.unit===unit?c.daily:0,monthlyLimit:c?.unit===unit?c.monthly:0};}
export async function saveAutomatic(sql,s,p,env){
 if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).some(k=>!['unitId','enabled','revision'].includes(k))||!isUuid(p.unitId)||typeof p.enabled!=='boolean'||!Number.isInteger(p.revision)||p.revision<1)fail(400,'Confira a configuração.');
 if(p.enabled&&!whatsappStatus(env,p.unitId).available)fail(409,'Envio automático aguarda liberação da integração pelo Master.');
 const [,r]=await sql.transaction([scope(sql,s.organizationId),sql`UPDATE anna_barber.units SET reminder_auto=${p.enabled},revision=revision+1 WHERE organization_id=${s.organizationId}::uuid AND id=${p.unitId}::uuid AND revision=${p.revision} AND (NOT ${p.enabled} OR (active AND public_enabled AND reminder_minutes>0)) RETURNING revision`]);
 if(r.length!==1)fail(409,'Atualize o estabelecimento e confira a antecedência e publicação.');return {saved:true,revision:r[0].revision};
}
function safeText(s){return String(s??'').replace(/\s+/g,' ').trim().slice(0,150)}
export function templatePayload(c,claim,d){
 if(!/^55[1-9]\d{9,10}$/.test(d.phone)||!isUuid(claim)||!/^\d{4}-\d{2}-\d{2}$/.test(d.day)||!Number.isInteger(d.start)||d.start<0||d.start>1439)throw Error('invalid payload');
 const date=d.day.split('-').reverse().join('/'),time=String(Math.floor(d.start/60)).padStart(2,'0')+':'+String(d.start%60).padStart(2,'0');
 const params=[safeText(d.unit),date,time,safeText(d.professional)];if(params.some(v=>!v))throw Error('invalid template parameter');
 return {messaging_product:'whatsapp',recipient_type:'individual',to:d.phone,type:'template',biz_opaque_callback_data:claim,template:{name:c.template,language:{code:'pt_BR'},components:[{type:'body',parameters:params.map(text=>({type:'text',text}))}]}};
}
async function record(sql,c,claim,state,id=null,reason=''){
 await sql.transaction([scope(sql,c.org),sql`UPDATE anna_barber.automatic_reminders SET state=CASE WHEN state IN ('sent','delivered','read','failed') THEN state ELSE ${state} END,provider_message_id=COALESCE(provider_message_id,${id}),reason=CASE WHEN state IN ('sent','delivered','read','failed') THEN reason ELSE ${reason} END,updated_at=clock_timestamp() WHERE organization_id=${c.org}::uuid AND unit_id=${c.unit}::uuid AND claim_id=${claim}::uuid AND channel='whatsapp' AND state IN ('sending','accepted','sent','delivered','read','failed','uncertain') AND (provider_message_id IS NULL OR ${id}::text IS NULL OR provider_message_id=${id}::text)`]);
}
export async function runWhatsApp(env,createSql,fetcher=fetch){
 const c=whatsappConfig(env);if(!c||!env.DATABASE_URL)return {enabled:false,attempts:0};const sql=createSql(env.DATABASE_URL);let attempts=0;
 // A small bounded batch avoids overloading the free Worker. Each attempt is reserved transactionally.
 for(let i=0;i<5;i++){
  const claim=crypto.randomUUID(),[,r]=await sql.transaction([scope(sql,c.org),sql`SELECT anna_barber.claim_auto_reminder(${c.org}::uuid,${c.unit}::uuid,${claim}::uuid,${c.daily},${c.monthly}) AS claim`]);if(r[0]?.claim!==claim)break;
  const [,ready]=await sql.transaction([scope(sql,c.org),sql`SELECT anna_barber.begin_auto_reminder(${c.org}::uuid,${c.unit}::uuid,${claim}::uuid) AS payload`]);const d=ready[0]?.payload;if(!d)continue;
  attempts++;
  let payload;try{payload=templatePayload(c,claim,d)}catch{await record(sql,c,claim,'failed',null,'invalid_payload');continue;}
  let state='uncertain',messageId=null,reason='transport_uncertain';
  try{const res=await fetcher('https://graph.facebook.com/'+c.version+'/'+c.phoneId+'/messages',{method:'POST',headers:{Authorization:'Bearer '+c.token,'Content-Type':'application/json'},body:JSON.stringify(payload),redirect:'error',signal:AbortSignal.timeout(8000)});if(res.ok){const json=await res.json(),id=json?.messages?.[0]?.id;if(typeof id==='string'&&id.startsWith('wamid.')&&id.length<=512){state='accepted';messageId=id;reason='';}}else if([400,401,403,404].includes(res.status)){state='failed';reason='provider_rejected_'+res.status;}else reason='provider_uncertain_'+res.status;}catch{}
  await record(sql,c,claim,state,messageId,reason);
  // Provider interruption or authentication failure: stop the current batch; never retry uncertain claims.
  if(state!=='accepted')break;
 }
 return {enabled:true,attempts};
}
const webhookHeaders={'Cache-Control':'no-store','Content-Type':'text/plain; charset=utf-8'};
const respond=(v,s=200)=>new Response(v,{status:s,headers:webhookHeaders});
async function verifySignature(secret,raw,signature){
 if(!/^sha256=[a-f0-9]{64}$/.test(signature||''))return false;
 const sig=Uint8Array.from(signature.slice(7).match(/../g),x=>parseInt(x,16));
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);return crypto.subtle.verify('HMAC',key,sig,raw);
}
export async function whatsappWebhook(req,env,createSql){
 const c=whatsappConfig(env,{requireEnabled:false});if(!c||!env.DATABASE_URL)return respond('Not configured',404);const u=new URL(req.url);
 if(req.method==='GET'){const mode=u.searchParams.get('hub.mode'),challenge=u.searchParams.get('hub.challenge');return mode==='subscribe'&&u.searchParams.get('hub.verify_token')===env.WHATSAPP_VERIFY_TOKEN&&/^\d{1,32}$/.test(challenge||'')?respond(challenge):respond('Forbidden',403);}
 if(req.method!=='POST')return respond('Method not allowed',405);
 if(Number(req.headers.get('Content-Length')||0)>131072)return respond('Too large',413);
 // Bound the raw request before signature verification.
 const reader=req.body?.getReader();if(!reader)return respond('Invalid body',400);let length=0,chunks=[];while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>131072){await reader.cancel();return respond('Too large',413);}chunks.push(value);}
 const raw=new Uint8Array(length);let off=0;for(const x of chunks){raw.set(x,off);off+=x.length;}
 if(!await verifySignature(env.WHATSAPP_APP_SECRET,raw,req.headers.get('X-Hub-Signature-256')))return respond('Forbidden',403);
 let body;try{body=JSON.parse(new TextDecoder().decode(raw));}catch{return respond('Invalid JSON',400);}
 if(body.object!=='whatsapp_business_account')return respond('OK');const sql=createSql(env.DATABASE_URL);const events=[];
 for(const e of Array.isArray(body.entry)?body.entry:[])for(const change of Array.isArray(e.changes)?e.changes:[]){const v=change.value;if(change.field!=='messages'||v?.metadata?.phone_number_id!==c.phoneId)continue;for(const x of Array.isArray(v.statuses)?v.statuses:[]){if(typeof x.id!=='string'||!x.id.startsWith('wamid.')||x.id.length>512||!['sent','delivered','read','failed'].includes(x.status))continue;events.push({id:x.id,state:x.status,claim:isUuid(x.biz_opaque_callback_data)?x.biz_opaque_callback_data:null});if(events.length>40)return respond('Too many statuses',413);}}
 if(events.length)await sql.transaction([scope(sql,c.org),...events.map(x=>sql`UPDATE anna_barber.automatic_reminders SET provider_message_id=COALESCE(provider_message_id,${x.id}),state=CASE WHEN state='read' THEN state WHEN state='delivered' AND ${x.state}<>'read' THEN state WHEN state='sent' AND ${x.state}='failed' THEN 'failed' WHEN state='failed' AND ${x.state} NOT IN ('delivered','read') THEN state ELSE ${x.state} END,reason=CASE WHEN ${x.state}='failed' AND state NOT IN ('delivered','read') THEN 'provider_failed' ELSE reason END,updated_at=clock_timestamp() WHERE organization_id=${c.org}::uuid AND unit_id=${c.unit}::uuid AND channel='whatsapp' AND state IN ('sending','accepted','sent','delivered','read','failed','uncertain') AND (provider_message_id=${x.id} OR (provider_message_id IS NULL AND claim_id=${x.claim}::uuid))`)]);
 return respond('OK');
}
