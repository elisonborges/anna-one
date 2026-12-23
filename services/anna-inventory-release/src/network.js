import {authorize} from './auth.js';
import {validateNetworkSettings,validateNetworkProfile,validateNetworkReport,networkKinds} from '../public/network-model.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function store(env,ctx,op,i){
 if(!env.DATABASE_URL)return {status:503,data:{error:'database_not_configured'}};
 const {neon}=await import('@neondatabase/serverless'),sql=neon(env.DATABASE_URL),org=ctx.organizationId,b=i.body;let statement;
 if(op==='dashboard')statement=sql`SELECT inventory.network_dashboard_v1(${org}::uuid,${i.kind},${i.filter},${i.offset}::int) data`;
 else if(op==='configure')statement=sql`SELECT inventory.network_config_v1(${org}::uuid,${b.enabled},${b.snmp_enabled},${b.stale_days}::int,${b.low_supply}::int) data`;
 else if(op==='detail')statement=sql`SELECT inventory.network_detail_v1(${org}::uuid,${i.id}::uuid,${i.offset}::int) data`;
 else if(op==='profile')statement=sql`SELECT inventory.network_profile_v1(${org}::uuid,${i.id}::uuid,${b.revision}::int,${b.kind},${b.target_ip}::inet,${b.expected_oid},${b.active},${b.snmp_allowed},${b.reason}) data`;
 else statement=sql`SELECT inventory.network_record_v1(${org}::uuid,${i.id}::uuid,${b.revision}::int,${b.source},${b.target_ip}::inet,${b.observed_at}::timestamptz,${JSON.stringify(b.data)}::jsonb) data`;
 try{const [,r]=await sql.transaction([sql`SELECT set_config('inventory.organization_id',${org},true),set_config('inventory.actor_id',${ctx.userId},true),set_config('inventory.actor_role',${ctx.role},true)`,statement]);return {status:200,data:r[0].data};}
 catch(e){const errors={invalid_network_settings:422,invalid_network_profile:422,invalid_network_report:422,invalid_network_filter:422,network_disabled:409,network_profile_inactive:409,network_target_denied:409,network_oid_mismatch:409,network_conflict:409,network_quota:409,serial_mismatch:409,stale_revision:409,retired_asset:409,asset_not_found:404};if(e?.code==='23505')return {status:409,data:{error:'network_duplicate_target'}};if(e?.code==='42501')return {status:403,data:{error:'forbidden'}};const k=Object.keys(errors).find(k=>String(e?.message).includes(k));return {status:k?errors[k]:503,data:{error:k||'database_unavailable'}};}
}
export async function network(req,env,json,auth=authorize,db=store){
 const u=new URL(req.url),p=u.pathname.split('/'),m=req.method;let op,permission='inventory.write',validator,id=null;
 if(u.pathname==='/api/v1/network'&&m==='GET')op='dashboard';
 else if(u.pathname==='/api/v1/network/settings'&&m==='PUT'){op='configure';permission='inventory.admin';validator=validateNetworkSettings;}
 else if(p.length===6&&p[3]==='assets'&&uuid.test(p[4])&&p[5]==='network'){id=p[4];if(m==='GET')op='detail';else if(m==='PUT'){op='profile';permission='inventory.admin';validator=validateNetworkProfile;}else if(m==='POST'){op='record';validator=validateNetworkReport;}}
 if(!op)return json({error:'method_not_allowed'},405);
 const a=await auth(req,env,permission);if(a.status!==200)return json({error:a.error},a.status);
 let body;if(validator){try{const raw=await req.text();if(raw.length>5000)return json({error:'payload_too_large'},413);body=validator(JSON.parse(raw));}catch{return json({error:'invalid_json'},400);}if(!body)return json({error:'invalid_network_report'},422);}
 const kind=u.searchParams.get('kind')??'all',filter=u.searchParams.get('filter')??'all',offset=Number(u.searchParams.get('offset')??0);
 if(!(kind==='all'||Object.hasOwn(networkKinds,kind))||!['all','missing','stale','low_supply','inactive','snmp_allowed'].includes(filter)||!Number.isInteger(offset)||offset<0||offset>100000)return json({error:'invalid_network_filter'},422);
 try{const r=await db(env,a.context,op,{id,body,kind,filter,offset});return json(r.data,r.status);}catch{return json({error:'database_unavailable'},503);}
}
