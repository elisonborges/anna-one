// Verified Portal identity, never a role, user or organization asserted by the client.
import {readInstitutionalContext} from './institutional-authority.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad=(status,error)=>({status,error});
function tokenOf(request){const t=request.headers.get('Authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];return t&&t.length<=8192?t:null;}
async function central(env,token,path){
 if(!env?.AUTHORITY||typeof env.AUTHORITY.fetch!=='function')return bad(503,'authority_not_configured');
 try{
  const r=await env.AUTHORITY.fetch(new Request('https://authority.internal'+path,{headers:{Authorization:'Bearer '+token}}));
  if(r.status===401)return bad(401,'invalid_session');if(r.status===403)return bad(403,'forbidden');
  if(!r.ok)return bad(503,'authority_unavailable');return {status:200,data:await r.json()};
 }catch{return bad(503,'authority_unavailable');}
}
async function identity(env,token){
 // Live Portal endpoint verifies JWT, e-mail confirmation and blocked accounts.
 // Entitlements of Flow are never used.
 const x=await central(env,token,'/v1/flow/context');if(x.status!==200)return x;
 const d=x.data;
 if(d.authenticated!==true||d.scope!=='flow-context-v1'||!uuid.test(d.user_id??'')||typeof d.master!=='boolean')return bad(403,'forbidden');
 return {status:200,userId:d.user_id.toLowerCase(),master:d.master};
}
async function masterOrganizations(env,token){
 const x=await central(env,token,'/v1/admin/institutions');if(x.status!==200)return x;
 if(!Array.isArray(x.data.items))return bad(503,'authority_unavailable');
 return {status:200,items:x.data.items.filter(o=>o.status==='active'&&uuid.test(o.id)&&typeof o.name==='string').map(o=>({id:o.id.toLowerCase(),name:o.name,role:'master',canWrite:true,canAdmin:true}))};
}
const roles={institution_admin:{canWrite:true,canAdmin:true},operator:{canWrite:true,canAdmin:false},viewer:{canWrite:false,canAdmin:false}};
function normalize(rows,org){
 if(!Array.isArray(rows)||rows.length>100)throw Error('invalid_authority');
 const seen=new Set(),out=[];
 for(const r of rows){
  const role=roles[r?.role],id=r?.organization_id?.toLowerCase();
  if(!role||!uuid.test(id??'')||typeof r.organization_name!=='string'||r.can_write!==role.canWrite||r.can_admin!==role.canAdmin||seen.has(id)||(org&&id!==org))throw Error('invalid_authority');
  seen.add(id);out.push({id,name:r.organization_name,role:r.role,...role});
 }
 return out;
}
export function createAuthorization(query=readInstitutionalContext){
 async function institutions(env,me,token,org=null){
  if(me.master)return masterOrganizations(env,token);
  try{return {status:200,items:normalize(await query(env,me.userId,org),org)};}
  catch{return bad(503,'authority_unavailable');}
 }
 async function context(request,env){
  const token=tokenOf(request);if(!token)return bad(401,'authentication_required');
  const me=await identity(env,token);if(me.status!==200)return me;
  const list=await institutions(env,me,token);if(list.status!==200)return list;
  return {status:200,context:{userId:me.userId,master:me.master,organizations:list.items}};
 }
 async function authorize(request,env,permission){
  const token=tokenOf(request);if(!token)return bad(401,'authentication_required');
  const org=request.headers.get('X-Organization-Id')?.toLowerCase();if(!org||!uuid.test(org))return bad(400,'organization_required');
  if(!['inventory.read','inventory.write','inventory.admin'].includes(permission))return bad(403,'forbidden');
  const me=await identity(env,token);if(me.status!==200)return me;
  const list=await institutions(env,me,token,org);if(list.status!==200)return list;
  const role=list.items.find(o=>o.id===org);
  if(!role||(permission==='inventory.write'&&!role.canWrite)||(permission==='inventory.admin'&&!role.canAdmin))return bad(403,'forbidden');
  return {status:200,context:{organizationId:org,userId:me.userId,permission,scope:'organization',master:me.master,role:role.role,canWrite:role.canWrite,canAdmin:role.canAdmin}};
 }
 return {context,authorize};
}
export const {context,authorize}=createAuthorization();
