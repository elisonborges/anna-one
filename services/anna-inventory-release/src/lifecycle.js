import {authorize} from './auth.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const dates=['acquired_on','in_service_on','warranty_start','warranty_end','review_on'];
const filters=new Set(['all','warranty_expiring','warranty_expired','maintenance_due','maintenance_overdue','review_due','review_overdue','missing_lifecycle','followup']);
const integer=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
const text=(v,min,max)=>typeof v==='string'&&v.trim().length>=min&&v.trim().length<=max&&!/[\x00-\x1f\x7f]/.test(v);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys.slice().sort().join(',');
export function validDate(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||v<'1900-01-01'||v>'2200-12-31')return false;const d=new Date(v+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===v;}
export function validateLifecycle(x){
 if(!exact(x,['revision',...dates,'provider','warranty_ref','reason'])||!integer(x.revision,0,2147483646)||dates.some(k=>x[k]!==null&&!validDate(x[k]))||!text(x.provider,0,120)||!text(x.warranty_ref,0,120)||!text(x.reason,3,500))return null;
 if(x.acquired_on&&x.in_service_on&&x.acquired_on>x.in_service_on||x.warranty_start&&x.warranty_end&&x.warranty_start>x.warranty_end||x.review_on&&x.acquired_on&&x.review_on<x.acquired_on)return null;
 return {...x,provider:x.provider.trim(),warranty_ref:x.warranty_ref.trim(),reason:x.reason.trim()};
}
export function validatePlan(x,create=false){return exact(x,['revision','title','cadence_days','next_due','active','reason'])&&integer(x.revision,create?0:1,create?0:2147483646)&&text(x.title,3,160)&&integer(x.cadence_days,1,3650)&&validDate(x.next_due)&&typeof x.active==='boolean'&&(!create||x.active)&&text(x.reason,3,500)?{...x,title:x.title.trim(),reason:x.reason.trim()}:null;}
export function validateCompletion(x){return exact(x,['revision','request_id','completed_on','outcome','note'])&&integer(x.revision,1,2147483646)&&typeof x.request_id==='string'&&uuid.test(x.request_id)&&validDate(x.completed_on)&&['ok','needs_followup'].includes(x.outcome)&&text(x.note,3,1000)?{...x,note:x.note.trim()}:null;}
export function validateSettings(x){return exact(x,['enabled','warranty_days','maintenance_days'])&&typeof x.enabled==='boolean'&&integer(x.warranty_days,1,365)&&integer(x.maintenance_days,1,365)?x:null;}
const errs={invalid_lifecycle_settings:422,invalid_lifecycle:422,invalid_maintenance_plan:422,invalid_maintenance_completion:422,invalid_lifecycle_filter:422,lifecycle_disabled:409,asset_not_found:404,plan_not_found:404,stale_revision:409,retired_asset:409,plan_inactive:409,maintenance_conflict:409,maintenance_quota:409};
async function lifecycleStore(env,ctx,op,{id,plan,input,filter,q,limit,offset}){
 if(!env.DATABASE_URL)return {status:503,data:{error:'database_not_configured'}};
 const {neon}=await import('@neondatabase/serverless'),sql=neon(env.DATABASE_URL),org=ctx.organizationId;let statement;
 if(op==='dashboard')statement=sql`SELECT inventory.lifecycle_dashboard_v1(${org}::uuid,${filter},${q},${limit}::int,${offset}::int) data`;
 else if(op==='configure')statement=sql`SELECT inventory.save_lifecycle_settings_v1(${org}::uuid,${input.enabled},${input.warranty_days}::int,${input.maintenance_days}::int) data`;
 else if(op==='detail')statement=sql`SELECT jsonb_build_object('lifecycle',(SELECT to_jsonb(l)-'organization_id'-'updated_by' FROM inventory.asset_lifecycle l WHERE l.organization_id=${org}::uuid AND l.asset_id=${id}::uuid),'enabled',coalesce((SELECT enabled FROM inventory.lifecycle_settings WHERE organization_id=${org}::uuid),false),'plans',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.active DESC,p.next_due,p.id) FROM (SELECT id,title,cadence_days,next_due,active,last_completed_on,revision FROM inventory.maintenance_plans WHERE organization_id=${org}::uuid AND asset_id=${id}::uuid ORDER BY active DESC,next_due,id LIMIT 100) p),'[]'::jsonb)) data FROM inventory.assets a WHERE a.organization_id=${org}::uuid AND a.id=${id}::uuid`;
 else if(op==='history')statement=sql`SELECT jsonb_build_object('items',coalesce((SELECT jsonb_agg(to_jsonb(h) ORDER BY h.occurred_at DESC,h.id) FROM (SELECT id,kind,actor_role,reason,before_value,after_value,occurred_at FROM inventory.lifecycle_audit WHERE organization_id=${org}::uuid AND asset_id=${id}::uuid ORDER BY occurred_at DESC,id LIMIT 21 OFFSET ${offset}) h),'[]'::jsonb)) data FROM inventory.assets a WHERE a.organization_id=${org}::uuid AND a.id=${id}::uuid`;
 else if(op==='save')statement=sql`SELECT to_jsonb(x)-'organization_id'-'updated_by' data FROM inventory.save_asset_lifecycle_v1(${org}::uuid,${id}::uuid,${input.revision}::int,${input.acquired_on}::date,${input.in_service_on}::date,${input.warranty_start}::date,${input.warranty_end}::date,${input.review_on}::date,${input.provider},${input.warranty_ref},${input.reason}) x`;
 else if(op==='plan_create'||op==='plan_edit')statement=sql`SELECT to_jsonb(x)-'organization_id'-'created_by' data FROM inventory.save_maintenance_plan_v1(${org}::uuid,${id}::uuid,${plan||null}::uuid,${input.revision}::int,${input.title},${input.cadence_days}::int,${input.next_due}::date,${input.active},${input.reason}) x`;
 else statement=sql`SELECT inventory.complete_maintenance_v1(${org}::uuid,${id}::uuid,${plan}::uuid,${input.revision}::int,${input.request_id}::uuid,${input.completed_on}::date,${input.outcome},${input.note}) data`;
 try{const [,r]=await sql.transaction([sql`SELECT set_config('inventory.organization_id',${org},true),set_config('inventory.actor_id',${ctx.userId},true),set_config('inventory.actor_role',${ctx.role},true)`,statement]);if(!r[0]?.data)return {status:404,data:{error:'asset_not_found'}};const data=r[0].data;if(op==='history')return {status:200,data:{items:data.items.slice(0,20),has_more:data.items.length>20}};return {status:op==='plan_create'?201:200,data};}
 catch(e){if(e?.code==='23505')return {status:409,data:{error:'duplicate_plan'}};if(e?.code==='42501')return {status:403,data:{error:'forbidden'}};const k=Object.keys(errs).find(k=>String(e?.message).includes(k));return {status:k?errs[k]:503,data:{error:k||'database_unavailable'}};}
}
export async function lifecycle(req,env,json,auth=authorize,store=lifecycleStore){
 const u=new URL(req.url),p=u.pathname.split('/'),id=p[4],plan=p[6],method=req.method;let op,permission='inventory.read',validator;
 if(u.pathname==='/api/v1/lifecycle'&&method==='GET')op='dashboard';
 else if(u.pathname==='/api/v1/lifecycle/settings'&&method==='PUT'){op='configure';permission='inventory.admin';validator=validateSettings;}
 else if(p[3]==='assets'&&uuid.test(id||'')){
  if(p[5]==='lifecycle'&&!p[6]&&method==='GET')op='detail';
  else if(p[5]==='lifecycle'&&p[6]==='history'&&method==='GET')op='history';
  else if(p[5]==='lifecycle'&&!p[6]&&method==='PUT'){op='save';permission='inventory.admin';validator=validateLifecycle;}
  else if(p[5]==='plans'&&!plan&&method==='POST'){op='plan_create';permission='inventory.admin';validator=x=>validatePlan(x,true);}
  else if(p[5]==='plans'&&uuid.test(plan||'')&&!p[7]&&method==='PUT'){op='plan_edit';permission='inventory.admin';validator=validatePlan;}
  else if(p[5]==='plans'&&uuid.test(plan||'')&&p[7]==='complete'&&method==='POST'){op='complete';permission='inventory.write';validator=validateCompletion;}
 }
 if(!op)return json({error:'method_not_allowed'},405);
 const a=await auth(req,env,permission);if(a.status!==200)return json({error:a.error},a.status);
 let input;if(validator){try{const raw=await req.text();if(raw.length>8000)return json({error:'payload_too_large'},413);input=validator(JSON.parse(raw));}catch{return json({error:'invalid_json'},400);}if(!input)return json({error:'invalid_lifecycle'},422);}
 const filter=u.searchParams.get('filter')??'all',q=(u.searchParams.get('q')??'').trim(),limit=Number(u.searchParams.get('limit')??30),offset=Number(u.searchParams.get('offset')??0);
 if(!filters.has(filter)||q.length>100||!integer(limit,1,100)||!integer(offset,0,100000))return json({error:'invalid_lifecycle_filter'},422);
 const r=await store(env,a.context,op,{id,plan,input,filter,q,limit,offset});return json(r.data,r.status);
}
