'use strict';
const {issueToken}=require('./local-identity.cjs');
const {verifyCentralJwt}=require('./portal-jwt.cjs');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const bearer=/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
function isBearer(value){return typeof value==='string'&&value.length<=8192&&bearer.test(value)}
async function centralContext(userId,config){
 if(!config.SD_PORTAL_DATABASE_URL)throw Error('context unavailable');
 const {neon}=require('@neondatabase/serverless');
 const sql=neon(config.SD_PORTAL_DATABASE_URL);
 const result=await sql`SELECT anna_sd_bridge.context_v2(${userId}::uuid) AS context`;
 return result[0]?.context??null;
}
async function centralPublicKeys(config){
 if(!config.SD_PORTAL_DATABASE_URL)throw Error('context unavailable');
 const {neon}=require('@neondatabase/serverless');
 const sql=neon(config.SD_PORTAL_DATABASE_URL);
 const result=await sql`SELECT anna_sd_bridge.public_jwks_v1() AS jwks`;
 return result[0]?.jwks??null;
}
async function verifyPortalPrincipal(authorization,config=process.env,deps={}){
 if(!isBearer(authorization))return {status:401};
 try{
  const identity=await verifyCentralJwt(authorization,deps.fetch||fetch,deps.keys||(!deps.fetch?()=>centralPublicKeys(config):undefined));
  if(identity.status!==200)return identity;
  let context;try{context=await (deps.context||centralContext)(identity.userId,config);}catch(e){console.warn('[service-desk/portal-context]',{code:e?.code||'internal',name:e?.name||'Error'});return {status:503,stage:'portal_context'};}
  if(!context||typeof context.master!=='boolean'||!Array.isArray(context.institutions)||context.institutions.some(id=>!UUID.test(id)))return {status:403};
  if(!Array.isArray(context.scopes)||context.scopes.some(s=>!UUID.test(s.id||'')||!['institution_admin','manager','teacher','technician'].includes(s.role))||typeof context.email!=='string'||context.email.length>254)return {status:403};
  if(!context.master&&!context.scopes.length)return {status:403};
  return {status:200,centralId:identity.userId,master:context.master,institutions:context.institutions,scopes:context.scopes,email:context.email};
 }catch(e){console.warn('[service-desk/portal-verify]',{code:e?.code||'internal',name:e?.name||'Error'});return {status:503,stage:'portal_verify'};}
}
async function resolveLocal(poolFactory,principal){
 if(principal.status!==200)return principal;
 const pool=poolFactory();if(!pool)return {status:503,stage:'local_pool'};
 let client,broken=false;
 try{
  client=await pool.connect();
  const role=(await client.query('SELECT rolname,rolsuper,rolbypassrls,rolcreaterole FROM pg_roles WHERE rolname=current_user')).rows[0];
  if(!role||role.rolname!=='anna_sd_app_login'||role.rolsuper||role.rolbypassrls||role.rolcreaterole)throw Error('unsafe role');
  await client.query('BEGIN');
  await client.query('SET LOCAL ROLE anna_sd_identity_runtime');
  const result=await client.query('SELECT anna_sd.portal_sync_v2($1::uuid,$2::boolean,$3::text,$4::jsonb) AS local_id',[principal.centralId,principal.master,principal.email,JSON.stringify(principal.scopes)]);
  await client.query('COMMIT');
  const localId=result.rows[0]?.local_id;
  return UUID.test(localId||'')?{...principal,localId}:{status:403};
 }catch(e){console.warn('[service-desk/portal-link]',{code:e?.code||'internal',name:e?.name||'Error'});if(client)try{await client.query('ROLLBACK');}catch(_){broken=true;}return {status:503,stage:'local_link'};}
 finally{if(client)client.release(broken);}
}
async function authorizePortal(poolFactory,authorization,config=process.env,deps={}){
 return resolveLocal(poolFactory,await verifyPortalPrincipal(authorization,config,deps));
}
function createPortalExchange(poolFactory,config,deps={}){
 return async(req,res)=>{
  const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
  const runtimeConfig=config||process.env;
  const principal=await authorizePortal(poolFactory,req.headers.authorization,runtimeConfig,deps);
  if(principal.status!==200)return send(principal.status,{error:principal.status===503?'identity_unavailable':principal.status===403?'portal_access_required':'unauthorized',...(principal.status===503?{diagnostic_stage:principal.stage||'authorization'}:{})});
  try{return send(200,{access_token:issueToken(principal.localId,runtimeConfig),expires_in:900,token_type:'Bearer'});}catch(e){console.warn('[service-desk/token-issue]',{code:e?.code||'internal',name:e?.name||'Error'});return send(503,{error:'service_unavailable',diagnostic_stage:'token_issue'});}
 };
}
module.exports={createPortalExchange,verifyPortalPrincipal,resolveLocal,authorizePortal,centralContext,centralPublicKeys};
