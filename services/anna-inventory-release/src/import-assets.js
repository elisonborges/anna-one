import {authorize} from './auth.js';
import {validateAsset} from './assets.js';
export async function importAssets(request,env,json,authorizeFn=authorize){
 if(request.method!=='POST')return json({error:'method_not_allowed'},405);
 const a=await authorizeFn(request,env,'inventory.admin');
 if(a.status!==200)return json({error:a.error},a.status);
 if(a.context.scope!=='organization')return json({error:'scope_not_supported'},403);
 if(!env?.DATABASE_URL)return json({error:'database_not_configured'},503);
 let body;try{const raw=await request.text();if(raw.length>300000)return json({error:'payload_too_large'},413);body=JSON.parse(raw);}catch{return json({error:'invalid_json'},400);}
 if(!Array.isArray(body?.rows)||!body.rows.length||body.rows.length>100)return json({error:'invalid_batch'},422);
 const rows=body.rows.map(validateAsset);
 if(rows.some(x=>!x))return json({error:'invalid_rows'},422);
 // Require unique nonempty patrimony for safe retry and atomic create-only imports.
 const keys=rows.map(x=>x.patrimony?.trim().toLowerCase());
 if(keys.some(x=>!x)||new Set(keys).size!==keys.length)return json({error:'missing_or_duplicate_patrimony'},422);
 try{
 const {neon}=await import('@neondatabase/serverless');const sql=neon(env.DATABASE_URL);
 const org=a.context.organizationId,actor=a.context.userId,role=a.context.role;
 const [,inserted]=await sql.transaction([
 sql`SELECT set_config('inventory.organization_id',${org},true),set_config('inventory.actor_id',${actor},true),set_config('inventory.actor_role',${role},true)`,
 sql`INSERT INTO inventory.assets(organization_id,name,category,status,location,serial,patrimony)
 SELECT ${org}::uuid,x.name,x.category,x.status,coalesce(x.location,''),coalesce(x.serial,''),x.patrimony
 FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS x(name text,category text,status text,location text,serial text,patrimony text)
 RETURNING id,patrimony`]);
 return json({created:inserted.length,items:inserted},201);
 }catch(e){return json({error:e?.code==='23505'?'duplicate_identifier':'database_unavailable'},e?.code==='23505'?409:503);}
}
