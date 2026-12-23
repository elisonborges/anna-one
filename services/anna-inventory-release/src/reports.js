import {authorize} from './auth.js';
const statuses=['all','available','in_use','maintenance','stored','retired'];
const focuses=['all','no_identifier','no_location','physical_attention','technical_attention','warranty_due','maintenance_overdue','custody_pending','custody_overdue'];
const str=v=>typeof v==='string'&&v.length<=100&&!/[\x00-\x1f\x7f]/.test(v);
const exact=(v,fields)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===fields.sort().join(',');
export function validateFilters(v){return exact(v,['status','category','location','q','focus'])&&statuses.includes(v.status)&&focuses.includes(v.focus)&&str(v.category)&&str(v.location)&&str(v.q)?{...v,category:v.category.trim(),location:v.location.trim(),q:v.q.trim()}:null;}
async function store(env,ctx,op,input){
 if(!env.DATABASE_URL)return {status:503,data:{error:'database_not_configured'}};
 const {neon}=await import('@neondatabase/serverless'),sql=neon(env.DATABASE_URL),org=ctx.organizationId;
 const f=input.filters,statement=op==='settings'?sql`SELECT inventory.report_config_v1(${org}::uuid,${input.enabled}::boolean) data`:sql`SELECT inventory.management_report_v1(${org}::uuid,${f.status},${f.category},${f.location},${f.q},${f.focus},${input.mode},${input.offset}::int) data`;
 try{const [,r]=await sql.transaction([sql`SELECT set_config('inventory.organization_id',${org},true),set_config('inventory.actor_id',${ctx.userId},true),set_config('inventory.actor_role',${ctx.role},true)`,statement]);return {status:200,data:r[0].data};}
 catch(e){const errors={report_disabled:409,report_too_large:422,invalid_report_filter:422};if(e?.code==='42501')return {status:403,data:{error:'forbidden'}};const key=Object.keys(errors).find(k=>String(e?.message).includes(k));return {status:key?errors[key]:503,data:{error:key||'database_unavailable'}};}
}
export async function reports(req,env,json,auth=authorize,db=store){
 const u=new URL(req.url),path=u.pathname,m=req.method;
 const settings=path==='/api/v1/reports/settings',view=path==='/api/v1/reports',exp=path==='/api/v1/reports/export';
 if(!(settings&&['GET','PUT'].includes(m)||view&&m==='GET'||exp&&m==='POST'))return json({error:'method_not_allowed'},405);
 const a=await auth(req,env,'inventory.admin');if(a.status!==200)return json({error:a.error},a.status);
 let body=null;if(m!=='GET'){try{const raw=await req.text();if(raw.length>2000)return json({error:'payload_too_large'},413);body=JSON.parse(raw);}catch{return json({error:'invalid_json'},400);}}
 let input;if(settings){if(m==='PUT'&&(!exact(body,['enabled'])||typeof body.enabled!=='boolean'))return json({error:'invalid_report_filter'},422);input={enabled:m==='GET'?null:body.enabled};}
 else{const f=view?{status:u.searchParams.get('status')??'all',category:u.searchParams.get('category')??'',location:u.searchParams.get('location')??'',q:u.searchParams.get('q')??'',focus:u.searchParams.get('focus')??'all'}:body?.filters;const filters=validateFilters(f),offset=view?Number(u.searchParams.get('offset')??0):0,mode=view?'view':body?.format;
 if(!filters||!Number.isInteger(offset)||offset<0||offset>100000||(exp&&(!exact(body,['format','filters'])||!['csv','pdf'].includes(mode))))return json({error:'invalid_report_filter'},422);input={filters,offset,mode};}
 try{const r=await db(env,a.context,settings?'settings':'report',input);return json(r.data,r.status);}catch{return json({error:'database_unavailable'},503);}
}
