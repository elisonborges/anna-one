import {authorize} from './auth.js';
const filters=new Set(['all','attention','complete','no_identifier','no_location','physical_missing','physical_stale','physical_discrepancy','physical_condition','technical_missing','technical_stale','low_ram','low_disk','pair_expired','pair_waiting','pair_stale','sync_suspended']);
const ranges={technical_days:[1,365],physical_days:[1,730],low_ram_gib:[1,128],low_disk_gib:[1,2048]};
export function validateQualitySettings(x){
 if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).sort().join(',')!=='low_disk_gib,low_ram_gib,physical_days,technical_categories,technical_days')return null;
 for(const [k,[min,max]] of Object.entries(ranges))if(!Number.isInteger(x[k])||x[k]<min||x[k]>max)return null;
 if(!Array.isArray(x.technical_categories)||x.technical_categories.length>30||x.technical_categories.some(v=>typeof v!=='string'||!v.trim()||v.trim().length>100||/[\x00-\x1f\x7f]/.test(v)))return null;
 return {...x,technical_categories:[...new Set(x.technical_categories.map(v=>v.trim().toLowerCase()))].sort()};
}
export function validateQualityQuery(url){
 const filter=url.searchParams.get('filter')??'all',q=(url.searchParams.get('q')??'').trim(),limit=Number(url.searchParams.get('limit')??30),offset=Number(url.searchParams.get('offset')??0);
 if(!filters.has(filter)||q.length>100||!Number.isInteger(limit)||limit<1||limit>100||!Number.isInteger(offset)||offset<0||offset>100000)return null;
 return {filter,q,limit,offset};
}
async function qualityStore(env,ctx,operation,args){
 if(!env.DATABASE_URL)return {status:503,data:{error:'database_not_configured'}};
 const {neon}=await import('@neondatabase/serverless'),sql=neon(env.DATABASE_URL),org=ctx.organizationId;
 const statement=operation==='dashboard'?sql`SELECT inventory.quality_dashboard_v1(${org}::uuid,${args.filter},${args.q},${args.limit}::integer,${args.offset}::integer) data`:
 sql`SELECT inventory.save_quality_settings_v1(${org}::uuid,${args.technical_days}::integer,${args.physical_days}::integer,${args.low_ram_gib}::integer,${args.low_disk_gib}::integer,ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(args.technical_categories)}::jsonb))) data`;
 try{const [,r]=await sql.transaction([sql`SELECT set_config('inventory.organization_id',${org},true),set_config('inventory.actor_id',${ctx.userId},true),set_config('inventory.actor_role',${ctx.role},true)`,statement]);return r[0]?.data?{status:200,data:r[0].data}:{status:503,data:{error:'database_unavailable'}};}
 catch(e){return {status:e?.code==='42501'?403:e?.code==='22023'?422:503,data:{error:e?.code==='42501'?'forbidden':e?.code==='22023'?'invalid_quality_settings':'database_unavailable'}};}
}
export async function quality(req,env,json,auth=authorize,store=qualityStore){
 const u=new URL(req.url),settings=u.pathname.endsWith('/settings'),method=req.method;if(!(settings?method==='PUT':method==='GET'))return json({error:'method_not_allowed'},405);
 const a=await auth(req,env,settings?'inventory.admin':'inventory.read');if(a.status!==200)return json({error:a.error},a.status);
 let args;if(settings){try{const raw=await req.text();if(raw.length>8000)return json({error:'payload_too_large'},413);args=validateQualitySettings(JSON.parse(raw));}catch{return json({error:'invalid_json'},400);}}else args=validateQualityQuery(u);
 if(!args)return json({error:settings?'invalid_quality_settings':'invalid_quality_filter'},422);
 const r=await store(env,a.context,settings?'configure':'dashboard',args);return json(r.data,r.status);
}
