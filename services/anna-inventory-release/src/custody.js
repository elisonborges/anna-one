import {authorize} from './auth.js';
import {validDate} from './lifecycle.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str=(v,min,max)=>typeof v==='string'&&v.trim().length>=min&&v.trim().length<=max&&!/[\x00-\x1f\x7f]/.test(v);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.sort().join(',');
export function validateDelivery(v){return exact(v,['recipient_id','expected_return','condition_out','purpose'])&&typeof v.recipient_id==='string'&&uuid.test(v.recipient_id)&&(v.expected_return===null||validDate(v.expected_return))&&str(v.condition_out,3,500)&&str(v.purpose,3,500)?{...v,condition_out:v.condition_out.trim(),purpose:v.purpose.trim()}:null;}
export function validateTransition(v,action){return exact(v,['revision','note'])&&Number.isInteger(v.revision)&&v.revision>=1&&v.revision<2147483647&&(action==='accept'?v.note==='':str(v.note,3,500))?{...v,note:v.note.trim()}:null;}
async function candidates(env,org,id,q){
 const {neon}=await import('@neondatabase/serverless');
 return neon(env.INVENTORY_AUTHORITY_DATABASE_URL)`SELECT user_id,display_name FROM anna_inventory_authority.custody_candidates_v1(${org}::uuid,${id}::uuid,${q})`;
}
async function store(env,ctx,op,args){
 const {neon}=await import('@neondatabase/serverless'),sql=neon(env.DATABASE_URL),org=ctx.organizationId,{asset,id,body,filter,offset,action,recipient}=args;
 let statement;
 if(op==='list')statement=sql`SELECT inventory.custody_list_v1(${org}::uuid,${asset}::uuid,${filter},${offset}::int) data`;
 else if(op==='config')statement=sql`SELECT inventory.custody_config_v1(${org}::uuid,${body.enabled}) data`;
 else if(op==='open')statement=sql`SELECT inventory.custody_open_v1(${org}::uuid,${asset}::uuid,${body.recipient_id}::uuid,${recipient.display_name},${body.expected_return}::date,${body.condition_out},${body.purpose}) data`;
 else statement=sql`SELECT inventory.custody_transition_v1(${org}::uuid,${id}::uuid,${body.revision}::int,${action},${body.note}) data`;
 try{const [,r]=await sql.transaction([sql`SELECT set_config('inventory.organization_id',${org},true),set_config('inventory.actor_id',${ctx.userId},true),set_config('inventory.actor_role',${ctx.role},true)`,statement]);return {status:op==='open'?201:200,data:r[0].data};}
 catch(e){const errs={custody_disabled:409,custody_not_found:404,custody_transition_invalid:409,invalid_custody:422,stale_revision:409,asset_not_found:404,retired_asset:409};if(e?.code==='23505')return {status:409,data:{error:'custody_open'}};if(e?.code==='42501')return {status:403,data:{error:'custody_forbidden'}};const k=Object.keys(errs).find(k=>String(e?.message).includes(k));return {status:k?errs[k]:503,data:{error:k||'database_unavailable'}};}
}
export async function custody(req,env,json,auth=authorize,db=store,directory=candidates){
 const u=new URL(req.url),p=u.pathname.split('/'),method=req.method;let op,permission='inventory.read',asset=null,id=null,action=null,validator;
 if(u.pathname==='/api/v1/custody'&&method==='GET')op='list';
 else if(u.pathname==='/api/v1/custody/settings'&&method==='PUT'){op='config';permission='inventory.admin';validator=v=>exact(v,['enabled'])&&typeof v.enabled==='boolean'?v:null;}
 else if(u.pathname==='/api/v1/custody/candidates'&&method==='GET'){op='candidates';permission='inventory.admin';}
 else if(p.length===6&&p[3]==='assets'&&uuid.test(p[4])&&p[5]==='custody'&&['GET','POST'].includes(method)){asset=p[4];op=method==='GET'?'list':'open';if(op==='open'){permission='inventory.admin';validator=validateDelivery;}}
 else if(p.length===6&&p[3]==='custody'&&uuid.test(p[4])&&['accept','return','cancel'].includes(p[5])&&method==='POST'){id=p[4];action=p[5];op='transition';permission=action==='accept'?'inventory.read':'inventory.admin';validator=v=>validateTransition(v,action);}
 if(!op)return json({error:'method_not_allowed'},405);
 const a=await auth(req,env,permission);if(a.status!==200)return json({error:a.error},a.status);
 let body,recipient;
 if(validator){try{const raw=await req.text();if(raw.length>4000)return json({error:'payload_too_large'},413);body=validator(JSON.parse(raw));}catch{return json({error:'invalid_json'},400);}if(!body)return json({error:'invalid_custody'},422);}
 const q=(u.searchParams.get('q')??'').trim(),filter=u.searchParams.get('filter')??'all',offset=Number(u.searchParams.get('offset')??0);
 if(!['all','pending','accepted','overdue','returned','cancelled'].includes(filter)||!Number.isInteger(offset)||offset<0||offset>100000)return json({error:'invalid_custody'},422);
 if(op==='candidates'||op==='open'){if(op==='candidates'&&!str(q,2,100))return json({error:'invalid_custody'},422);try{const rows=await directory(env,a.context.organizationId,op==='open'?body.recipient_id:null,op==='open'?'':q);if(!Array.isArray(rows)||rows.length>30||rows.some(r=>!uuid.test(r.user_id)||!str(r.display_name,1,160)))throw Error('invalid_directory');if(op==='candidates')return json({items:rows});recipient=rows.find(r=>r.user_id.toLowerCase()===body.recipient_id.toLowerCase());if(!recipient)return json({error:'recipient_unavailable'},409);}catch{return json({error:'authority_unavailable'},503);}}
 try{const r=await db(env,a.context,op,{asset,id,body,filter,offset,action,recipient});return json(r.data,r.status);}catch{return json({error:'database_unavailable'},503);}
}
