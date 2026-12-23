// Stateless, first-party Resend multiplexer. No new recipient, logging, or database storage.
const sender='servicedesk@annaone.com.br';
const statusTypes=new Set(['email.sent','email.delivered','email.delivery_delayed','email.bounced','email.failed','email.complained','email.suppressed']);
const encoder=new TextEncoder();
const reply=(status,data)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
function bytes64(b64){try{return Uint8Array.from(atob(b64),c=>c.charCodeAt(0));}catch{return null;}}
async function verified(raw,headers,secret,now){
 if(typeof secret!=='string'||!/^whsec_[A-Za-z0-9+/=]+$/.test(secret))return false;
 const id=headers.get('svix-id'),ts=headers.get('svix-timestamp'),sigs=headers.get('svix-signature');
 if(!id||id.length>200||!ts||!/^\d{1,12}$/.test(ts)||!sigs||sigs.length>2048||Math.abs(now/1000-Number(ts))>300)return false;
 const keyBytes=bytes64(secret.slice(6));if(!keyBytes||keyBytes.length<16)return false;
 const key=await crypto.subtle.importKey('raw',keyBytes,{name:'HMAC',hash:'SHA-256'},false,['verify']);
 const prefix=encoder.encode(id+'.'+ts+'.'),message=new Uint8Array(prefix.length+raw.length);message.set(prefix);message.set(raw,prefix.length);
 for(const candidate of sigs.split(/\s+/)){const [v,b]=candidate.split(',');const signature=v==='v1'&&b?bytes64(b):null;if(signature?.length===32&&await crypto.subtle.verify('HMAC',key,signature,message))return true;}
 return false;
}
async function handle(req,env,now=Date.now()){
 const p=new URL(req.url).pathname;
 if(p==='/health'&&req.method==='GET')return reply(200,{service:'annaone-resend-router',version:'1.0.0',signature:env.SD_RESEND_WEBHOOK_SECRET?'configured':'not-configured',atendimento:env.ATENDIMENTO?'bound':'not-bound',service_desk:env.SERVICE_DESK?'bound':'not-bound'});
 if(p!=='/'||req.method!=='POST')return reply(404,{error:'not_found'});
 if(!env.SD_RESEND_WEBHOOK_SECRET)return reply(503,{error:'not_configured'});
 const len=Number(req.headers.get('content-length')||0);if(len>2*1024*1024)return reply(413,{error:'payload_too_large'});
 let raw;try{const reader=req.body?.getReader();if(!reader)return reply(400,{error:'invalid_body'});const chunks=[];let count=0;while(true){const {done,value}=await reader.read();if(done)break;count+=value.length;if(count>2*1024*1024){await reader.cancel();return reply(413,{error:'payload_too_large'});}chunks.push(value);}raw=new Uint8Array(count);let offset=0;for(const c of chunks){raw.set(c,offset);offset+=c.length;}}catch{return reply(400,{error:'invalid_body'});}
 if(!await verified(raw,req.headers,env.SD_RESEND_WEBHOOK_SECRET,now))return reply(401,{error:'invalid_signature'});
 let data;try{data=JSON.parse(new TextDecoder().decode(raw));}catch{return reply(400,{error:'invalid_json'});}
 let binding,destination;
 if(data?.type==='email.received'){binding=env.ATENDIMENTO;destination='https://annaone-atendimento.elisonborg.workers.dev/';}
 else if(statusTypes.has(data?.type)){
  const from=String(data?.data?.from||''),parsed=(from.match(/<([^<>]+)>$/)?.[1]||from).trim().toLowerCase();
  if(parsed!==sender)return reply(200,{ignored:true});
  binding=env.SERVICE_DESK;destination='https://anna-service-desk-api.elisonborg.workers.dev/webhooks/resend';
 }else return reply(200,{ignored:true});
 if(!binding)return reply(503,{error:'destination_unavailable'});
 const headers=new Headers();for(const k of ['content-type','svix-id','svix-timestamp','svix-signature','user-agent']){const v=req.headers.get(k);if(v)headers.set(k,v);}
 try{const r=await binding.fetch(new Request(destination,{method:'POST',headers,body:raw}));return new Response(null,{status:r.status,headers:{'Cache-Control':'no-store'}});}catch{return reply(502,{error:'destination_unavailable'});}
}
export {handle,verified};
export default {fetch(req,env){return handle(req,env,Date.now());}};
