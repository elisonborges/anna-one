'use strict';
const {verifyToken}=require('./auth.cjs');
const {centralContext}=require('./portal-exchange.cjs');
const {canManage}=require('./catalog.cjs');
const {sendLifecycleEmail,buildLifecycleEmail,emailConfigured}=require('./ticket-email.cjs');
const {createHash}=require('node:crypto');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
async function deliverLifecycle(client,actor,scope,id,config,context=centralContext,send=sendLifecycleEmail,retry=false){
 if(!id)return 'not_repeated';
 const transaction=async(fn)=>{await client.query('BEGIN');try{await client.query('SET LOCAL ROLE anna_sd_api_runtime');await client.query("SELECT set_config('anna_sd.actor_id',$1,true)",[actor]);const value=await fn();await client.query('COMMIT');return value;}catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}};
 try{
  const event=await transaction(async()=>(await client.query(retry?'SELECT anna_sd.email_retry_claim_v16($1,$2,true) event':'SELECT anna_sd.lifecycle_delivery_v16($1,$2) event',[scope,id])).rows[0]?.event);
  if(!event)return retry?'retry_unavailable':'disabled_or_unavailable';
  let result={status:'failed'};
  try{
   const recipient=await context(event.central_id,config);
   if(!recipient||(!recipient.master&&!recipient.scopes?.some(s=>s.id===event.institution_id))||typeof recipient.email!=='string'||!/^\S+@\S+\.\S+$/.test(recipient.email))result={status:'recipient_unavailable'};
   else if(!emailConfigured(config))result={status:'not_configured'};
   else{
    const opts={to:recipient.email,protocol:event.protocol,kind:event.kind,title:event.title,category:event.category,publicMessage:event.message,eventId:event.id,attempt:event.attempt,brandingOverride:event.branding,isTest:event.is_test,config};
    const built=buildLifecycleEmail(opts),hash=v=>createHash('sha256').update(v).digest('hex');
    const ready=await transaction(async()=>(await client.query('SELECT anna_sd.email_attempt_prepare_v16($1,$2,$3,$4,$5) ok',[scope,id,event.attempt,hash(recipient.email.trim().toLowerCase()),hash(built.payload)])).rows[0]?.ok);
    if(!ready)return 'payload_changed';
    result=await send(opts);
   }
  }catch(_){}
  await transaction(()=>client.query('SELECT anna_sd.email_attempt_finish_v16($1,$2,$3,$4,$5)',[scope,id,event.attempt,result.status,result.message_id||null]));
  return result.status;
 }catch(_){return 'failed';}
}
async function retryDelivery(req,res,principal,poolFactory,config){
 const reply=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
 const a=verifyToken(req.headers.authorization,config);if(!a||principal?.status!==200||a.id!==principal.localId)return reply(401,{error:'unauthorized'});
 if(req.method!=='POST')return reply(405,{error:'method_not_allowed'});
 let body;try{let raw='';for await(const ch of req){raw+=ch;if(Buffer.byteLength(raw)>1000)return reply(413,{error:'payload_too_large'});}body=JSON.parse(raw);}catch(_){return reply(400,{error:'invalid_json'});}
 if(!UUID.test(body?.event_id||''))return reply(400,{error:'invalid_fields'});
 const pool=poolFactory();if(!pool)return reply(503,{error:'service_unavailable'});let client;
 try{
  client=await pool.connect();const g=(await client.query('SELECT rolname,rolsuper,rolbypassrls,rolcreaterole FROM pg_roles WHERE rolname=current_user')).rows[0];if(!g||g.rolname!=='anna_sd_app_login'||g.rolsuper||g.rolbypassrls||g.rolcreaterole)throw Error('unsafe role');
  const scope=req.headers['x-unit-id']||'';await client.query('BEGIN READ ONLY');await client.query('SET LOCAL ROLE anna_sd_api_runtime');await client.query("SELECT set_config('anna_sd.actor_id',$1,true)",[a.id]);const s=(await client.query('SELECT * FROM anna_sd.catalog_scope_v4($1)',[scope])).rows[0];await client.query('COMMIT');if(!canManage(principal,s))return reply(403,{error:'scope_forbidden'});
  const status=await deliverLifecycle(client,a.id,scope,body.event_id,config,centralContext,sendLifecycleEmail,true);return reply(status==='sent'?200:status==='retry_unavailable'||status==='payload_changed'?409:502,{status});
 }catch(_){if(client)await client.query('ROLLBACK').catch(()=>{});return reply(503,{error:'service_unavailable'});}finally{if(client)client.release();}
}
function createLifecycleHandler(poolFactory,config=process.env){return async(req,res,principal,path)=>{
 if(path==='/api/v1/email/retry')return retryDelivery(req,res,principal,poolFactory,config);
 const reply=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
 const actor=verifyToken(req.headers.authorization,config);
 if(!actor||principal?.status!==200||actor.id!==principal.localId)return reply(401,{error:'unauthorized'});
 const settings=path==='/api/v1/email/settings',match=/^\/api\/v1\/tickets\/([^/]+)\/lifecycle$/.exec(path),write=req.method==='PUT';
 if((!settings&&(!match||!UUID.test(match[1])))||!['GET','PUT'].includes(req.method))return reply(404,{error:'not_found'});
 let b={};if(write){try{let raw='';for await(const ch of req){raw+=ch;if(Buffer.byteLength(raw)>13000)return reply(413,{error:'payload_too_large'});}b=JSON.parse(raw);}catch(_){return reply(400,{error:'invalid_json'});}
 if(!b||typeof b!=='object'||Array.isArray(b))return reply(400,{error:'invalid_fields'});
 if(settings?!b||!['opening','progress','closing'].every(k=>typeof b[k]==='boolean'):!b||('reply' in b?typeof b.reply!=='string'||!b.reply.trim()||b.reply.trim().length>2000||!UUID.test(b.request_key||'')||'score' in b:!Number.isInteger(b.score)||b.score<1||b.score>5))return reply(400,{error:'invalid_fields'});}
 const pool=poolFactory();if(!pool)return reply(503,{error:'service_unavailable'});let client;
 try{
  client=await pool.connect();const guard=(await client.query('SELECT rolname,rolsuper,rolbypassrls,rolcreaterole FROM pg_roles WHERE rolname=current_user')).rows[0];if(!guard||guard.rolname!=='anna_sd_app_login'||guard.rolsuper||guard.rolbypassrls||guard.rolcreaterole)throw Error('unsafe role');
  await client.query('BEGIN');await client.query('SET LOCAL ROLE anna_sd_api_runtime');await client.query("SELECT set_config('anna_sd.actor_id',$1,true)",[actor.id]);const scope=req.headers['x-unit-id']||'';
  let data;
  if(settings){const s=(await client.query('SELECT * FROM anna_sd.catalog_scope_v4($1)',[scope])).rows[0];if(!canManage(principal,s))throw Object.assign(Error('forbidden'),{code:'42501'});data=(await client.query('SELECT anna_sd.email_manage_v16($1,true,$2,$3,$4) data',[scope,b.opening??null,b.progress??null,b.closing??null])).rows[0].data;}
  else if(write&&'reply' in b)data=(await client.query('SELECT anna_sd.requester_reply_v12($1,$2,$3,$4) data',[scope,match[1],b.request_key,b.reply])).rows[0].data;
  else data=(await client.query('SELECT anna_sd.lifecycle_view_v12($1,$2,$3) data',[scope,match[1],b.score??null])).rows[0].data;
  await client.query('COMMIT');return reply(200,settings?{...data,webhook_configured:!!config.SD_RESEND_WEBHOOK_SECRET}:data);
 }catch(e){if(client)await client.query('ROLLBACK').catch(()=>{});return reply(e.code==='42501'?403:e.code==='22023'?400:e.code==='23505'?409:503,{error:e.code==='42501'?'scope_forbidden':'service_unavailable'});}
 finally{if(client)client.release();}
};}
module.exports={deliverLifecycle,createLifecycleHandler};
