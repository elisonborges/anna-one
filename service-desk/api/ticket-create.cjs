'use strict';
const {verifyToken}=require('./auth.cjs');
const {routeNewTicket}=require('./routing.cjs');
const {verifyCoverage}=require('./coverage.cjs');
const {sendTicketConfirmation}=require('./ticket-email.cjs');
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
   const result=data.request_key?await client.query('SELECT * FROM anna_sd.scoped_create_ticket_v9($1,$2,$3,$4,$5,$6,$7)',[...params,data.request_key]):await client.query('SELECT * FROM anna_sd.scoped_create_ticket_v5($1,$2,$3,$4,$5,$6)',params);
   if(result.rows[0]?.replayed){await client.query('COMMIT');return send(res,200,{ticket:result.rows[0],replayed:true,email_status:'not_repeated',routing_status:'not_repeated',coverage_status:'not_repeated'});}
   let routingStatus='manual';
   // Distribution is optional and cannot prevent ticket registration if the central roster is temporarily unavailable.
   await client.query('SAVEPOINT sd_route');
   try{routingStatus=await routeNewTicket(client,req.headers['x-unit-id']||'',result.rows[0].id,config);await client.query('RELEASE SAVEPOINT sd_route');}catch(_){await client.query('ROLLBACK TO SAVEPOINT sd_route');await client.query('RELEASE SAVEPOINT sd_route');}
   let coverageStatus='none';
   await client.query('SAVEPOINT sd_coverage');
   try{coverageStatus=await verifyCoverage(client,req.headers['x-unit-id']||'',result.rows[0].id,principal,false,false,config);await client.query('RELEASE SAVEPOINT sd_coverage');}catch(_){coverageStatus='unavailable';await client.query('ROLLBACK TO SAVEPOINT sd_coverage');await client.query('RELEASE SAVEPOINT sd_coverage');}
   await client.query('COMMIT');
   // A confirmed ticket must never be rolled back because of an email delivery failure.
   // Resolve recipient in a separate restricted transaction after committing the ticket.
   let emailStatus='not_configured';
   if(config.RESEND_API_KEY){
    try{
     await client.query('BEGIN READ ONLY');
     await client.query('SET LOCAL ROLE anna_sd_api_runtime');
     await client.query("SELECT set_config('anna_sd.actor_id',$1,true)",[identity.id]);
     const emailResult=await client.query('SELECT anna_sd.ticket_recipient_email_v1() AS email');
     await client.query('COMMIT');
     emailStatus=(await sendTicketConfirmation({to:emailResult.rows[0]?.email,protocol:result.rows[0].public_protocol,title:data.title,category:result.rows[0].category_label,description:data.description,config})).status;
    }catch(_){try{await client.query('ROLLBACK');}catch(_){}emailStatus='failed';}
   }
   return send(res,201,{ticket:result.rows[0],email_status:emailStatus,routing_status:routingStatus,coverage_status:coverageStatus});
  }catch(e){
   if(client){try{await client.query('ROLLBACK');}catch(_){}}
   return send(res,e.code==='42501'?403:e.code==='22023'?400:e.code==='23505'?409:503,{error:e.code==='42501'?'forbidden':e.code==='22023'?'invalid_fields':e.code==='23505'?'request_key_conflict':'service_unavailable'});
  }finally{if(client)client.release();}
 };
}
module.exports={createTicketWriter};
