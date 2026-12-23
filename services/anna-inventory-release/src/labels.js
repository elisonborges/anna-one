import {context} from './auth.js';
export function normalizeAssetCode(value){
 if(typeof value!=='string'||value.length>40)return null;
 const s=value.trim().toUpperCase().replace(/[ -]/g,'').replace(/^INV/,'');
 return /^[0-9A-F]{12}$/.test(s)?'INV-'+s.match(/.{4}/g).join('-'):null;
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function resolveLabelStore(env,code,organizations){
 if(!env.DATABASE_URL)return {status:503,data:{error:'database_not_configured'}};
 try{
  const {neon}=await import('@neondatabase/serverless'),sql=neon(env.DATABASE_URL);
  if(!organizations.length)return {status:404,data:{error:'label_not_found'}};
  const literal='{'+organizations.join(',')+'}';
  const rows=await sql`SELECT organization_id,asset_id,code FROM inventory.lookup_label_v1(${code},${literal}::uuid[])`;
  if(rows.length!==1||!organizations.includes(rows[0].organization_id)||rows[0].code!==code||!uuid.test(rows[0].asset_id??''))return {status:404,data:{error:'label_not_found'}};
  return {status:200,data:rows[0]};
 }catch{return {status:503,data:{error:'database_unavailable'}};}
}
export async function lookupLabel(req,env,json,contextFn=context,store=resolveLabelStore){
 if(req.method!=='GET')return json({error:'method_not_allowed'},405);
 // Check identity BEFORE parsing the supplied code; no unauthenticated scanning of labels.
 const auth=await contextFn(req,env);if(auth.status!==200)return json({error:auth.error},auth.status);
 const code=normalizeAssetCode(new URL(req.url).pathname.split('/')[4]);
 if(!code)return json({error:'label_not_found'},404);
 const organizations=auth.context?.organizations?.map(o=>o.id);
 if(!Array.isArray(organizations)||organizations.length>1000||organizations.some(id=>!uuid.test(id??'')))return json({error:'authority_unavailable'},503);
 const ids=[...new Set(organizations)];
 if(!ids.length)return json({error:'label_not_found'},404);
 const r=await store(env,code,ids);
 if(r.status===200&&(!ids.includes(r.data?.organization_id)||r.data?.code!==code||!uuid.test(r.data?.asset_id??'')))return json({error:'label_not_found'},404);
 return json(r.data,r.status);
}
