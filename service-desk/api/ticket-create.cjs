'use strict';
const {verifyToken}=require('./auth.cjs');
const {routeNewTicket}=require('./routing.cjs');
const {verifyCoverage}=require('./coverage.cjs');
const {canManage}=require('./catalog.cjs');
const {deliverLifecycle}=require('./lifecycle-email.cjs');
function send(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));}
function createTicketWriter(poolFactory,config=process.env){
 return async function writeTicket(req,res,principal){
  const identity=verifyToken(req.headers.authorization,config);
  if(!identity)return send(res,401,{error:'unauthorized'});
  let raw='';
  try{
   for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>12000)return send(res,413,{error:'payload_too_large'});}
  }catch(_){return send(res,400,{error:'invalid_body'});}
  let data;try{data=JSON.parse(raw);}catch(_){return send(res,400,{error:'invalid_json'});}
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if(!data||!uuid.test(data.unit_id||'')||typeof data.title!=='string'||data.title.trim().length<3||data.title.trim().length>200||typeof data.description!=='string'||!data.description.trim()||data.description.length>5000||typeof data.category_code!=='string'||!(/^[A-Z0-9_-]{2,20}$/).test(data.category_code)||!['low','normal','high'].includes(data.priority||'normal'))return send(res,400,{error:'invalid_fields'});
  if((data.is_test!=null&&typeof data.is_test!=='boolean')||(data.allow_test_email!=null&&typeof data.allow_test_email!=='boolean')||data.allow_test_email&&!data.is_test)return send(res,400,{error:'invalid_fields'});
  if(data.request_key!=null&&!uuid.test(data.request_key))return send(res,400,{error:'invalid_request_key'});
  const pool=poolFactory();if(!pool)return send(res,503,{error:'service_unavailable'});
  let client;
  try{
   client=await pool.connect();
   const guard=await client.query("SELECT rolname,rolsuper,rolbypassrls,rolcreaterole FROM pg_roles WHERE rolname=current_user");
   const role=guard.rows[0];if(!role||role.rolsuper||role.rolbypassrls||role.rolcreaterole||role.rolname==='anna_sd_api_runtime')throw Error('unsafe role');
   await client.query('BEGIN');
   await client.query('SET LOCAL ROLE anna_sd_api_runtime');
   await client.query("SELECT set_config('anna_sd.actor_id',$1,true)",[identity.id]);
   const params=[req.headers['x-unit-id']||'',data.unit_id,data.category_code,data.title,data.description,data.priority||'normal'];
   let admin=false;if(data.is_test){const s=(await client.query('SELECT * FROM anna_sd.catalog_scope_v4($1)',[params[0]])).rows[0];admin=canManage(principal,s);if(!admin)throw Object.assign(Error('forbidden'),{code:'42501'});}
   const result=await client.query('SELECT * FROM anna_sd.scoped_create_ticket_v15($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[...params,data.request_key??null,admin,data.is_test===true,data.allow_test_email===true]);
   if(result.rows[0]?.replayed){await client.query('COMMIT');return send(res,200,{ticket:result.rows[0],replayed:true,email_status:'not_repeated',routing_status:'not_repeated',coverage_status:'not_repeated'});}
   let routingStatus='manual';
   // Distribution is optional and cannot prevent ticket registration if the central roster is temporarily unavailable.
   await client.query('SAVEPOINT sd_route');
   try{routingStatus=result.rows[0].is_test?'test_manual':await routeNewTicket(client,req.headers['x-unit-id']||'',result.rows[0].id,config);await client.query('RELEASE SAVEPOINT sd_route');}catch(_){await client.query('ROLLBACK TO SAVEPOINT sd_route');await client.query('RELEASE SAVEPOINT sd_route');}
   let coverageStatus='none';
   await client.query('SAVEPOINT sd_coverage');
   try{coverageStatus=result.rows[0].is_test?'test_excluded':await verifyCoverage(client,req.headers['x-unit-id']||'',result.rows[0].id,principal,false,false,config);await client.query('RELEASE SAVEPOINT sd_coverage');}catch(_){coverageStatus='unavailable';await client.query('ROLLBACK TO SAVEPOINT sd_coverage');await client.query('RELEASE SAVEPOINT sd_coverage');}
   const scope=req.headers['x-unit-id']||'';
   const event=(await client.query('SELECT anna_sd.lifecycle_opening_v11($1,$2) id',[scope,result.rows[0].id])).rows[0]?.id;
   await client.query('COMMIT');
   // Notification state is independent from the committed ticket.
   const emailStatus=await deliverLifecycle(client,identity.id,scope,event,config);
   return send(res,201,{ticket:result.rows[0],email_status:emailStatus,routing_status:routingStatus,coverage_status:coverageStatus});
  }catch(e){
   if(client){try{await client.query('ROLLBACK');}catch(_){}}
   return send(res,e.code==='42501'?403:e.code==='22023'?400:e.code==='23505'?409:503,{error:e.code==='42501'?'forbidden':e.code==='22023'?'invalid_fields':e.code==='23505'?'request_key_conflict':'service_unavailable'});
  }finally{if(client)client.release();}
 };
}
module.exports={createTicketWriter};
