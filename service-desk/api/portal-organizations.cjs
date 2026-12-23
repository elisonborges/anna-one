'use strict';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
async function readCatalog(actor,config=process.env){
 const {neon}=require('@neondatabase/serverless');
 const sql=neon(config.SD_PORTAL_DATABASE_URL);
 const r=await sql`SELECT anna_sd_bridge.organizations_v2(${actor}::uuid) AS catalog`;
 return r[0]?.catalog??null;
}
async function withRole(poolFactory,role,write,fn){
 const pool=poolFactory();if(!pool)throw Error('database unavailable');
 let client,broken=false;
 try{
  client=await pool.connect();
  const r=(await client.query('SELECT rolname,rolsuper,rolbypassrls,rolcreaterole FROM pg_roles WHERE rolname=current_user')).rows[0];
  if(!r||r.rolname!=='anna_sd_app_login'||r.rolsuper||r.rolbypassrls||r.rolcreaterole)throw Error('unsafe role');
  await client.query(write?'BEGIN':'BEGIN READ ONLY');
  await client.query(role==='identity'?'SET LOCAL ROLE anna_sd_identity_runtime':'SET LOCAL ROLE anna_sd_api_runtime');
  const out=await fn(client);await client.query('COMMIT');return out;
 }catch(e){if(client)try{await client.query('ROLLBACK');}catch(_){broken=true;}throw e}
 finally{if(client)client.release(broken);}
}
async function accessProbe(poolFactory,principal){
 if(principal.status!==200)return false;if(principal.master)return true;
 return withRole(poolFactory,'identity',false,async c=>(await c.query('SELECT anna_sd.portal_access_probe_v2($1,$2::jsonb) AS allowed',[principal.centralId,JSON.stringify(principal.scopes)])).rows[0]?.allowed===true);
}
function createOrganizationHandler(poolFactory,deps={}){
 return async(req,res,principal)=>{
  const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
  if(!principal?.master||!UUID.test(principal.localId||''))return send(403,{error:'master_required'});
  try{
   const catalog=await (deps.catalog||readCatalog)(principal.centralId);
   if(!Array.isArray(catalog))return send(403,{error:'master_required'});
   const links=await withRole(poolFactory,'api',false,async c=>(await c.query('SELECT anna_sd.portal_org_links_v2($1) AS links',[principal.localId])).rows[0]?.links);
   if(!Array.isArray(links))return send(403,{error:'master_required'});
   if(req.method==='GET')return send(200,{organizations:catalog.map(o=>({...o,link:links.find(l=>l.id===o.id)||null})),orphaned:links.filter(l=>!catalog.some(o=>o.id===l.id))});
   if(req.method!=='POST')return send(405,{error:'method_not_allowed'});
   let raw='';for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>2048)return send(413,{error:'payload_too_large'});}
   let body;try{body=JSON.parse(raw)}catch(_){return send(400,{error:'invalid_json'})}
   if(!body||body.confirm!==true||!UUID.test(body.id||'')||!['link','disable'].includes(body.action))return send(400,{error:'invalid_fields'});
   const org=catalog.find(o=>o.id===body.id),old=links.find(l=>l.id===body.id);
   if(body.action==='link'&&!org||body.action==='disable'&&!old)return send(404,{error:'organization_not_found'});
   const out=await withRole(poolFactory,'api',true,async c=>(await c.query('SELECT anna_sd.portal_manage_org_v2($1,$2,$3,$4,$5,$6) AS result',[principal.localId,body.id,org?.parent_id||old?.parent_id||null,org?.name||'',body.action,true])).rows[0]?.result);
   return send(200,{link:out});
  }catch(e){return send(e?.code==='42501'?403:e?.code==='22023'?409:e?.code==='23505'?409:503,{error:e?.code==='22023'?'parent_or_hierarchy_required':e?.code==='42501'?'forbidden':e?.code==='23505'?'link_conflict':'service_unavailable'});}
 };
}
module.exports={createOrganizationHandler,accessProbe,withRole};
