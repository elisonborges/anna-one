'use strict';
const {createHmac,timingSafeEqual}=require('node:crypto');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const statuses=new Set(['sent','delivered','delivery_delayed','bounced','failed','complained','suppressed']);
function verifyWebhook(raw,headers,secret,now=Date.now()){
 if(typeof secret!=='string'||!/^whsec_[A-Za-z0-9+/=]+$/.test(secret))return false;
 const id=headers['svix-id'],stamp=headers['svix-timestamp'],sig=headers['svix-signature'];
 if(typeof id!=='string'||!id||id.length>200||typeof stamp!=='string'||!/^\d{1,12}$/.test(stamp)||typeof sig!=='string'||sig.length>2048||Math.abs(now/1000-Number(stamp))>300)return false;
 const key=Buffer.from(secret.slice(6),'base64');if(key.length<16)return false;
 const want=createHmac('sha256',key).update(id+'.'+stamp+'.').update(raw).digest();
 return sig.split(/\s+/).some(s=>{const [v,b]=s.split(',');if(v!=='v1'||!b)return false;const actual=Buffer.from(b,'base64');return actual.length===want.length&&timingSafeEqual(actual,want);});
}
function envelope(raw,from){
 let body;try{body=JSON.parse(raw.toString('utf8'));}catch(_){return null;}
 const d=body?.data,status=typeof body?.type==='string'&&body.type.startsWith('email.')?body.type.slice(6):'';
 const sender=(String(d?.from||'').match(/<([^<>]+)>$/)?.[1]||String(d?.from||'')).trim().toLowerCase();
 const expected=(String(from||'AnnA Service Desk <servicedesk@annaone.com.br>').match(/<([^<>]+)>$/)?.[1]||String(from)).trim().toLowerCase();
 if(sender!==expected||!statuses.has(status)||!uuid.test(d?.email_id||'')||typeof body.created_at!=='string'||!Number.isFinite(Date.parse(body.created_at)))return null;
 const tags=Array.isArray(d.tags)?Object.fromEntries(d.tags.filter(x=>typeof x?.name==='string').map(x=>[x.name,x.value])):d.tags||{};
 return {provider:d.email_id,status,at:new Date(body.created_at).toISOString(),event:uuid.test(tags.sd_event||'')?tags.sd_event:null,attempt:['1','2'].includes(String(tags.sd_attempt))?Number(tags.sd_attempt):null};
}
function createResendWebhook(poolFactory,config=process.env){return async(req,res)=>{
 const reply=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
 if(req.method!=='POST')return reply(405,{error:'method_not_allowed'});
 if(!config.SD_RESEND_WEBHOOK_SECRET)return reply(503,{error:'webhook_not_configured'});
 let raw;try{const chunks=[];let len=0;for await(const c of req){len+=Buffer.byteLength(c);if(len>65536)return reply(413,{error:'payload_too_large'});chunks.push(Buffer.from(c));}raw=Buffer.concat(chunks);}catch(_){return reply(400,{error:'invalid_payload'});}
 if(!verifyWebhook(raw,req.headers,config.SD_RESEND_WEBHOOK_SECRET))return reply(401,{error:'invalid_signature'});
 const data=envelope(raw,config.SD_EMAIL_FROM||'AnnA Service Desk <servicedesk@annaone.com.br>');
 if(!data)return reply(200,{ignored:true});
 const pool=poolFactory();if(!pool)return reply(503,{error:'service_unavailable'});let client;
 try{client=await pool.connect();const g=(await client.query('SELECT rolname,rolsuper,rolbypassrls,rolcreaterole FROM pg_roles WHERE rolname=current_user')).rows[0];if(!g||g.rolname!=='anna_sd_app_login'||g.rolsuper||g.rolbypassrls||g.rolcreaterole)throw Error('unsafe role');await client.query('BEGIN');await client.query('SET LOCAL ROLE anna_sd_api_runtime');
  const result=(await client.query('SELECT anna_sd.email_webhook_v16($1,$2,$3,$4,$5,$6) matched',[req.headers['svix-id'],data.provider,data.status,data.at,data.event,data.attempt])).rows[0]?.matched;
  await client.query('COMMIT');return reply(200,{received:true,matched:!!result});
 }catch(_){if(client)await client.query('ROLLBACK').catch(()=>{});return reply(503,{error:'service_unavailable'});}finally{if(client)client.release();}
};}
module.exports={createResendWebhook,verifyWebhook,envelope};
