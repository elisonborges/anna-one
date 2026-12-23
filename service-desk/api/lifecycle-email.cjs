'use strict';
const {verifyToken}=require('./auth.cjs');
const {centralContext}=require('./portal-exchange.cjs');
const {canManage}=require('./catalog.cjs');
const {sendLifecycleEmail}=require('./ticket-email.cjs');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
async function deliverLifecycle(client,actor,scope,id,config,context=centralContext,send=sendLifecycleEmail){
 if(!id)return 'not_repeated';
 const transaction=async(fn)=>{await client.query('BEGIN');try{await client.query('SET LOCAL ROLE anna_sd_api_runtime');await client.query("SELECT set_config('anna_sd.actor_id',$1,true)",[actor]);const value=await fn();await client.query('COMMIT');return value;}catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}};
 try{
  const event=await transaction(async()=>(await client.query('SELECT anna_sd.lifecycle_delivery_v13($1,$2) event',[scope,id])).rows[0]?.event);
  if(!event)return 'disabled_or_unavailable';
  let result={status:'failed'};
  try{
   const recipient=await context(event.central_id,config);
   if(!recipient||(!recipient.master&&!recipient.scopes?.some(s=>s.id===event.institution_id)))result={status:'recipient_unavailable'};
   else result=await send({to:recipient.email,protocol:event.protocol,kind:event.kind,title:event.title,category:event.category,publicMessage:event.message,eventId:event.id,config});
  }catch(_){}
  await transaction(()=>client.query('SELECT anna_sd.lifecycle_delivery_result_v11($1,$2,$3,$4)',[scope,id,result.status,result.message_id||null]));
  return result.status;
 }catch(_){return 'failed';}
}
function createLifecycleHandler(poolFactory,config=process.env){return async(req,res,principal,path)=>{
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
  if(settings){const s=(await client.query('SELECT * FROM anna_sd.catalog_scope_v4($1)',[scope])).rows[0];if(!canManage(principal,s))throw Object.assign(Error('forbidden'),{code:'42501'});data=(await client.query('SELECT anna_sd.email_manage_v13($1,true,$2,$3,$4) data',[scope,b.opening??null,b.progress??null,b.closing??null])).rows[0].data;}
  else if(write&&'reply' in b)data=(await client.query('SELECT anna_sd.requester_reply_v12($1,$2,$3,$4) data',[scope,match[1],b.request_key,b.reply])).rows[0].data;
  else data=(await client.query('SELECT anna_sd.lifecycle_view_v12($1,$2,$3) data',[scope,match[1],b.score??null])).rows[0].data;
  await client.query('COMMIT');return reply(200,data);
 }catch(e){if(client)await client.query('ROLLBACK').catch(()=>{});return reply(e.code==='42501'?403:e.code==='22023'?400:e.code==='23505'?409:503,{error:e.code==='42501'?'scope_forbidden':'service_unavailable'});}
 finally{if(client)client.release();}
};}
module.exports={deliverLifecycle,createLifecycleHandler};
