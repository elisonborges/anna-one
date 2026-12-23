'use strict';
const {verifyToken}=require('./auth.cjs');
const {protocolFilter}=require('./queue.cjs');
function createTicketViewHandler(poolFactory,config=process.env){return async(req,res,principal)=>{
 const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));};
 const actor=verifyToken(req.headers.authorization,config);
 if(!actor||principal?.status!==200||principal.localId!==actor.id)return send(401,{error:'unauthorized'});
 if(req.method!=='GET')return send(405,{error:'method_not_allowed'});
 let protocol;try{protocol=protocolFilter(new URL(req.url,'http://localhost').searchParams);if(!protocol)return send(400,{error:'invalid_protocol'});}catch(_){return send(400,{error:'invalid_protocol'});}
 const pool=poolFactory();if(!pool)return send(503,{error:'service_unavailable'});
 let client;
 try{client=await pool.connect();const guard=(await client.query('SELECT rolname,rolsuper,rolbypassrls,rolcreaterole FROM pg_roles WHERE rolname=current_user')).rows[0];if(!guard||guard.rolname!=='anna_sd_app_login'||guard.rolsuper||guard.rolbypassrls||guard.rolcreaterole)throw Error('unsafe role');
  await client.query('BEGIN READ ONLY');await client.query('SET LOCAL ROLE anna_sd_api_runtime');await client.query("SELECT set_config('anna_sd.actor_id',$1,true)",[actor.id]);
  const result=(await client.query('SELECT anna_sd.scoped_ticket_view_v15($1) data',[protocol])).rows[0]?.data;await client.query('COMMIT');
  // Deliberately identical missing/inaccessible response; never exposes data from another institution.
  return result?send(200,result):send(404,{error:'ticket_unavailable'});
 }catch(e){if(client)await client.query('ROLLBACK').catch(()=>{});return send(e?.code==='42501'?404:503,{error:e?.code==='42501'?'ticket_unavailable':'service_unavailable'});}
 finally{if(client)client.release();}
};}
module.exports={createTicketViewHandler};
