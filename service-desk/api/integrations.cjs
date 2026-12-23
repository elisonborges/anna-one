'use strict';
const {createHash,randomBytes}=require('node:crypto');
const {withRole}=require('./portal-organizations.cjs');
const {authorizePortal}=require('./portal-exchange.cjs');
const {canManage}=require('./catalog.cjs');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const sourceKinds={display:['offline','player_error'],infra:['offline','agent_error']};
const isUUID=s=>typeof s==='string'&&UUID.test(s);
const hash=token=>createHash('sha256').update(token).digest();
function credential(bearer){return typeof bearer==='string'&&/^Bearer sd_evt_[A-Za-z0-9_-]{43}$/.test(bearer)?hash(bearer.slice(7)):null;}
function validIncident(b){
 return !!b&&Object.getPrototypeOf(b)===Object.prototype&&Object.keys(b).sort().join(',')==='device_id,event_id,institution_id,kind,occurred_at,source'&&isUUID(b.device_id)&&isUUID(b.event_id)&&isUUID(b.institution_id)&&Object.hasOwn(sourceKinds,b.source)&&sourceKinds[b.source].includes(b.kind)&&typeof b.occurred_at==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(b.occurred_at)&&Number.isFinite(Date.parse(b.occurred_at))&&Date.parse(b.occurred_at)<=Date.now()+300000&&Date.parse(b.occurred_at)>=Date.now()-7*86400000;
}
function validRoute(b){return !!b&&Object.hasOwn(sourceKinds,b.source)&&typeof b.enabled==='boolean'&&typeof b.rotate==='boolean'&&typeof b.category_code==='string'&&/^[A-Z0-9_-]{2,20}$/.test(b.category_code)&&['low','normal','high'].includes(b.priority)&&(!b.rotate||b.enabled);}
async function sourceAllowed(org,source,config=process.env){const {neon}=require('@neondatabase/serverless');const sql=neon(config.SD_PORTAL_DATABASE_URL);const r=await sql`SELECT anna_sd_bridge.incident_source_allowed_v10(${org}::uuid,${source}) AS allowed`;return r[0]?.allowed===true;}
async function readBody(req){let raw='';for await(const c of req){raw+=c;if(Buffer.byteLength(raw)>2048)throw Object.assign(Error('too large'),{code:'LIMIT'});}return JSON.parse(raw);}
function send(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));}
function fail(res,e){return send(res,e?.code==='42501'?403:e?.code==='22023'?400:e?.code==='23505'?409:e?.code==='54000'?429:e?.code==='LIMIT'?413:503,{error:e?.code==='42501'?'forbidden':e?.code==='22023'?'invalid_fields':e?.code==='23505'?'event_conflict':e?.code==='54000'?'incident_quota':e?.code==='LIMIT'?'payload_too_large':'service_unavailable'});}
function createIntegrationHandlers(poolFactory,config=process.env,deps={}){
 const allowed=deps.sourceAllowed||sourceAllowed;
 const tx=deps.withRole||withRole;
 return {
  incidents:async(req,res)=>{
   if(req.method!=='POST')return send(res,405,{error:'method_not_allowed'});const digest=credential(req.headers.authorization);if(!digest)return send(res,401,{error:'unauthorized'});
   let b;try{b=await readBody(req);}catch(e){return send(res,e.code==='LIMIT'?413:400,{error:'invalid_body'});}if(!validIncident(b))return send(res,400,{error:'invalid_incident'});
   try{
    const unit=await tx(poolFactory,'api',false,async c=>(await c.query('SELECT anna_sd.incident_probe_v10($1,$2,$3) unit',[b.institution_id,b.source,digest])).rows[0]?.unit);
    if(!unit||!await allowed(b.institution_id,b.source,config))return send(res,403,{error:'forbidden'});
    const result=await tx(poolFactory,'api',true,async c=>(await c.query('SELECT anna_sd.incident_ingest_v10($1,$2,$3,$4,$5,$6,$7) data',[b.institution_id,b.source,digest,b.event_id,b.device_id,b.kind,b.occurred_at])).rows[0].data);
    return send(res,result.result==='created'?201:200,result);
   }catch(e){return fail(res,e);}
  },
  configure:async(req,res,principal)=>{
   if(!['GET','PUT'].includes(req.method))return send(res,405,{error:'method_not_allowed'});let b;
   if(req.method==='PUT'){try{b=await readBody(req);}catch(e){return send(res,e.code==='LIMIT'?413:400,{error:'invalid_body'});}if(!validRoute(b))return send(res,400,{error:'invalid_route'});}
   const scope=req.headers['x-unit-id']||'';let generated=null;
   try{
    const data=await tx(poolFactory,'api',req.method==='PUT',async c=>{
     await c.query("SELECT set_config('anna_sd.actor_id',$1,true)",[principal.localId]);
     const s=(await c.query('SELECT * FROM anna_sd.catalog_scope_v4($1)',[scope])).rows[0];if(!canManage(principal,s))throw Object.assign(Error('forbidden'),{code:'42501'});
     if(b){if(b.enabled&&!await allowed(s.central_id,b.source,config))throw Object.assign(Error('source not granted'),{code:'42501'});
      if(b.enabled&&b.rotate)generated='sd_evt_'+randomBytes(32).toString('base64url');
      await c.query('SELECT anna_sd.incident_save_v10($1,$2,$3,$4,$5,$6,$7)',[scope,true,b.source,b.enabled,b.category_code,b.priority,generated?hash(generated):null]);
     }
     return (await c.query('SELECT anna_sd.incident_config_v10($1,true) data',[scope])).rows[0].data;
    });
    return send(res,200,{...data, ...(generated?{credential:generated}:{})});
   }catch(e){return fail(res,e);}
  },
  business:async(req,res,path)=>{
   if(req.method!=='GET')return send(res,405,{error:'method_not_allowed'});
   const org=req.headers['x-institution-id'];if(!isUUID(org))return send(res,400,{error:'invalid_institution'});
   const p=await (deps.authorizePortal||authorizePortal)(poolFactory,req.headers.authorization,config);
   if(p.status!==200)return send(res,p.status,{error:p.status===401?'unauthorized':'portal_access_required'});
   if(!p.master&&!p.scopes?.some(s=>s.id===org&&s.role==='institution_admin'))return send(res,403,{error:'forbidden'});
   const id=path==='/v1/session'||path==='/v1/tickets'?null:path.slice('/v1/tickets/'.length);if(id!==null&&!isUUID(id))return send(res,400,{error:'invalid_ticket'});
   try{
    const data=await tx(poolFactory,'api',false,async c=>{await c.query("SELECT set_config('anna_sd.actor_id',$1,true)",[p.localId]);return (await c.query('SELECT anna_sd.business_tickets_v15($1,$2) data',[org,id])).rows[0].data;});
    const slim=t=>({id:t.id,ticket_number:t.ticket_number,status:t.status,priority:t.priority});
    if(path==='/v1/session')return send(res,200,{membership:data.membership});if(id!==null)return data.tickets.length?send(res,200,{ticket:slim(data.tickets[0])}):send(res,404,{error:'not_found'});return send(res,200,{tickets:data.tickets.map(slim)});
   }catch(e){return fail(res,e);}
  }
 };
}
module.exports={createIntegrationHandlers,validIncident,validRoute,credential,sourceAllowed};
