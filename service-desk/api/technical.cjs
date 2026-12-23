'use strict';
const {queueFilters}=require('./queue.cjs');
const {verifyToken}=require('./auth.cjs');
const {centralContext}=require('./portal-exchange.cjs');
const {deliverLifecycle}=require('./lifecycle-email.cjs');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function createTechnicalHandler(poolFactory,config=process.env){
 return async function technical(req,res,path){
  const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
  const actor=verifyToken(req.headers.authorization,config);
  if(!actor)return send(401,{error:'unauthorized'});
  const members=path==='/api/v1/technical/members'&&['GET','POST'].includes(req.method);
  const queue=path==='/api/v1/technical/queue'&&req.method==='GET';
  const match=/^\/api\/v1\/technical\/tickets\/([^/]+)\/(history|update)$/.exec(path);
  if(!members&&!queue&&(!match||!UUID.test(match[1])||!((match[2]==='history'&&req.method==='GET')||(match[2]==='update'&&req.method==='POST'))))return send(404,{error:'not_found'});
  const write=members?req.method==='POST':!queue&&match[2]==='update';
  let body={};
  if(write){
   try{
    let size=0;const chunks=[];
    for await(const chunk of req){size+=chunk.length;if(size>24000)return send(413,{error:'payload_too_large'});chunks.push(chunk);}
    body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if(members){if(!body||!UUID.test(body.membership_id||'')||!['enable','revoke'].includes(body.action))return send(400,{error:'invalid_input'});}
    else if(!body||!['claim','status','priority','note','assign'].includes(body.action)|| (body.value!=null&&typeof body.value!=='string')||(body.note!=null&&typeof body.note!=='string')||(body.note||'').length>5000||(body.public_message!=null&&(typeof body.public_message!=='string'||body.public_message.length>1000))||(body.action==='assign'&&!UUID.test(body.value||''))||(body.value||'').length>80)return send(400,{error:'invalid_input'});
   }catch(_){return send(400,{error:'invalid_input'});}
  }
  let filters;try{filters=queue?queueFilters(req.url,true):null;}catch(_){return send(400,{error:'invalid_filters'});}
  const pool=poolFactory();if(!pool)return send(503,{error:'service_unavailable'});
  let client;let destroy=false;
  try{
   client=await pool.connect();
   const guard=await client.query("SELECT rolname,rolsuper,rolbypassrls,rolcreaterole FROM pg_roles WHERE rolname=current_user");
   const role=guard.rows[0];
   if(!role||role.rolsuper||role.rolbypassrls||role.rolcreaterole||role.rolname==='anna_sd_api_runtime')throw Error('unsafe role');
   await client.query(write?'BEGIN':'BEGIN READ ONLY');
   await client.query('SET LOCAL ROLE anna_sd_api_runtime');
   await client.query("SELECT set_config('anna_sd.actor_id',$1,true)",[actor.id]);
   const scope=req.headers['x-unit-id']||'';
   if(write&&!members&&body.action==='assign'){
    const candidates=(await client.query('SELECT * FROM anna_sd.scoped_assignee_v3($1,$2)',[scope,body.value])).rows;
    if(!candidates.length)throw Object.assign(Error('invalid assignee'),{code:'42501'});
    const context=await centralContext(candidates[0].central_id,config);
    const valid=candidates.some(c=>context?.scopes?.some(s=>s.id===c.central_institution_id&&(c.role==='technician'&&s.role==='technician'||c.role==='supervisor'&&(s.role==='manager'||s.role==='institution_admin'&&s.parent_id))));
    if(!valid)throw Object.assign(Error('central assignee revoked'),{code:'42501'});
   }
   const result=members?(write?await client.query('SELECT anna_sd.technical_member_update_v1($1::uuid,$2)',[body.membership_id,body.action]):await client.query('SELECT * FROM anna_sd.scoped_members_v3($1)',[scope])):queue?(filters?await client.query('SELECT anna_sd.scoped_queue_v15($1,true,$2,$3,$4,$5,$6,$7,$8) data',[scope,...filters]):await client.query('SELECT * FROM anna_sd.scoped_tickets_v4($1,true)',[scope])):write?await client.query('SELECT anna_sd.scoped_technical_update_v11($1,$2::uuid,$3,$4,$5,$6) AS event',[scope,match[1],body.action,body.value??null,body.note??null,body.public_message??null]):await client.query('SELECT * FROM anna_sd.scoped_history_v3($1,$2::uuid)',[scope,match[1]]);
   await client.query('COMMIT');
   const emailStatus=write&&!members?await deliverLifecycle(client,actor.id,scope,result.rows[0]?.event,config):null;
   return send(200,write?{ok:true,email_status:emailStatus}:members?{members:result.rows}:queue?(filters?result.rows[0].data:{tickets:result.rows}):{history:result.rows});
  }catch(error){
   if(client)try{await client.query('ROLLBACK');}catch(_){destroy=true;}
   return send(error.code==='42501'?403:error.code==='22023'?409:503,{error:error.code==='42501'?'forbidden':error.code==='22023'?'invalid_transition':'service_unavailable'});
  }finally{if(client)client.release(destroy);}
 };
}
module.exports={createTechnicalHandler};
