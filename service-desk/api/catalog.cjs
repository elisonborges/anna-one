'use strict';
const {verifyToken}=require('./auth.cjs');
const priorities=['low','normal','high'];
function validCatalog(data){
 if(!data||typeof data.code!=='string'||!(/^[A-Z0-9_-]{2,20}$/).test(data.code)||typeof data.label!=='string'||data.label.trim().length<2||data.label.trim().length>100||typeof data.active!=='boolean'||!data.rules||typeof data.rules!=='object'||Object.keys(data.rules).length!==3)return false;
 return priorities.every(p=>{const r=data.rules[p];if(!r||typeof r!=='object'||Object.keys(r).length!==2)return false;return ['response','resolution'].every(k=>r[k]===null||Number.isInteger(r[k])&&r[k]>=1&&r[k]<=525600)&&(r.response===null||r.resolution===null||r.resolution>=r.response);});
}
function canManage(principal,scope){return !!scope&&(principal.master&&scope.role==='master'||['manager','supervisor'].includes(scope.role)&&principal.scopes?.some(s=>s.id===scope.central_id&&s.role==='institution_admin'));}
function createCatalogHandler(poolFactory,config=process.env){return async function catalog(req,res,principal){
 const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
 const actor=verifyToken(req.headers.authorization,config);if(!actor||principal?.status!==200||actor.id!==principal.localId)return send(401,{error:'unauthorized'});
 if(!['GET','PUT'].includes(req.method))return send(405,{error:'method_not_allowed'});
 let data;const write=req.method==='PUT';if(write){try{let raw='';for await(const ch of req){raw+=ch;if(Buffer.byteLength(raw)>10000)return send(413,{error:'payload_too_large'});}data=JSON.parse(raw);}catch(_){return send(400,{error:'invalid_json'});}if(!validCatalog(data))return send(400,{error:'invalid_catalog'});}
 const pool=poolFactory();if(!pool)return send(503,{error:'service_unavailable'});let client;
 try{client=await pool.connect();const guard=(await client.query('SELECT rolname,rolsuper,rolbypassrls,rolcreaterole FROM pg_roles WHERE rolname=current_user')).rows[0];if(!guard||guard.rolname!=='anna_sd_app_login'||guard.rolsuper||guard.rolbypassrls||guard.rolcreaterole)throw Error('unsafe role');
  await client.query(write?'BEGIN':'BEGIN READ ONLY');await client.query('SET LOCAL ROLE anna_sd_api_runtime');await client.query("SELECT set_config('anna_sd.actor_id',$1,true)",[actor.id]);
  const scope=req.headers['x-unit-id']||'';const selected=(await client.query('SELECT * FROM anna_sd.catalog_scope_v4($1)',[scope])).rows[0];if(!selected)throw Object.assign(Error('scope forbidden'),{code:'42501'});
  const can_manage=canManage(principal,selected);if(write&&!can_manage)throw Object.assign(Error('forbidden'),{code:'42501'});
  if(write)await client.query('SELECT anna_sd.scoped_save_catalog_v4($1,$2,$3,$4,$5,$6::jsonb)',[scope,can_manage,data.code,data.label.trim(),data.active,JSON.stringify(data.rules)]);
  const items=(await client.query('SELECT * FROM anna_sd.scoped_catalog_v4($1,$2)',[scope,can_manage])).rows;await client.query('COMMIT');return send(200,{items,can_manage});
 }catch(e){if(client)try{await client.query('ROLLBACK')}catch(_){}return send(e.code==='42501'?403:e.code==='22023'?400:503,{error:e.code==='42501'?'scope_forbidden':e.code==='22023'?'invalid_catalog':'service_unavailable'});}finally{if(client)client.release();}
};}
module.exports={createCatalogHandler,validCatalog,canManage};
