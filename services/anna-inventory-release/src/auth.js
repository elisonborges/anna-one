// Central Portal identity; no local accounts or client-supplied role/actor.
// Master is established by the existing verified Portal context and active organization list.
// For other profiles require a fresh, explicit Inventory authorization from the authority.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad=(status,error)=>({status,error});
function tokenOf(request){const t=request.headers.get('Authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];return t&&t.length<=8192?t:null;}
async function central(env,token,path,body){
 if(!env?.AUTHORITY||typeof env.AUTHORITY.fetch!=='function')return bad(503,'authority_not_configured');
 try{
  const r=await env.AUTHORITY.fetch(new Request('https://authority.internal'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}));
  if(r.status===401)return bad(401,'invalid_session');
  if(r.status===403)return bad(403,'forbidden');
  if(!r.ok)return bad(503,'authority_unavailable');
  return {status:200,data:await r.json()};
 }catch{return bad(503,'authority_unavailable');}
}
async function identity(env,token){
 // Existing live Portal endpoint verifies JWT, e-mail confirmation and account not banned.
 // Flow entitlements are never used; only stable verified identity and Master flag.
 const x=await central(env,token,'/v1/flow/context');
 if(x.status!==200)return x;
 const d=x.data;
 if(d.authenticated!==true||d.scope!=='flow-context-v1'||!uuid.test(d.user_id??'')||typeof d.master!=='boolean')return bad(403,'forbidden');
 return {status:200,userId:d.user_id.toLowerCase(),master:d.master};
}
async function masterOrganizations(env,token){
 const x=await central(env,token,'/v1/admin/institutions');
 if(x.status!==200)return x;
 if(!Array.isArray(x.data.items))return bad(503,'authority_unavailable');
 return {status:200,items:x.data.items.filter(o=>o.status==='active'&&uuid.test(o.id)&&typeof o.name==='string').map(o=>({id:o.id.toLowerCase(),name:o.name,role:'master',canWrite:true}))};
}
async function explicitDecision(env,token,userId,organizationId,permission){
 const x=await central(env,token,'/v1/inventory/authorize',{organizationId,permission});
 if(x.status!==200)return x;
 const d=x.data;
 if(d.authorized!==true||d.organizationId!==organizationId||d.permission!==permission||d.userId?.toLowerCase()!==userId||d.scope!=='organization')return bad(403,'forbidden');
 return {status:200};
}
export async function context(request,env){
 const token=tokenOf(request);if(!token)return bad(401,'authentication_required');
 const me=await identity(env,token);if(me.status!==200)return me;
 if(me.master){
   const list=await masterOrganizations(env,token);if(list.status!==200)return list;
   return {status:200,context:{userId:me.userId,master:true,organizations:list.items}};
 }
 const memberships=await central(env,token,'/v1/institution/me');
 if(memberships.status!==200)return memberships;
 if(!Array.isArray(memberships.data.institutions))return bad(503,'authority_unavailable');
 const items=[];let unavailable=false;
 // Exact per-institution decision, never the aggregated module codes in institution/me.
 for(const o of memberships.data.institutions.slice(0,50)){
   if(!uuid.test(o.id)||typeof o.name!=='string')continue;
   const org=o.id.toLowerCase(),r=await explicitDecision(env,token,me.userId,org,'inventory.read');
   if(r.status===503){unavailable=true;continue;}if(r.status===401)return r;if(r.status!==200)continue;
   const w=await explicitDecision(env,token,me.userId,org,'inventory.write');
   items.push({id:org,name:o.name,role:o.role,canWrite:w.status===200});
 }
 return {status:200,context:{userId:me.userId,master:false,organizations:items,authorityPending:unavailable}};
}
export async function authorize(request,env,permission){
 const token=tokenOf(request);if(!token)return bad(401,'authentication_required');
 const org=request.headers.get('X-Organization-Id')?.toLowerCase();if(!org||!uuid.test(org))return bad(400,'organization_required');
 if(!['inventory.read','inventory.write'].includes(permission))return bad(403,'forbidden');
 const me=await identity(env,token);if(me.status!==200)return me;
 if(me.master){
   const list=await masterOrganizations(env,token);if(list.status!==200)return list;
   if(!list.items.some(o=>o.id===org))return bad(403,'forbidden');
 }else{
   const d=await explicitDecision(env,token,me.userId,org,permission);if(d.status!==200)return d;
 }
 return {status:200,context:{organizationId:org,userId:me.userId,permission,scope:'organization',master:me.master}};
}
