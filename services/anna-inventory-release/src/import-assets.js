import {authorize} from './auth.js';
import {validateAsset} from './assets.js';
const fields=['name','category','patrimony','serial','location','location_code','status'];
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys.sort().join(',');
export function normalizeImportRows(rows){
 if(!Array.isArray(rows)||rows.length<1||rows.length>100)return null;
 if(rows.some(x=>!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).some(k=>!fields.includes(k))||Object.values(x).some(v=>typeof v!=='string'||v.length>500)))return null;
 return rows.map(x=>Object.fromEntries(fields.map(k=>[k,(x[k]??(k==='status'?'available':'')).trim()])));
}
export function validSelection(v,n){return Array.isArray(v)&&v.length>=1&&v.length<=100&&new Set(v).size===v.length&&v.every(x=>Number.isInteger(x)&&x>=1&&x<=n);}
async function store(env,ctx,op,i){
 if(!env?.DATABASE_URL)return {status:503,data:{error:'database_not_configured'}};
 const {neon}=await import('@neondatabase/serverless'),sql=neon(env.DATABASE_URL),org=ctx.organizationId;
 const statement=op==='settings'?sql`SELECT inventory.import_config_v1(${org}::uuid,${i.enabled}::boolean) data`:sql`SELECT inventory.import_assist_v1(${org}::uuid,${op},${JSON.stringify(i.rows)}::jsonb,${i.selected??null}::integer[],${i.request??null}::uuid,${i.fingerprint??null}) data`;
 try{const [,r]=await sql.transaction([sql`SELECT set_config('inventory.organization_id',${org},true),set_config('inventory.actor_id',${ctx.userId},true),set_config('inventory.actor_role',${ctx.role},true)`,statement]);return {status:['commit','legacy'].includes(op)&&!r[0].data.already_recorded?201:200,data:r[0].data};}
 catch(e){const errs={invalid_batch:422,invalid_rows:422,import_disabled:409,import_stale_preview:409,import_conflict:409,import_replay_conflict:409,invalid_destination:409,stale_revision:409};if(e?.code==='23505')return {status:409,data:{error:'duplicate_identifier'}};if(e?.code==='42501')return {status:403,data:{error:'forbidden'}};let k=Object.keys(errs).find(k=>String(e?.message).includes(k));if(op==='legacy'&&k==='import_conflict')k='duplicate_identifier';return {status:k?(errs[k]||409):503,data:{error:k||'database_unavailable'}};}
}
export async function importAssets(request,env,json,authorizeFn=authorize,db=store){
 const path=new URL(request.url).pathname,method=request.method;let op;
 if(path==='/api/v1/import'&&method==='POST')op='legacy';
 else if(path==='/api/v1/import/preview'&&method==='POST')op='preview';
 else if(path==='/api/v1/import/commit'&&method==='POST')op='commit';
 else if(path==='/api/v1/import/settings'&&['GET','PUT'].includes(method))op='settings';
 else return json({error:'method_not_allowed'},405);
 const a=await authorizeFn(request,env,'inventory.admin');if(a.status!==200)return json({error:a.error},a.status);
 if(a.context.scope!=='organization')return json({error:'scope_not_supported'},403);
 let body=null;if(method!=='GET'){try{const raw=await request.text();if(raw.length>300000)return json({error:'payload_too_large'},413);body=JSON.parse(raw);}catch{return json({error:'invalid_json'},400);}}
 let input;if(op==='settings'){if(method==='PUT'&&(!exact(body,['enabled'])||typeof body.enabled!=='boolean'))return json({error:'invalid_batch'},422);input={enabled:method==='PUT'?body.enabled:null};}
 else if(op==='legacy'){
 if(!Array.isArray(body?.rows)||!body.rows.length||body.rows.length>100)return json({error:'invalid_batch'},422);
 const rows=body.rows.map(validateAsset);if(rows.some(x=>!x))return json({error:'invalid_rows'},422);
 const keys=rows.map(x=>x.patrimony?.trim().toLowerCase());if(keys.some(x=>!x)||new Set(keys).size!==keys.length)return json({error:'missing_or_duplicate_patrimony'},422);
 const normalized=normalizeImportRows(rows.map(({revision,...r})=>r));if(!normalized)return json({error:'invalid_rows'},422);input={rows:normalized,request:crypto.randomUUID()};
 }else {
 const rows=normalizeImportRows(body?.rows);if(!rows)return json({error:'invalid_rows'},422);
 if(op==='preview'){if(!exact(body,['rows']))return json({error:'invalid_batch'},422);input={rows};}
 else{if(!exact(body,['rows','selected','request_id','fingerprint'])||!validSelection(body.selected,rows.length)||typeof body.request_id!=='string'||!uuid.test(body.request_id)||typeof body.fingerprint!=='string'||!/^[0-9a-f]{32}$/.test(body.fingerprint))return json({error:'invalid_batch'},422);input={rows,selected:body.selected,request:body.request_id,fingerprint:body.fingerprint};}
 }
 try{const r=await db(env,a.context,op,input);return json(r.data,r.status);}catch{return json({error:'database_unavailable'},503);}
}
