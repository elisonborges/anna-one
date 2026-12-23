import {authorize} from './auth.js';
import {normalizeAssetCode} from './labels.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const conditions=new Set(['ok','damaged','needs_maintenance','not_assessed']);
const clean=(v,min,max)=>typeof v==='string'&&v.trim().length>=min&&v.trim().length<=max?v.trim():null;
const idOrNull=v=>v===null||v===undefined||v===''?null:typeof v==='string'&&uuid.test(v)?v:false;
export function parseScan(v){
 if(typeof v!=='string'||v.length>250)return null;
 const direct=normalizeAssetCode(v);if(direct)return direct;
 try{const u=new URL(v.trim());if(u.origin!=='https://annaone.com.br'||u.pathname!=='/inventory/'||u.username||u.password)return null;return normalizeAssetCode(u.searchParams.get('asset'));}catch{return null;}
}
export function validateCheck(v){const title=clean(v?.title,3,160),loc=idOrNull(v?.location_id);return title&&loc!==false?{title,location_id:loc}:null;}
export function validateObservation(v){
 const code=parseScan(v?.code),loc=idOrNull(v?.observed_location_id),condition=v?.condition??'not_assessed',note=clean(v?.note??'',0,500);
 if(!code||loc===false||!conditions.has(condition)||note===null)return null;
 let previous=null,correction=null;
 if(v?.previous_revision!==null&&v?.previous_revision!==undefined){if(typeof v.previous_revision==='boolean'||!Number.isSafeInteger(Number(v.previous_revision))||Number(v.previous_revision)<1)return null;previous=Number(v.previous_revision);correction=clean(v.correction_reason,3,500);if(!correction)return null;}
 else if(v?.correction_reason!==null&&v?.correction_reason!==undefined)return null;
 return {code,observed_location_id:loc,condition,note,previous_revision:previous,correction_reason:correction};
}
const jsonBody=async req=>{try{const raw=await req.text();if(raw.length>16000)return null;return JSON.parse(raw);}catch{return null;}};
const errorMap={invalid_check:422,invalid_observation:422,invalid_correction:422,invalid_close_note:422,invalid_location:404,check_not_found:404,check_closed:409,duplicate_scan:409,stale_observation:409,check_too_large:409};
function error(e){const msg=String(e?.message||'');if(e?.code==='23505'&&msg.includes('one_open_physical_check'))return {status:409,data:{error:'open_check_exists'}};if(e?.code==='42501')return {status:403,data:{error:'forbidden'}};const key=Object.keys(errorMap).find(k=>msg.includes(k));return key?{status:errorMap[key],data:{error:key}}:{status:503,data:{error:'database_unavailable'}};}
async function physicalStore(env,scope,operation,args={}){
 if(!env.DATABASE_URL)return {status:503,data:{error:'database_not_configured'}};
 const {neon}=await import('@neondatabase/serverless'),sql=neon(env.DATABASE_URL);
 const org=scope.organizationId,actor=scope.userId,role=scope.role,{id,input,limit=50,offset=0,code}=args;
 let query;
 if(operation==='list')query=sql`SELECT id,title,location_id,scope_label,state,expected_count,created_at,closed_at FROM inventory.physical_checks WHERE organization_id=${org}::uuid ORDER BY created_at DESC,id DESC LIMIT ${limit} OFFSET ${offset}`;
 else if(operation==='create')query=sql`SELECT id,title,location_id,scope_label,state,expected_count,created_at FROM inventory.create_physical_check_v1(${org}::uuid,${input.title},${input.location_id}::uuid)`;
 else if(operation==='detail')query=sql`SELECT c.id,c.title,c.scope_label,c.location_id,c.state,c.expected_count,c.created_at,c.created_by,c.closed_at,c.closed_by,c.close_note,coalesce(s.summary,'{}'::jsonb) AS summary
 FROM inventory.physical_checks c LEFT JOIN LATERAL (SELECT jsonb_build_object(
 'expected',count(*) FILTER(WHERE r.expected),'checked',count(*) FILTER(WHERE r.expected AND r.revision IS NOT NULL),
 'pending',count(*) FILTER(WHERE r.finding IN ('pending','not_found')),'confirmed',count(*) FILTER(WHERE r.finding='confirmed'),
 'location_mismatch',count(*) FILTER(WHERE r.finding='location_mismatch'),'location_unknown',count(*) FILTER(WHERE r.finding='location_unknown'),
 'unexpected_asset',count(*) FILTER(WHERE r.finding='unexpected_asset'),'unrecognized',count(*) FILTER(WHERE r.finding='unrecognized'),
 'condition_alerts',count(*) FILTER(WHERE r.condition IN ('damaged','needs_maintenance')),'total',count(*)) AS summary
 FROM inventory.physical_report_v1(${org}::uuid,${id}::uuid) r) s ON true
 WHERE c.organization_id=${org}::uuid AND c.id=${id}::uuid`;
 else if(operation==='report')query=sql`SELECT * FROM inventory.physical_report_v1(${org}::uuid,${id}::uuid) ORDER BY expected DESC,code LIMIT ${limit} OFFSET ${offset}`;
 else if(operation==='events')query=sql`SELECT code,observed_label,finding,condition,note,revision,correction_reason,actor_id,actor_role,observed_at FROM inventory.physical_observations WHERE organization_id=${org}::uuid AND check_id=${id}::uuid AND code=${code} ORDER BY revision DESC LIMIT ${limit} OFFSET ${offset}`;
 else if(operation==='record')query=sql`SELECT id,code,finding,observed_label,condition,revision,observed_at FROM inventory.record_physical_observation_v1(${org}::uuid,${id}::uuid,${input.code},${input.observed_location_id}::uuid,${input.condition},${input.note},${input.previous_revision}::integer,${input.correction_reason})`;
 else if(operation==='close')query=sql`SELECT id,title,state,closed_at,close_note FROM inventory.close_physical_check_v1(${org}::uuid,${id}::uuid,${input.note})`;
 else return {status:400,data:{error:'invalid_operation'}};
 try{const [,rows]=await sql.transaction([sql`SELECT set_config('inventory.organization_id',${org},true),set_config('inventory.actor_id',${actor},true),set_config('inventory.actor_role',${role},true)`,query]);if(['list','report','events'].includes(operation))return {status:200,data:{items:rows,limit,offset}};if(!rows[0])return {status:404,data:{error:'check_not_found'}};return {status:['create','record'].includes(operation)?201:200,data:rows[0]};}catch(e){return error(e);}
}
export async function physicalChecks(req,env,json,authorizeFn=authorize,store=physicalStore){
 const u=new URL(req.url),parts=u.pathname.split('/'),id=parts[4],tail=parts[5],method=req.method;
 if(id&&!uuid.test(id))return json({error:'invalid_check'},400);
 let op,permission='inventory.read',input,code;
 if(!id&&method==='GET')op='list';
 else if(!id&&method==='POST'){op='create';permission='inventory.admin';}
 else if(id&&!tail&&method==='GET')op='detail';
 else if(id&&tail==='report'&&method==='GET')op='report';
 else if(id&&tail==='observations'&&method==='GET')op='events';
 else if(id&&tail==='observations'&&method==='POST'){op='record';permission='inventory.write';}
 else if(id&&tail==='close'&&method==='POST'){op='close';permission='inventory.admin';}
 else return json({error:'method_not_allowed'},405);
 const auth=await authorizeFn(req,env,permission);if(auth.status!==200)return json({error:auth.error},auth.status);
 if(op==='create'){input=validateCheck(await jsonBody(req));if(!input)return json({error:'invalid_check'},422);}
 if(op==='record'){input=validateObservation(await jsonBody(req));if(!input)return json({error:'invalid_observation'},422);if(input.previous_revision!==null&&!auth.context.canAdmin)return json({error:'admin_required'},403);}
 if(op==='close'){const d=await jsonBody(req),note=clean(d?.note,3,500);if(!note)return json({error:'invalid_close_note'},422);input={note};}
 if(op==='events'){code=parseScan(u.searchParams.get('code'));if(!code)return json({error:'invalid_observation'},422);}
 const n=(k,d)=>Number.parseInt(u.searchParams.get(k)??'',10)||d;
 const result=await store(env,auth.context,op,{id,input,code,limit:Math.max(1,Math.min(op==='report'?500:100,n('limit',50))),offset:Math.max(0,Math.min(100000,n('offset',0)))});
 return json(result.data,result.status);
}
