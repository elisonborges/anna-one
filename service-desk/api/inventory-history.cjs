'use strict';
const {authorizePortal}=require('./portal-exchange.cjs');
const {withRole}=require('./portal-organizations.cjs');
const {inventoryRead}=require('./evidence.cjs');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function createInventoryHistory(poolFactory,config=process.env,deps={}){
 return async(req,res,path)=>{
  const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
  if(req.method!=='GET')return send(405,{error:'method_not_allowed'});
  const asset=path.split('/').at(-2),org=req.headers['x-institution-id'];
  const offset=new URL(req.url,'http://localhost').searchParams.get('offset')??'0';
  if(!UUID.test(asset||'')||!UUID.test(org||'')||!/^\d{1,6}$/.test(offset)||Number(offset)>100000)return send(400,{error:'invalid_scope'});
  try{
   // The same current Portal token must authorize both modules independently.
   const p=await (deps.authorizePortal||authorizePortal)(poolFactory,req.headers.authorization,config);
   if(p.status!==200)return send(p.status,{error:p.status===401?'unauthorized':p.status===403?'service_desk_access_required':'service_unavailable'});
   if(!p.master&&!p.scopes?.some(s=>s.id===org))return send(403,{error:'service_desk_access_required'});
   await (deps.inventoryRead||inventoryRead)({org,assetId:asset,authorization:req.headers.authorization},config);
   const d=await (deps.withRole||withRole)(poolFactory,'api',false,async c=>{
    await c.query("SELECT set_config('anna_sd.actor_id',$1,true)",[p.localId]);
    return (await c.query('SELECT anna_sd.inventory_history_v17($1,$2,$3) data',[org,asset,Number(offset)])).rows[0].data;
   });
   return send(200,d);
  }catch(e){const status=e.status|| (e.code==='42501'?403:503);return send(status,{error:e.status?e.code:status===403?'service_desk_access_required':'service_unavailable'});}
 };
}
module.exports={createInventoryHistory};
