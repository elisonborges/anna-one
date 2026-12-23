// The database owns all structured location changes and their immutable history.
import {authorize} from './auth.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const kinds=new Set(['campus','building','floor','room','storage','other']);
function clean(v,max,min=1){if(typeof v!=='string')return null;const s=v.trim();return s.length>=min&&s.length<=max?s:null;}
export function validateLocation(v){
 if(!v||typeof v!=='object'||Array.isArray(v))return null;
 const code=clean(v.code,40)?.toUpperCase(),name=clean(v.name,120);
 const parent=v.parent_id??null;
 return code&&/^[A-Z0-9][A-Z0-9._-]{0,39}$/.test(code)&&name&&kinds.has(v.kind)&&(parent===null||(typeof parent==='string'&&uuid.test(parent)))?{code,name,kind:v.kind,parent_id:parent}:null;
}
export function validateMovement(v){
 if(!v||typeof v!=='object'||Array.isArray(v))return null;
 const destination=v.destination_id,revision=Number(v.revision),reason=clean(v.reason,500,3);
 return typeof destination==='string'&&uuid.test(destination)&&typeof v.revision!=='boolean'&&Number.isSafeInteger(revision)&&revision>0&&reason?{destination_id:destination,revision,reason}:null;
}
function paging(url,max=100){
 const n=(key,def)=>Number.parseInt(url.searchParams.get(key)??'',10)||def;
 return {limit:Math.max(1,Math.min(max,n('limit',50))),offset:Math.max(0,Math.min(100000,n('offset',0)))};
}
async function body(req){try{const raw=await req.text();if(raw.length>16000)return null;return JSON.parse(raw);}catch{return null;}}
function error(e){
 const msg=String(e?.message||'');
 const allowed=['invalid_location','invalid_movement','invalid_parent','location_depth','location_not_found','location_in_use','invalid_destination','asset_not_found','retired_asset','stale_revision','same_destination'];
 const code=allowed.find(x=>msg.includes(x));
 if(e?.code==='23505')return {status:409,data:{error:'duplicate_location_code'}};
 if(e?.code==='42501')return {status:403,data:{error:'forbidden'}};
 if(code){const status=['location_in_use','retired_asset','stale_revision','same_destination'].includes(code)?409:['location_not_found','invalid_parent','invalid_destination','asset_not_found'].includes(code)?404:422;return {status,data:{error:code}};}
 return {status:503,data:{error:'database_unavailable'}};
}
export async function locationStore(env,scope,operation,args={}){
 if(!env.DATABASE_URL)return {status:503,data:{error:'database_not_configured'}};
 const {neon}=await import('@neondatabase/serverless'),sql=neon(env.DATABASE_URL);
 const org=scope.organizationId,actor=scope.userId,role=scope.role;
 const {limit=50,offset=0,id,asset,input,active,query=''}=args;
 let statement;
 if(operation==='locations')statement=sql`SELECT id,code,name,kind,parent_id,path,depth,active,updated_at FROM inventory.locations
 WHERE organization_id=${org}::uuid AND (${active?'true':'false'}::boolean=false OR active) AND (${query}='' OR strpos(lower(path),lower(${query}))>0 OR strpos(lower(code),lower(${query}))>0)
 ORDER BY path,code,id LIMIT ${limit} OFFSET ${offset}`;
 else if(operation==='create')statement=sql`SELECT id,code,name,kind,parent_id,path,depth,active,updated_at FROM inventory.create_location_v1(${org}::uuid,${input.code},${input.name},${input.kind},${input.parent_id}::uuid)`;
 else if(operation==='set_active')statement=sql`SELECT id,code,name,kind,parent_id,path,depth,active,updated_at FROM inventory.set_location_active_v1(${org}::uuid,${id}::uuid,${active}::boolean)`;
 else if(operation==='history')statement=sql`SELECT id,asset_id,from_location_id,to_location_id,from_label,to_label,reason,actor_id,actor_role,occurred_at,revision_before,revision_after FROM inventory.asset_movements WHERE organization_id=${org}::uuid AND asset_id=${asset}::uuid ORDER BY occurred_at DESC,id DESC LIMIT ${limit} OFFSET ${offset}`;
 else if(operation==='move')statement=sql`SELECT id,asset_id,from_location_id,to_location_id,from_label,to_label,reason,actor_id,actor_role,occurred_at,revision_before,revision_after FROM inventory.move_asset_v1(${org}::uuid,${asset}::uuid,${input.destination_id}::uuid,${input.revision}::bigint,${input.reason})`;
 else return {status:400,data:{error:'invalid_operation'}};
 try{
  const [,rows]=await sql.transaction([sql`SELECT set_config('inventory.organization_id',${org},true),set_config('inventory.actor_id',${actor},true),set_config('inventory.actor_role',${role},true)`,statement]);
  if(operation==='locations'||operation==='history')return {status:200,data:{items:rows,limit,offset}};
  return {status:operation==='create'||operation==='move'?201:200,data:rows[0]};
 }catch(e){return error(e);}
}
export async function locations(req,env,json,authorizeFn=authorize,store=locationStore){
 const url=new URL(req.url),id=url.pathname.split('/')[4],method=req.method;
 if(id&&!uuid.test(id))return json({error:'invalid_location'},400);
 const operation=!id&&method==='GET'?'locations':!id&&method==='POST'?'create':id&&method==='PUT'?'set_active':null;
 if(!operation)return json({error:'method_not_allowed'},405);
 const auth=await authorizeFn(req,env,operation==='locations'?'inventory.read':'inventory.admin');
 if(auth.status!==200)return json({error:auth.error},auth.status);
 let input,active=url.searchParams.get('active')==='1';
 if(operation==='create'){input=validateLocation(await body(req));if(!input)return json({error:'invalid_location'},422);}
 if(operation==='set_active'){const d=await body(req);if(typeof d?.active!=='boolean')return json({error:'invalid_location'},422);active=d.active;}
 const result=await store(env,auth.context,operation,{id,input,active,query:(url.searchParams.get('q')??'').trim().slice(0,200),...paging(url,100)});
 return json(result.data,result.status);
}
export async function movements(req,env,json,authorizeFn=authorize,store=locationStore){
 const url=new URL(req.url),asset=url.pathname.split('/')[4],method=req.method;
 if(!uuid.test(asset??''))return json({error:'invalid_asset_id'},400);
 const operation=method==='GET'?'history':method==='POST'?'move':null;
 if(!operation)return json({error:'method_not_allowed'},405);
 const auth=await authorizeFn(req,env,operation==='history'?'inventory.read':'inventory.write');
 if(auth.status!==200)return json({error:auth.error},auth.status);
 const input=operation==='move'?validateMovement(await body(req)):null;
 if(operation==='move'&&!input)return json({error:'invalid_movement'},422);
 const result=await store(env,auth.context,operation,{asset,input,...paging(url,100)});
 return json(result.data,result.status);
}
