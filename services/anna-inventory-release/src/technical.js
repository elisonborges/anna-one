import {authorize} from './auth.js';
import {validateTechnical} from '../public/technical-model.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const keys=['browser_enabled','portable_enabled','infra_enabled'];
const fail={collection_disabled:409,asset_not_found:404,retired_asset:409,serial_mismatch:409,technical_conflict:409,collection_quota:409,invalid_technical_report:422,invalid_settings:422};
export function validateSettings(x){return x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys.slice().sort().join(',')&&keys.every(k=>typeof x[k]==='boolean')?x:null;}
async function store(env,ctx,operation,{id,input,offset=0}){
 if(!env.DATABASE_URL)return {status:503,data:{error:'database_not_configured'}};
 const {neon}=await import('@neondatabase/serverless'),sql=neon(env.DATABASE_URL),org=ctx.organizationId;
 let statement;
 if(operation==='settings')statement=sql`SELECT coalesce((SELECT jsonb_build_object('browser_enabled',browser_enabled,'portable_enabled',portable_enabled,'infra_enabled',infra_enabled) FROM inventory.technical_settings WHERE organization_id=${org}::uuid),'{"browser_enabled":false,"portable_enabled":false,"infra_enabled":false}'::jsonb) data`;
 else if(operation==='configure')statement=sql`SELECT inventory.save_technical_settings_v1(${org}::uuid,${input.browser_enabled},${input.portable_enabled},${input.infra_enabled}) data`;
 else if(operation==='list')statement=sql`SELECT a.id,coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.observed_at DESC,r.id) FROM (SELECT id,source,observed_at,received_at,actor_id,actor_role,data,device_pair_id FROM inventory.technical_reports WHERE organization_id=${org}::uuid AND asset_id=${id}::uuid ORDER BY observed_at DESC,id LIMIT 21 OFFSET ${offset}) r),'[]'::jsonb) items FROM inventory.assets a WHERE a.organization_id=${org}::uuid AND a.id=${id}::uuid`;
 else statement=sql`SELECT id,source,observed_at,received_at,actor_role,data FROM inventory.record_technical_report_v1(${org}::uuid,${id}::uuid,${input.source},${input.observedAt}::timestamptz,${JSON.stringify(input.data)}::jsonb)`;
 try{const [,r]=await sql.transaction([sql`SELECT set_config('inventory.organization_id',${org},true),set_config('inventory.actor_id',${ctx.userId},true),set_config('inventory.actor_role',${ctx.role},true)`,statement]);
 if(!r[0])return {status:404,data:{error:'asset_not_found'}};
 if(operation==='list')return {status:200,data:{items:r[0].items.slice(0,20),has_more:r[0].items.length>20}};
 return {status:200,data:r[0].data&&['settings','configure'].includes(operation)?r[0].data:r[0]};
 }catch(e){if(e?.code==='42501')return {status:403,data:{error:'forbidden'}};const k=Object.keys(fail).find(k=>String(e?.message).includes(k));return {status:k?fail[k]:503,data:{error:k||'database_unavailable'}};}
}
export async function technical(request,env,json,authorizeFn=authorize,storeFn=store){
 const u=new URL(request.url),id=u.pathname.split('/')[4],settings=u.pathname==='/api/v1/technical/settings',method=request.method;
 if(!settings&&!uuid.test(id||''))return json({error:'invalid_asset_id'},400);
 if(!['GET',settings?'PUT':'POST'].includes(method))return json({error:'method_not_allowed'},405);
 const op=method==='GET'?(settings?'settings':'list'):(settings?'configure':'record');
 const a=await authorizeFn(request,env,op==='configure'?'inventory.admin':op==='record'?'inventory.write':'inventory.read');if(a.status!==200)return json({error:a.error},a.status);
 let input;
 if(method!=='GET'){try{const raw=await request.text();if(raw.length>8000)return json({error:'payload_too_large'},413);input=(settings?validateSettings:validateTechnical)(JSON.parse(raw));}catch{return json({error:'invalid_json'},400)}if(!input)return json({error:settings?'invalid_settings':'invalid_technical_report'},422);}
 const offset=Number(u.searchParams.get('offset')??0);if(!Number.isInteger(offset)||offset<0||offset>100000)return json({error:'invalid_offset'},400);
 const result=await storeFn(env,a.context,op,{id:settings?null:id,input,offset});return json(result.data,result.status);
}

