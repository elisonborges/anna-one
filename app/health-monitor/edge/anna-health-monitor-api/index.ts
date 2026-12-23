const ORIGINS=new Set(["https://annaone.com.br","https://elisonborges.github.io"]);
const WORKER="https://anna-one-auditoria.elisonborg.workers.dev/v1/health-monitor/context";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SPECS:Record<string,[string,string,string,number]> = {
 checks:["health_monitor_checks","service_code,checked_at,healthy,latency_ms,details","checked_at.desc,id.desc",3000],
 notifications:["health_monitor_notifications","created_at,service_code,event,simulation,status","created_at.desc",1000],
 resend:["health_monitor_resend_metrics","checked_at,period_days,sent,delivered,bounced,failed,suppressed,complained","checked_at.desc",30],
 database:["health_monitor_database_metrics","source,checked_at,database_bytes,public_tables,estimated_public_rows","checked_at.desc",100],
 storage:["health_monitor_storage_metrics","checked_at,source,bucket_count,object_count,total_bytes,status","checked_at.desc",50],
 autoruns:["health_autorun_runs","state,queued_at,claimed_at,finished_at,sample_count,healthy_count,notification_result,preventive_result,error_code","queued_at.desc",10],
 processing:["health_monitor_processing_metrics","checked_at,total_runs,success_runs,failed_runs,other_runs,average_duration_seconds","checked_at.desc",1],
 preventive:["health_monitor_preventive_events","service_code,event,checked_at,mode","checked_at.desc",1000]
};
const allowedEdit=new Set(["master","institution_admin","manager","technician"]);
const allowedArchive=new Set(["master","institution_admin","manager"]);
const validURL=(raw:unknown)=>{
 if(typeof raw!=="string"||raw.length>2048)return null;
 try{const u=new URL(raw),h=u.hostname.toLowerCase();return u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&!u.hash&&h.includes(".")&&!/^\d+(\.\d+)+$/.test(h)&&/^[a-z0-9.-]+$/.test(h)&&!/(^|\.)(localhost|local|internal|test|invalid|example|onion|arpa)$/.test(h)?u.href:null}catch{return null}
};
function actorFromVerifiedJwt(auth:string){try{const p=auth.split(".")[1].replace(/-/g,"+").replace(/_/g,"/");const d=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(p+"=".repeat((4-p.length%4)%4)),c=>c.charCodeAt(0))));return UUID.test(d.sub)?d.sub.toLowerCase():null}catch{return null}}
async function smallJSON(req:Request){if(!/^application\/json(?:;|$)/i.test(req.headers.get("content-type")||"")||!req.body)throw Error("invalid_json");const reader=req.body.getReader(),chunks=[];let size=0;try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>4096){await reader.cancel();throw Error("too_large")}chunks.push(value)}const bytes=new Uint8Array(size);let pos=0;for(const c of chunks){bytes.set(c,pos);pos+=c.byteLength}const obj=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));if(!obj||typeof obj!=="object"||Array.isArray(obj))throw Error("invalid_json");return obj}finally{reader.releaseLock()}}
Deno.serve(async(req:Request)=>{
 const origin=req.headers.get("origin");const headers:Record<string,string>={"content-type":"application/json; charset=utf-8","cache-control":"no-store","vary":"Origin","x-content-type-options":"nosniff"};
 if(origin&&ORIGINS.has(origin)){headers["access-control-allow-origin"]=origin;headers["access-control-allow-methods"]="GET,POST,OPTIONS";headers["access-control-allow-headers"]="Authorization,Content-Type"}
 const reply=(data:any,status=200)=>new Response(JSON.stringify(data),{status,headers});
 if(!origin||!ORIGINS.has(origin))return reply({error:"origin_denied"},403);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(!["GET","POST"].includes(req.method))return reply({error:"method_denied"},405);
 const auth=req.headers.get("authorization")||"";
 if(auth.length>8192||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(auth))return reply({error:"unauthorized"},401);
 let context:any;
 try{const r=await fetch(WORKER,{headers:{Authorization:auth,Origin:origin},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(9000)});if(!r.ok)return reply({error:"central_authorization_denied_or_unavailable"},[401,403].includes(r.status)?401:503);context=await r.json()}catch{return reply({error:"central_unavailable"},503)}
 if(context?.authenticated!==true||typeof context.master!=="boolean"||context.scope!=="health-monitor-context-v1"||!Array.isArray(context.institutions))return reply({error:"central_invalid"},503);
 const master=context.master===true;const orgs=context.institutions.filter((x:any)=>typeof x.id==="string"&&UUID.test(x.id)&&typeof x.role==="string").map((x:any)=>({id:x.id.toLowerCase(),name:String(x.name||"").slice(0,160),role:master?"master":x.role}));
 const actor=actorFromVerifiedJwt(auth);if(!actor)return reply({error:"actor_required"},403);
 if(!master&&!orgs.length)return reply({error:"module_not_granted"},403);
 const p=new URL(req.url).searchParams,mode=p.get("mode")||"context";
 if(mode==="context")return req.method==="GET"?reply({master,institutions:orgs,actor_id:actor}):reply({error:"method_denied"},405);
 const sb=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!sb||!key)return reply({error:"storage_unavailable"},503);
 const h={apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"};
 async function rest(table:string,query:Record<string,string>,method="GET",body?:any){const u=new URL(sb+"/rest/v1/"+table);for(const [k,v] of Object.entries(query))u.searchParams.set(k,v);const r=await fetch(u,{method,headers:{...h,...(method==="GET"?{}:{Prefer:"return=representation"})},...(body?{body:JSON.stringify(body)}:{}),cache:"no-store",signal:AbortSignal.timeout(12000)});if(!r.ok)throw Error("storage_unavailable");const d=await r.json();if(!Array.isArray(d))throw Error("storage_invalid");return d}
 try{
  if(mode==="incidents"||mode==="incident_ticket_candidates"){
   if([...p.keys()].some(k=>!["mode","institution_id"].includes(k)))return reply({error:"invalid_query"},400);
   const org=(p.get("institution_id")||"").toLowerCase(),scope=orgs.find((x:any)=>x.id===org);
   if(!UUID.test(org)||!scope)return reply({error:"institution_denied"},403);
   const manage=master||["institution_admin","manager"].includes(scope.role);
   const linkAllowed=master||scope.role==="institution_admin";
   const policy=(await rest("health_incident_institution_policy",{select:"enabled,revision,changed_at",institution_id:"eq."+org,limit:"1"}))[0]||{enabled:false,revision:0};
   const rpc=async(name:string,payload:any)=>{
    const r=await fetch(sb+"/rest/v1/rpc/"+name,{method:"POST",headers:h,body:JSON.stringify(payload),cache:"no-store",signal:AbortSignal.timeout(12000)});
    if(!r.ok)throw Error("incident_storage_unavailable");return r.json();
   };
   const sdOrigin="https://anna-service-desk-api.elisonborg.workers.dev";
   async function sdGet(path:string){
    const r=await fetch(sdOrigin+path,{method:"GET",headers:{Authorization:auth,"X-Institution-Id":org,Accept:"application/json"},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(10000)});
    if([401,403,404].includes(r.status))throw Error("desk_denied");
    if(!r.ok||!/^application\/json(?:;|$)/i.test(r.headers.get("content-type")||""))throw Error("desk_unavailable");
    const reader=r.body?.getReader();if(!reader)throw Error("desk_unavailable");const chunks=[];let n=0;
    try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>262144){await reader.cancel();throw Error("desk_unavailable")}chunks.push(value)}const bytes=new Uint8Array(n);let off=0;for(const value of chunks){bytes.set(value,off);off+=value.byteLength}return JSON.parse(new TextDecoder().decode(bytes))}finally{reader.releaseLock()}
   }
   async function deskSession(){const x=await sdGet("/v1/session");if(!UUID.test(x?.membership?.id||"")||String(x.membership.institution_id).toLowerCase()!==org)throw Error("desk_denied")}
   function ticket(x:any){const id=typeof x?.id==="string"?x.id.toLowerCase():"",number=String(x?.ticket_number??"").trim();if(!UUID.test(id)||!number||number.length>100||!["open","analysis","in_progress","pending","resolved","closed","rejected","canceled"].includes(x.status))throw Error("desk_unavailable");return {id,number,status:x.status}}
   const deskError=(e:any)=>reply({error:e?.message==="desk_denied"?"service_desk_access_required":"service_desk_unavailable"},e?.message==="desk_denied"?403:503);
   if(mode==="incident_ticket_candidates"){
    if(req.method!=="GET")return reply({error:"method_denied"},405);
    if(!linkAllowed||policy.enabled!==true)return reply({error:"role_denied"},403);
    try{await deskSession();const d=await sdGet("/v1/tickets?limit=100");if(!Array.isArray(d?.tickets)||d.tickets.length>100)throw Error("desk_unavailable");const items=d.tickets.map(ticket);if(new Set(items.map((x:any)=>x.id)).size!==items.length)throw Error("desk_unavailable");return reply({data:items})}catch(e){return deskError(e)}
   }
   if(req.method==="GET"){
    const data=await rpc("health_incident_list_v1",{p_org:org});if(!Array.isArray(data)||data.length>100)throw Error("incident_storage_unavailable");
    return reply({policy,data:data.map((x:any)=>({...x,has_ticket:!!x.ticket_id,...(!master?{ticket_id:null,ticket_number:null}:{} )})),can_manage:manage,can_link:linkAllowed,can_release:master});
   }
   if(!manage)return reply({error:"role_denied"},403);
   let b:any;try{b=await smallJSON(req)}catch{return reply({error:"invalid_body"},400)}
   const exact=(keys:string[])=>keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k));
   const int=(n:any,min:number,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
   let result:any;
   if(b.action==="policy"&&exact(["action","enabled","revision"])&&typeof b.enabled==="boolean"&&int(b.revision,0,2147483646)){
    if(!master)return reply({error:"master_required"},403);
    result=await rpc("health_incident_policy_v1",{p_org:org,p_revision:b.revision,p_enabled:b.enabled,p_actor:actor});
   }else if(b.action==="open"&&exact(["action","service_code"])&&typeof b.service_code==="string"&&/^[a-z0-9_]{1,80}$/.test(b.service_code)){
    if(policy.enabled!==true)return reply({error:"incident_disabled"},403);
    result=await rpc("health_incident_open_v1",{p_org:org,p_code:b.service_code,p_actor:actor});
   }else if(b.action==="link"&&exact(["action","incident_id","ticket_id"])&&int(b.incident_id,1)&&typeof b.ticket_id==="string"&&UUID.test(b.ticket_id)){
    if(!linkAllowed||policy.enabled!==true)return reply({error:"role_denied"},403);
    const rows=await rest("health_incident_bridge",{select:"id",id:"eq."+b.incident_id,institution_id:"eq."+org,limit:"1"});if(!rows.length)return reply({error:"incident_not_found"},404);
    let t;try{await deskSession();t=ticket((await sdGet("/v1/tickets/"+b.ticket_id.toLowerCase())).ticket);if(t.id!==b.ticket_id.toLowerCase())throw Error("desk_denied")}catch(e){return deskError(e)}
    result=await rpc("health_incident_link_v1",{p_org:org,p_id:b.incident_id,p_ticket:t.id,p_number:t.number,p_actor:actor});
   }else return reply({error:"invalid_incident"},400);
   if(result?.status==="denied")return reply({error:"incident_denied"},403);
   if(result?.status==="not_found")return reply({error:"incident_not_found"},404);
   if(["conflict","not_confirmed"].includes(result?.status))return reply({error:result.status==="conflict"?"incident_conflict":"failure_not_confirmed"},409);
   if(!["created","existing","linked","updated","unchanged"].includes(result?.status))return reply({error:"invalid_incident"},400);
   return reply(result);
  }
  if(mode==="institution_watch"||mode==="institution_watch_audit"){
   if([...p.keys()].some(k=>!["mode","institution_id"].includes(k)))return reply({error:"invalid_query"},400);
   const org=(p.get("institution_id")||"").toLowerCase(),scope=orgs.find((x:any)=>x.id===org);
   if(!UUID.test(org)||!scope)return reply({error:"institution_denied"},403);
   const admin=master||["institution_admin","manager"].includes(scope.role);
   if(mode==="institution_watch_audit"){
    if(req.method!=="GET")return reply({error:"method_denied"},405);
    if(!admin)return reply({error:"role_denied"},403);
    const data=await rest("health_institution_watch_audit",{select:"service_code,revision,action,actor_id,actor_role,changed_at",institution_id:"eq."+org,order:"changed_at.desc,id.desc",limit:"100"});
    return reply({data});
   }
   if(req.method==="GET"){
    const r=await fetch(sb+"/rest/v1/rpc/health_institution_watch_state_v1",{method:"POST",headers:h,body:JSON.stringify({p_org:org,p_include_unreleased:master}),cache:"no-store",signal:AbortSignal.timeout(12000)});
    if(!r.ok)throw Error("watch_unavailable");const data=await r.json();if(!Array.isArray(data)||data.length>100)throw Error("watch_invalid");
    return reply({data,can_manage:admin,can_release:master,scope:"public_probe_projection"});
   }
   if(!admin)return reply({error:"role_denied"},403);
   let b:any;try{b=await smallJSON(req)}catch{return reply({error:"invalid_body"},400)}
   const fields=["service_code","revision","action"];
   if(Object.keys(b).length!==fields.length||!fields.every(k=>Object.hasOwn(b,k))||typeof b.service_code!=="string"||!/^[a-z0-9_]{1,80}$/.test(b.service_code)||!Number.isInteger(b.revision)||b.revision<0||b.revision>2147483646||!["release","revoke","pause","resume"].includes(b.action))return reply({error:"invalid_watch"},400);
   if(["release","revoke"].includes(b.action)&&!master)return reply({error:"master_required"},403);
   const r=await fetch(sb+"/rest/v1/rpc/health_institution_watch_update_v1",{method:"POST",headers:h,body:JSON.stringify({p_org:org,p_code:b.service_code,p_revision:b.revision,p_action:b.action,p_actor:actor,p_role:scope.role}),cache:"no-store",signal:AbortSignal.timeout(12000)});
   if(!r.ok)throw Error("watch_unavailable");const result=await r.json();
   if(result?.status==="conflict")return reply({error:"watch_conflict"},409);
   if(result?.status==="not_found")return reply({error:"watch_not_found"},404);
   if(result?.status==="denied")return reply({error:"watch_denied"},403);
   if(!["updated","unchanged"].includes(result?.status))return reply({error:"invalid_watch"},400);
   return reply(result);
  }
  if(mode==="alerts"){
   if(!master)return reply({error:"master_required"},403);
   if([...p.keys()].some(k=>k!=="mode"))return reply({error:"invalid_query"},400);
   if(req.method==="GET"){
    const r=await fetch(sb+"/rest/v1/rpc/health_monitor_alert_state_v1",{method:"POST",headers:h,body:"{}",cache:"no-store",signal:AbortSignal.timeout(12000)});
    if(!r.ok)throw Error("alerts_unavailable");const data=await r.json();
    if(!Array.isArray(data)||data.length>100)throw Error("alerts_invalid");
    return reply({data,channel:"internal_panel_only"});
   }
   let b:any;try{b=await smallJSON(req)}catch{return reply({error:"invalid_body"},400)}
   const fields=["service_code","revision","enabled","consecutive_required","stale_minutes","latency_limit_ms"];
   const range=(v:any,min:number,max:number)=>Number.isInteger(v)&&v>=min&&v<=max;
   if(Object.keys(b).length!==fields.length||!fields.every(k=>Object.hasOwn(b,k))||typeof b.service_code!=="string"||!/^[a-z0-9_]{1,80}$/.test(b.service_code)||!range(b.revision,1,2147483646)||typeof b.enabled!=="boolean"||!range(b.consecutive_required,2,5)||!range(b.stale_minutes,60,720)||!range(b.latency_limit_ms,500,60000))return reply({error:"invalid_policy"},400);
   const r=await fetch(sb+"/rest/v1/rpc/health_monitor_alert_policy_update_v1",{method:"POST",headers:h,body:JSON.stringify({p_code:b.service_code,p_revision:b.revision,p_enabled:b.enabled,p_required:b.consecutive_required,p_stale:b.stale_minutes,p_latency:b.latency_limit_ms,p_actor:actor}),cache:"no-store",signal:AbortSignal.timeout(12000)});
   if(!r.ok)throw Error("policy_unavailable");const result=await r.json();
   if(result?.status==="conflict")return reply({error:"policy_conflict"},409);
   if(result?.status==="not_found")return reply({error:"policy_not_found"},404);
   if(!["updated","unchanged"].includes(result?.status))return reply({error:"invalid_policy"},400);
   return reply(result);
  }
  if(mode==="alert_audit"){
   if(!master)return reply({error:"master_required"},403);
   if(req.method!=="GET")return reply({error:"method_denied"},405);
   if([...p.keys()].some(k=>k!=="mode"))return reply({error:"invalid_query"},400);
   return reply({data:await rest("health_monitor_alert_policy_audit",{select:"service_code,revision,actor_id,changed_at,prior,current",order:"changed_at.desc,id.desc",limit:"100"})});
  }
  if(mode==="summary"){
   if(req.method!=="GET")return reply({error:"method_denied"},405);
   if(!master)return reply({error:"master_required"},403);
   const days=Number(p.get("days")||7);
   if(![1,7,30].includes(days)||[...p.keys()].some(x=>!["mode","days"].includes(x)))return reply({error:"invalid_period"},400);
   const r=await fetch(sb+"/rest/v1/rpc/health_monitor_summary_v1",{method:"POST",headers:h,body:JSON.stringify({p_days:days}),cache:"no-store",signal:AbortSignal.timeout(15000)});
   if(!r.ok)throw Error("summary_unavailable");
   const rows=await r.json();if(!Array.isArray(rows))throw Error("summary_invalid");
   return reply({data:rows.slice(0,500),days,service_limit:500,truncated:rows.length>500,source:"exact_stored_samples"});
  }
  if(Object.hasOwn(SPECS,mode)){
   if(req.method!=="GET")return reply({error:"method_denied"},405);
   if(!master)return reply({error:"master_required"},403);
   if([...p.keys()].some(x=>!["mode","limit","source"].includes(x))||(p.has("source")&&(mode!=="storage"||p.get("source")!=="labpc_projetos_escolares")))return reply({error:"invalid_query"},400);
   const [table,select,order,max]=SPECS[mode];const limit=Number(p.get("limit")||max);
   if(!Number.isInteger(limit)||limit<1||limit>max)return reply({error:"invalid_limit"},400);
   const data=[];
   // Supabase REST returns at most 1,000 rows per request; explicit pagination.
   for(let offset=0;offset<limit;offset+=1000){const n=Math.min(1000,limit-offset);const rows=await rest(table,{select,order,limit:String(n),offset:String(offset),...(p.has("source")?{source:"eq.labpc_projetos_escolares"}:{})});data.push(...rows);if(rows.length<n)break}
   return reply({data})
  }
  if(mode!=="monitors")return reply({error:"invalid_mode"},400);
  const org=(p.get("institution_id")||"").toLowerCase();const scope=orgs.find((x:any)=>x.id===org);
  if(!UUID.test(org)||!scope)return reply({error:"institution_denied"},403);
  const fields="id,name,target_url,enabled,central_institution_id,created_at,archived_at";
  const filters={central_institution_id:"eq."+org,archived_at:"is.null"};
  if(req.method==="GET")return reply({data:await rest("health_client_monitors",{select:fields,...filters,order:"created_at.desc",limit:"200"})});
  let body:any;try{body=await smallJSON(req)}catch{return reply({error:"invalid_body"},400)}
  if(!["create","edit","archive"].includes(body.action))return reply({error:"invalid_action"},400);
  const archive=body.action==="archive",create=body.action==="create";
  if(!(archive?allowedArchive:allowedEdit).has(scope.role))return reply({error:"role_denied"},403);
  const expected=create?["action","name","target_url"]:archive?["action","id"]:["action","id","name","target_url"];
  if(Object.keys(body).length!==expected.length||!expected.every(x=>Object.hasOwn(body,x))||(!create&&(typeof body.id!=="string"||!UUID.test(body.id))))return reply({error:"invalid_fields"},400);
  const target=archive?null:validURL(body.target_url),name=typeof body.name==="string"?body.name.trim():"";
  if(!archive&&(!target||name.length<2||name.length>160))return reply({error:"invalid_monitor"},400);
  const rows=create?await rest("health_client_monitors",{select:fields},"POST",{institution_id:null,central_institution_id:org,name,target_url:target,monitor_type:"https",enabled:false,changed_by:actor}):await rest("health_client_monitors",{select:fields,...filters,id:"eq."+body.id.toLowerCase()},"PATCH",archive?{archived_at:new Date().toISOString(),changed_by:actor}:{name,target_url:target,enabled:false,changed_by:actor});
  if(!rows.length)return reply({error:"monitor_not_found_or_archived"},404);return reply({data:rows},create?201:200)
 }catch{return reply({error:"storage_unavailable"},503)}
});
