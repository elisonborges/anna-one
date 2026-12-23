import {authorize} from './auth.js';
import {validateTechnical} from '../public/technical-model.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const source=s=>['portable-windows','infra-rc8'].includes(s);
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
export const hashCredential=async t=>hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(t)));
export const createCredential=()=> 'invdev_'+hex(crypto.getRandomValues(new Uint8Array(32)));
export async function deviceAuthority(env,org,source){
 if(!env.INVENTORY_AUTHORITY_DATABASE_URL)throw Error('authority_unavailable');
 const {neon}=await import('@neondatabase/serverless'),sql=neon(env.INVENTORY_AUTHORITY_DATABASE_URL);
 const r=await sql`SELECT anna_inventory_authority.device_org_allowed_v1(${org}::uuid,${source}) allowed`;
 return r[0]?.allowed===true;
}
const errors={sync_disabled:409,retired_asset:409,asset_not_found:404,pair_not_found:404,pair_exists:409,pair_quota:409,serial_mismatch:409,technical_conflict:409,collection_quota:409,sync_rate_limit:429,invalid_pair:422,invalid_technical_report:422,invalid_settings:422};
function failure(e){if(e?.code==='42501')return {status:403,data:{error:'device_denied'}};const k=Object.keys(errors).find(x=>String(e?.message).includes(x));return {status:k?errors[k]:503,data:{error:k||'service_unavailable'}};}
async function operatorStore(env,ctx,op,args){
 if(!env.DATABASE_URL)return {status:503,data:{error:'database_not_configured'}};
 const {neon}=await import('@neondatabase/serverless'),sql=neon(env.DATABASE_URL),org=ctx.organizationId,{id,pair,body,hash}=args;let statement;
 if(op==='settings')statement=sql`SELECT coalesce((SELECT enabled FROM inventory.device_sync_settings WHERE organization_id=${org}::uuid),false) enabled`;
 else if(op==='configure')statement=sql`SELECT inventory.device_sync_config_v1(${org}::uuid,${body.enabled}) enabled`;
 else if(op==='list')statement=sql`SELECT * FROM inventory.device_pair_list_v1(${org}::uuid,${id}::uuid)`;
 else if(op==='create')statement=sql`SELECT inventory.device_pair_create_v1(${org}::uuid,${id}::uuid,${body.source},${hash},${body.days}::integer) id`;
 else statement=sql`SELECT inventory.device_pair_revoke_v1(${org}::uuid,${id}::uuid,${pair}::uuid) revoked`;
 try{const [,r]=await sql.transaction([sql`SELECT set_config('inventory.organization_id',${org},true),set_config('inventory.actor_id',${ctx.userId},true),set_config('inventory.actor_role',${ctx.role},true)`,statement]);return {status:op==='create'?201:200,data:op==='list'?{items:r}:r[0]};}catch(e){return failure(e);}
}
async function deviceStore(env,op,{hash,report}){
 if(!env.DATABASE_URL)throw Error('database_unavailable');const {neon}=await import('@neondatabase/serverless'),sql=neon(env.DATABASE_URL);
 if(op==='probe'){const r=await sql`SELECT organization_id,source FROM inventory.device_pair_probe_v1(${hash})`;return r[0]||null;}
 const r=await sql`SELECT inventory.device_report_v1(${hash},${report.source},${report.observedAt}::timestamptz,${JSON.stringify(report.data)}::jsonb) data`;return r[0]?.data;
}
async function jsonBody(req){
 const max=8000;const declared=Number(req.headers.get('Content-Length')||0);if(declared>max)return {error:'payload_too_large',status:413};
 if(!req.body)return {error:'invalid_json',status:400};
 const reader=req.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let size=0,raw='';
 try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>max){await reader.cancel();return {error:'payload_too_large',status:413};}raw+=decoder.decode(part.value,{stream:true});}raw+=decoder.decode();return {data:JSON.parse(raw)};}catch{return {error:'invalid_json',status:400};}finally{reader.releaseLock();}
}
export async function deviceSync(request,env,json,authorizeFn=authorize,store=operatorStore,allowed=deviceAuthority){
 const u=new URL(request.url),settings=u.pathname==='/api/v1/sync/settings',parts=u.pathname.split('/'),id=parts[4],pair=parts[6],method=request.method;
 if(!settings&&(!uuid.test(id||'')||(pair&&!uuid.test(pair))))return json({error:'invalid_pair'},400);
 let op;if(settings&&method==='GET')op='settings';else if(settings&&method==='PUT')op='configure';else if(!settings&&!pair&&method==='GET')op='list';else if(!settings&&!pair&&method==='POST')op='create';else if(!settings&&pair&&parts[7]==='revoke'&&method==='POST')op='revoke';else return json({error:'method_not_allowed'},405);
 const a=await authorizeFn(request,env,'inventory.admin');if(a.status!==200)return json({error:a.error},a.status);
 let body,token,hash;
 if(op==='configure'||op==='create'){const r=await jsonBody(request);if(r.error)return json({error:r.error},r.status);body=r.data;if(!body||typeof body!=='object'||Array.isArray(body))return json({error:'invalid_pair'},422);
 if(op==='configure'&&(Object.keys(body).join(',')!=='enabled'||typeof body.enabled!=='boolean'))return json({error:'invalid_settings'},422);
 if(op==='create'){if(Object.keys(body).sort().join(',')!=='days,source'||!source(body.source)||![7,30,90].includes(body.days))return json({error:'invalid_pair'},422);
 try{if(!await allowed(env,a.context.organizationId,body.source))return json({error:'institution_release_required'},403);}catch{return json({error:'authority_unavailable'},503);}
 token=createCredential();hash=await hashCredential(token);}}
 const r=await store(env,a.context,op,{id,pair,body,hash});if(op==='create'&&r.status===201)return json({...r.data,credential:token},201);return json(r.data,r.status);
}
export async function ingestDevice(request,env,json,store=deviceStore,allowed=deviceAuthority){
 if(request.method!=='POST')return json({error:'method_not_allowed'},405);
 const token=request.headers.get('Authorization')?.match(/^Bearer (invdev_[0-9a-f]{64})$/)?.[1];if(!token)return json({error:'authentication_required'},401);
 const r=await jsonBody(request);if(r.error)return json({error:r.error},r.status);
 const report=validateTechnical(r.data);if(!report||!source(report.source))return json({error:'invalid_technical_report'},422);
 try{const hash=await hashCredential(token),p=await store(env,'probe',{hash});if(!p||!uuid.test(p.organization_id)||p.source!==report.source)return json({error:'device_denied'},403);
 if(!await allowed(env,p.organization_id,p.source))return json({error:'device_denied'},403);
 // The database rechecks live token, source, organization, opt-in, asset and quota.
 const result=await store(env,'record',{hash,report});if(!result||!['recorded','already_recorded'].includes(result.status))return json({error:'service_unavailable'},503);
 return json(result,result.status==='recorded'?201:200);
 }catch(e){const x=failure(e);return json(x.data,x.status);}
}
