'use strict';
const {verifyToken}=require('./auth.cjs');
const {canManage}=require('./catalog.cjs');
const {protocolFilter}=require('./queue.cjs');
function reportFilters(url){
 const p=new URL(url,'http://localhost').searchParams;
 const date=k=>{const v=p.get(k);if(!v)return null;if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||v<'1900-01-01'||v>'9998-12-31'||Number.isNaN(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)throw Error('invalid date');return v;};
 const f=(k,allowed)=>{const v=p.get(k)||'all';if(!allowed.includes(v))throw Error('invalid filter');return v;};
 const from=date('from'),to=date('to'),page=Number(p.get('page')||1),limit=p.get('export')==='1'?1000:50;
 if(from&&to&&from>to||!Number.isInteger(page)||page<1||page>1000000||limit===1000&&page!==1)throw Error('invalid page');
 const mode=p.get('mode')||'real';if(!['real','test','all'].includes(mode))throw Error('invalid mode');
 return [from,to,f('focus',['all','active','high']),f('status',['all','open','in_progress','pending','resolved','closed']),f('priority',['all','low','normal','high']),page,limit,protocolFilter(p),mode];
}
function validSettings(b){return !!b&&typeof b.enabled==='boolean'&&Number.isInteger(b.warning_minutes)&&b.warning_minutes>=1&&b.warning_minutes<=1440;}
function createReportsHandler(poolFactory,config=process.env){return async(req,res,principal,path)=>{
 const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
 const actor=verifyToken(req.headers.authorization,config);if(!actor||principal?.status!==200||actor.id!==principal.localId)return send(401,{error:'unauthorized'});
 const settings=path==='/api/v1/sla-alerts',write=req.method==='PUT';if(req.method!=='GET'&&!(settings&&write))return send(405,{error:'method_not_allowed'});
 let filters,body;try{if(!settings)filters=reportFilters(req.url);if(write){let raw='';for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>1000)return send(413,{error:'payload_too_large'});}body=JSON.parse(raw);if(!validSettings(body))throw Error('invalid settings');}}catch(_){return send(400,{error:'invalid_fields'});}
 const pool=poolFactory();if(!pool)return send(503,{error:'service_unavailable'});let client;
 try{client=await pool.connect();const guard=(await client.query('SELECT rolname,rolsuper,rolbypassrls,rolcreaterole FROM pg_roles WHERE rolname=current_user')).rows[0];if(!guard||guard.rolname!=='anna_sd_app_login'||guard.rolsuper||guard.rolbypassrls||guard.rolcreaterole)throw Error('unsafe role');await client.query(write?'BEGIN':'BEGIN READ ONLY');await client.query('SET LOCAL ROLE anna_sd_api_runtime');await client.query("SELECT set_config('anna_sd.actor_id',$1,true)",[actor.id]);const scope=req.headers['x-unit-id']||'';let data;
 if(settings){const selected=(await client.query('SELECT * FROM anna_sd.catalog_scope_v4($1)',[scope])).rows[0];if(!selected)throw Object.assign(Error('forbidden'),{code:'42501'});const can_manage=canManage(principal,selected);if(write&&!can_manage)throw Object.assign(Error('forbidden'),{code:'42501'});if(write)await client.query('SELECT anna_sd.scoped_save_alert_settings_v8($1,$2,$3,$4)',[scope,can_manage,body.enabled,body.warning_minutes]);data={...(await client.query('SELECT anna_sd.scoped_alert_settings_v8($1) data',[scope])).rows[0].data,can_manage};}
 else {data=(await client.query('SELECT anna_sd.scoped_report_v15($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) data',[scope,...filters])).rows[0].data;if(filters[6]===1000&&data.total>1000){await client.query('COMMIT');return send(422,{error:'export_limit',total:data.total});}}
 await client.query('COMMIT');return send(200,data);
 }catch(e){if(client)try{await client.query('ROLLBACK')}catch(_){}return send(e.code==='42501'?403:e.code==='22023'?400:503,{error:e.code==='42501'?'scope_forbidden':e.code==='22023'?'invalid_fields':'service_unavailable'});}finally{if(client)client.release();}
};}
module.exports={createReportsHandler,reportFilters,validSettings};
