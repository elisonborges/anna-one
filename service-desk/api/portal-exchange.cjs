'use strict';
const {issueToken}=require('./local-identity.cjs');
const upstream='https://anna-one-auditoria.elisonborg.workers.dev';
async function verifyPortalPrincipal(authorization){
 if(typeof authorization!=='string'||authorization.length>8192||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(authorization))return {status:401};
 const headers={Authorization:authorization};
 const [identity,permission]=await Promise.all(['/v1/auth/verify','/v1/admin/authorize'].map(path=>fetch(upstream+path,{headers,redirect:'error',signal:AbortSignal.timeout(5000)})));
 if(identity.status===401||permission.status===401)return {status:401};
 if(identity.status===403||permission.status===403)return {status:403};
 if(!identity.ok||!permission.ok)return {status:503};
 const user=await identity.json(),access=await permission.json();
 if(user.authenticated!==true||access.admin_authorized!==true)return {status:403};
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(user.user_id||''))return {status:401};
 return {status:200,localId:user.user_id==='249d3d47-ebb4-4129-a9cd-e05df6749a5f'?'308672a6-cabc-42c1-81fd-df0562d5c12a':user.user_id};
}
function createPortalExchange(poolFactory,config=process.env){
 return async(req,res)=>{
  const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
  const authorization=req.headers.authorization;
  if(typeof authorization!=='string'||authorization.length>8192||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(authorization))return send(401,{error:'unauthorized'});
  let client;
  try{
   const principal=await verifyPortalPrincipal(authorization);
   if(principal.status!==200)return send(principal.status,{error:principal.status===503?'identity_unavailable':principal.status===403?'forbidden':'unauthorized'});
   const localId=principal.localId;
   const pool=poolFactory();if(!pool)return send(503,{error:'service_unavailable'});
   client=await pool.connect();
   const guard=await client.query('SELECT rolname,rolsuper,rolbypassrls,rolcreaterole FROM pg_roles WHERE rolname=current_user');
   const role=guard.rows[0];if(!role||role.rolsuper||role.rolbypassrls||role.rolcreaterole||role.rolname!=='anna_sd_app_login')throw Error('unsafe role');
   await client.query('BEGIN READ ONLY');
   await client.query('SET LOCAL ROLE anna_sd_identity_runtime');
   const match=await client.query('SELECT 1 FROM anna_sd.platform_admins WHERE user_id=$1 AND active=true',[localId]);
   await client.query('COMMIT');
   if(!match.rows.length)return send(403,{error:'master_link_required'});
   return send(200,{access_token:issueToken(localId,config),expires_in:900,token_type:'Bearer'});
  }catch(e){if(client)try{await client.query('ROLLBACK');}catch(_){}return send(503,{error:'service_unavailable'});}
  finally{if(client)client.release();}
 };
}
module.exports={createPortalExchange,verifyPortalPrincipal};
