'use strict';
const {issueToken}=require('./local-identity.cjs');
const upstream='https://anna-one-auditoria.elisonborg.workers.dev';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const bearer=/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
function isBearer(value){return typeof value==='string'&&value.length<=8192&&bearer.test(value)}
async function centralContext(userId,config){
 if(!config.SD_PORTAL_DATABASE_URL)throw Error('context unavailable');
 const {neon}=require('@neondatabase/serverless');
 const sql=neon(config.SD_PORTAL_DATABASE_URL);
 const result=await sql`SELECT anna_sd_bridge.context_v1(${userId}::uuid) AS context`;
 return result[0]?.context??null;
}
async function verifyPortalPrincipal(authorization,config=process.env,deps={}){
 if(!isBearer(authorization))return {status:401};
 try{
  const request=deps.fetch||fetch;
  const identity=await request(upstream+'/v1/auth/verify',{headers:{Authorization:authorization},redirect:'error',signal:AbortSignal.timeout(5000)});
  if(identity.status===401)return {status:401};
  if(identity.status===403)return {status:403};
  if(!identity.ok)return {status:503};
  const user=await identity.json();
  if(user.authenticated!==true||!UUID.test(user.user_id||''))return {status:401};
  const context=await (deps.context||centralContext)(user.user_id,config);
  if(!context||typeof context.master!=='boolean'||!Array.isArray(context.institutions)||context.institutions.some(id=>!UUID.test(id)))return {status:403};
  if(!context.master&&!context.institutions.length)return {status:403};
  return {status:200,centralId:user.user_id,master:context.master,institutions:context.institutions};
 }catch(_){return {status:503};}
}
async function resolveLocal(poolFactory,principal){
 if(principal.status!==200)return principal;
 const pool=poolFactory();if(!pool)return {status:503};
 let client,broken=false;
 try{
  client=await pool.connect();
  const role=(await client.query('SELECT rolname,rolsuper,rolbypassrls,rolcreaterole FROM pg_roles WHERE rolname=current_user')).rows[0];
  if(!role||role.rolname!=='anna_sd_app_login'||role.rolsuper||role.rolbypassrls||role.rolcreaterole)throw Error('unsafe role');
  await client.query('BEGIN READ ONLY');
  await client.query('SET LOCAL ROLE anna_sd_identity_runtime');
  const result=await client.query('SELECT anna_sd.portal_principal_v1($1::uuid,$2::boolean,$3::jsonb) AS local_id',[principal.centralId,principal.master,JSON.stringify(principal.institutions)]);
  await client.query('COMMIT');
  const localId=result.rows[0]?.local_id;
  return UUID.test(localId||'')?{...principal,localId}:{status:403};
 }catch(_){if(client)try{await client.query('ROLLBACK');}catch(_){broken=true;}return {status:503};}
 finally{if(client)client.release(broken);}
}
async function authorizePortal(poolFactory,authorization,config=process.env,deps={}){
 return resolveLocal(poolFactory,await verifyPortalPrincipal(authorization,config,deps));
}
function createPortalExchange(poolFactory,config=process.env,deps={}){
 return async(req,res)=>{
  const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
  const principal=await authorizePortal(poolFactory,req.headers.authorization,config,deps);
  if(principal.status!==200)return send(principal.status,{error:principal.status===503?'identity_unavailable':principal.status===403?'portal_access_required':'unauthorized'});
  try{return send(200,{access_token:issueToken(principal.localId,config),expires_in:900,token_type:'Bearer'});}catch(_){return send(503,{error:'service_unavailable'});}
 };
}
module.exports={createPortalExchange,verifyPortalPrincipal,resolveLocal,authorizePortal};
