'use strict';
const {verifyToken}=require('./auth.cjs');const {centralContext}=require('./portal-exchange.cjs');const {canManage}=require('./catalog.cjs');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function validRule(b){return !!b&&typeof b.code==='string'&&/^[A-Z0-9_-]{2,20}$/.test(b.code)&&typeof b.enabled==='boolean'&&Array.isArray(b.technician_ids)&&b.technician_ids.length<=5&&b.technician_ids.every(x=>typeof x==='string'&&UUID.test(x))&&new Set(b.technician_ids).size===b.technician_ids.length&&(!b.enabled||b.technician_ids.length>0)&&Number.isInteger(b.max_open)&&b.max_open>=1&&b.max_open<=100;}
async function verifiedTechnicians(candidates,config,context=centralContext){const checks=await Promise.allSettled(candidates.slice(0,5).map(async c=>{const x=await context(c.central_id,config);return x?.scopes?.some(s=>s.id===c.central_institution_id&&s.role==='technician')?c.user_id:null;}));return checks.filter(x=>x.status==='fulfilled'&&x.value).map(x=>x.value);}
async function routeNewTicket(client,scope,ticketId,config,context=centralContext){
 const candidates=(await client.query('SELECT * FROM anna_sd.routing_candidates_v5($1,$2)',[scope,ticketId])).rows;
 if(!candidates.length)return 'manual';const verified=await verifiedTechnicians(candidates,config,context);if(!verified.length)return 'manual';
 const applied=(await client.query('SELECT anna_sd.routing_apply_v5($1,$2,$3::uuid[]) AS applied',[scope,ticketId,verified])).rows[0]?.applied;
 return applied?'assigned':'manual';
}
function createRoutingHandler(poolFactory,config=process.env){return async(req,res,principal,path)=>{
 const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));};const actor=verifyToken(req.headers.authorization,config);if(!actor||principal?.status!==200||actor.id!==principal.localId)return send(401,{error:'unauthorized'});
 const routing=path==='/api/v1/routing',write=req.method==='PUT';if(!['GET','PUT'].includes(req.method))return send(405,{error:'method_not_allowed'});let b;
 if(write){try{let raw='';for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>5000)return send(413,{error:'payload_too_large'});}b=JSON.parse(raw);}catch(_){return send(400,{error:'invalid_json'});}if(routing?!validRule(b):!b||!(b.id===null||typeof b.id==='string'&&UUID.test(b.id)))return send(400,{error:'invalid_fields'});}
 const pool=poolFactory();if(!pool)return send(503,{error:'service_unavailable'});let client;
 try{client=await pool.connect();const guard=(await client.query('SELECT rolname,rolsuper,rolbypassrls,rolcreaterole FROM pg_roles WHERE rolname=current_user')).rows[0];if(!guard||guard.rolname!=='anna_sd_app_login'||guard.rolsuper||guard.rolbypassrls||guard.rolcreaterole)throw Error('unsafe role');await client.query(write||!routing?'BEGIN':'BEGIN READ ONLY');await client.query('SET LOCAL ROLE anna_sd_api_runtime');await client.query("SELECT set_config('anna_sd.actor_id',$1,true)",[actor.id]);const scope=req.headers['x-unit-id']||'';
  let data;
  if(routing){const s=(await client.query('SELECT * FROM anna_sd.catalog_scope_v4($1)',[scope])).rows[0];if(!canManage(principal,s))throw Object.assign(Error('forbidden'),{code:'42501'});let configData=(await client.query('SELECT anna_sd.routing_admin_v5($1,true) AS data',[scope])).rows[0].data;
   if(write){if(b.enabled){const selected=configData.team.filter(t=>b.technician_ids.includes(t.user_id));const verified=await verifiedTechnicians(selected,config);if(verified.length!==b.technician_ids.length)throw Object.assign(Error('technician missing or revoked'),{code:'22023'});}await client.query('SELECT anna_sd.scoped_save_routing_v5($1,true,$2,$3,$4::uuid[],$5)',[scope,b.code,b.enabled,b.technician_ids,b.max_open]);configData=(await client.query('SELECT anna_sd.routing_admin_v5($1,true) AS data',[scope])).rows[0].data;}
   data={services:configData.services,team:configData.team.map(({user_id,email,open_count})=>({user_id,email,open_count}))};
  }else{if(!write){await client.query('SAVEPOINT sla_alerts');try{await client.query('SELECT anna_sd.scoped_generate_sla_alerts_v15($1)',[scope]);await client.query('RELEASE SAVEPOINT sla_alerts');}catch(_){await client.query('ROLLBACK TO SAVEPOINT sla_alerts');}}if(write)await client.query('SELECT anna_sd.scoped_read_notifications_v5($1,$2::uuid)',[scope,b.id]);data=(await client.query('SELECT anna_sd.scoped_notifications_v13($1) AS data',[scope])).rows[0].data;}
  await client.query('COMMIT');return send(200,data);
 }catch(e){if(client)try{await client.query('ROLLBACK')}catch(_){}return send(e.code==='42501'?403:e.code==='22023'?400:503,{error:e.code==='42501'?'scope_forbidden':e.code==='22023'?'invalid_fields':'service_unavailable'});}finally{if(client)client.release();}
};}
module.exports={createRoutingHandler,validRule,verifiedTechnicians,routeNewTicket};
