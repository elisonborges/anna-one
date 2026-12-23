'use strict';
const {verifyToken}=require('./auth.cjs');
const {canManage}=require('./catalog.cjs');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function createTicketModeHandler(poolFactory,config=process.env){return async(req,res,principal,path)=>{
 const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
 const a=verifyToken(req.headers.authorization,config);if(!a||principal?.status!==200||a.id!==principal.localId)return send(401,{error:'unauthorized'});
 const match=/^\/api\/v1\/tickets\/([^/]+)\/mode$/.exec(path);if(!match||!UUID.test(match[1])||req.method!=='PUT')return send(405,{error:'method_not_allowed'});
 let b;try{let raw='';for await(const ch of req){raw+=ch;if(Buffer.byteLength(raw)>4000)return send(413,{error:'payload_too_large'});}b=JSON.parse(raw);}catch(_){return send(400,{error:'invalid_json'});}
 if(!b||typeof b.is_test!=='boolean'||typeof b.reason!=='string'||!b.reason.trim()||b.reason.length>500)return send(400,{error:'invalid_fields'});
 const pool=poolFactory();if(!pool)return send(503,{error:'service_unavailable'});let client;
 try{client=await pool.connect();const guard=(await client.query('SELECT rolname,rolsuper,rolbypassrls,rolcreaterole FROM pg_roles WHERE rolname=current_user')).rows[0];if(!guard||guard.rolname!=='anna_sd_app_login'||guard.rolsuper||guard.rolbypassrls||guard.rolcreaterole)throw Error('unsafe role');await client.query('BEGIN');await client.query('SET LOCAL ROLE anna_sd_api_runtime');await client.query("SELECT set_config('anna_sd.actor_id',$1,true)",[a.id]);const scope=req.headers['x-unit-id']||'';
  const s=(await client.query('SELECT * FROM anna_sd.catalog_scope_v4($1)',[scope])).rows[0];if(!canManage(principal,s))throw Object.assign(Error('forbidden'),{code:'42501'});
  await client.query('SELECT anna_sd.ticket_mode_set_v15($1,$2,true,$3,false,$4)',[scope,match[1],b.is_test,b.reason]);await client.query('COMMIT');return send(200,{saved:true});
 }catch(e){if(client)await client.query('ROLLBACK').catch(()=>{});return send(e.code==='42501'?403:e.code==='22023'?400:503,{error:e.code==='42501'?'scope_forbidden':'service_unavailable'});}finally{if(client)client.release();}
};}
module.exports={createTicketModeHandler};
