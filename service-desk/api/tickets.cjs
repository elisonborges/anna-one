'use strict';
const {verifyToken} = require('./auth.cjs');
function send(res,status,payload) {
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});
 res.end(JSON.stringify(payload));
}
function createTicketReader(poolFactory, config=process.env) {
 return async function readTickets(req,res) {
   const identity = verifyToken(req.headers.authorization,config);
   if (!identity) return send(res,401,{error:'unauthorized'});
   const pool=poolFactory();
   if (!pool) return send(res,503,{error:'service_unavailable'});
   let client;
   try {
     client=await pool.connect();
     // Reject owner/admin connections even when they can SET ROLE: fail closed.
     const guard=await client.query("SELECT rolname, rolsuper, rolbypassrls, rolcreaterole FROM pg_roles WHERE rolname = current_user");
     const role=guard.rows[0];
     if (!role || role.rolsuper || role.rolbypassrls || role.rolcreaterole || role.rolname === 'anna_sd_api_runtime') throw Error('unsafe database role');
     await client.query('BEGIN READ ONLY');
     await client.query('SET LOCAL ROLE anna_sd_api_runtime');
     await client.query("SELECT set_config('anna_sd.actor_id', $1, true)",[identity.id]);
     const result=await client.query('SELECT * FROM anna_sd.scoped_tickets_v4($1,false)',[req.headers['x-unit-id']||'']);
     await client.query('COMMIT');
     return send(res,200,{tickets:result.rows});
   } catch (error) {
     if(client) { try { await client.query('ROLLBACK'); } catch (error) {} }
     return send(res,error.code==='42501'?403:503,{error:error.code==='42501'?'scope_forbidden':'service_unavailable'});
   } finally { if(client) client.release(); }
 };
}
module.exports={createTicketReader};
