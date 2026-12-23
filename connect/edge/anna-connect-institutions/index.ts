import postgres from "npm:postgres@3.4.7";
const ORIGINS=new Set(["https://annaone.com.br","https://elisonborges.github.io"]);
const WORKER="https://anna-one-auditoria.elisonborg.workers.dev";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function headers(origin:string|null){const h:Record<string,string>={"content-type":"application/json; charset=utf-8","cache-control":"no-store","vary":"Origin","x-content-type-options":"nosniff"};if(origin!==null&&ORIGINS.has(origin)){h["access-control-allow-origin"]=origin;h["access-control-allow-methods"]="GET,POST,OPTIONS";h["access-control-allow-headers"]="Authorization,Content-Type"}return h}

// O sub só é usado depois da validação criptográfica e autorização Master pelo Worker central.
function actorFromVerifiedToken(auth:string):string|null{
 try{const part=auth.slice(7).split(".")[1];const padded=part.replace(/-/g,"+").replace(/_/g,"/")+"=".repeat((4-part.length%4)%4);
 const data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Uint8Array.from(atob(padded),c=>c.charCodeAt(0))));
 return typeof data.sub==="string"&&UUID.test(data.sub)?data.sub.toLowerCase():null;
 }catch{return null}
}
async function boundedJson(req:Request,max:number):Promise<{data?:any,error?:string,status?:number}>{
 if(!/^application\/json(?:\s*;|\s*$)/i.test(req.headers.get("content-type")||""))return {error:"json_required",status:415};
 const length=req.headers.get("content-length");if(length!==null&&(!/^\d+$/.test(length)||Number(length)>max))return {error:"request_too_large",status:413};
 if(!req.body)return {error:"invalid_json",status:400};
 const reader=req.body.getReader();let size=0;const parts:Uint8Array[]=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel().catch(()=>{});return {error:"request_too_large",status:413}}parts.push(value)}
 const raw=new Uint8Array(size);let offset=0;for(const part of parts){raw.set(part,offset);offset+=part.byteLength}
 const data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw));if(!data||typeof data!=="object"||Array.isArray(data))return {error:"invalid_json",status:400};return {data};
 }catch{return {error:"invalid_json",status:400}}finally{reader.releaseLock()}
}
const exactKeys=(data:any,keys:string[])=>Object.keys(data).length===keys.length&&keys.every(k=>Object.hasOwn(data,k));


const GOVERNANCE_CODES=["agenda-correspondence","agenda-display","classroom-display","reception-flow","reception-display","inventory-service-desk"];
const governanceModes=new Set(["governance_master","governance_context","governance_institution","governance_native_master","governance_native_institution","governance_review_master"]);

const NATIVE_CODES=["agenda-display","classroom-display","reception-flow","reception-display"];
function nativeSpec(code:string,org:string):{read:string,write:string,method:string,headers:Record<string,string>,kind:string}|null{
 if(code==="agenda-display"){const url=WORKER+"/v1/agenda/display?institution_id="+encodeURIComponent(org);return {read:url,write:url,method:"PUT",headers:{},kind:"agenda"}}
 if(["classroom-display","reception-flow","reception-display"].includes(code)){
  const base=WORKER+"/v1/connect/native-policy";
  return {read:base+"?institution_id="+encodeURIComponent(org)+"&contract="+encodeURIComponent(code),write:base,method:"POST",headers:{},kind:"central"}
 }
 return null
}
const validRevision=(x:unknown)=>typeof x==="string"&&/^\d{1,16}$/.test(x);
function nativeProjection(code:string,data:any){
 if(code!=="agenda-display"){
  if(!data||data.contract_code!==code||data.state!=="observed"||typeof data.enabled!=="boolean"||typeof data.available!=="boolean"||typeof data.can_change!=="boolean"||typeof data.can_enable!=="boolean"||(code.startsWith("reception-")?!validRevision(data.revision):data.revision!==null))return null;
  return {contract_code:code,state:"observed",enabled:data.enabled,available:data.available,revision:data.revision,can_change:data.can_change,can_enable:data.can_enable}
 }
 if(!data||typeof data.master!=="boolean"||typeof data.enabled!=="boolean"||typeof data.agenda_enabled!=="boolean")return null;
 return {contract_code:code,state:"observed",enabled:data.enabled,available:data.enabled&&data.agenda_enabled,revision:null,can_change:data.master,can_enable:data.master&&data.agenda_enabled}
}
async function nativeRead(code:string,org:string,auth:string,origin:string):Promise<any>{
 const spec=nativeSpec(code,org);
 if(!spec)return {contract_code:code,state:"external_control"};
 try{
  const r=await fetch(spec.read,{headers:{Authorization:auth,Origin:origin,...spec.headers},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(14000)});
  if(!r.ok)return {contract_code:code,state:[401,403].includes(r.status)?"not_authorized":"unavailable"};
  return nativeProjection(code,await r.json())||{contract_code:code,state:"unavailable"}
 }catch{return {contract_code:code,state:"unavailable"}}
}

async function reconcileNative(req:Request,origin:string,auth:string,actor:string,master:boolean,valid:Map<string,{id:string,name:string}>,read:(table:string,query:Record<string,string>)=>Promise<any[]>,sb:string,h:Record<string,string>,reply:(data:unknown,status?:number)=>Response){
 if(req.method!=="POST")return reply({error:"method_denied"},405);
 if(!master)return reply({error:"master_required"},403);
 const p=await boundedJson(req,2048);if(p.error)return reply({error:p.error},p.status??400);const body=p.data;
 if(!exactKeys(body,["institution_id","operation_id","review_id"])||[body.institution_id,body.operation_id,body.review_id].some(x=>typeof x!=="string"||!UUID.test(x)))return reply({error:"invalid_review"},400);
 const org=body.institution_id.toLowerCase(),operation=body.operation_id.toLowerCase(),review=body.review_id.toLowerCase();
 if(!valid.has(org))return reply({error:"institution_denied"},403);
 try{
  const commands=await read("connect_native_commands",{select:"operation_id,contract_code,status,created_at",operation_id:"eq."+operation,institution_id:"eq."+org,limit:"1"});
  const c=commands[0];if(!c||!NATIVE_CODES.includes(c.contract_code))return reply({error:"command_not_found"},404);
  const prior=await read("connect_native_command_reviews",{select:"review_id,operation_id,institution_id,actor_id,outcome,observed_enabled,event_id",review_id:"eq."+review,limit:"1"});
  if(prior.length){const priorRow=prior[0];if(priorRow.operation_id!==operation||priorRow.institution_id!==org||priorRow.actor_id!==actor)return reply({error:"review_conflict"},409);return reply({ok:true,result:{review_id:review,outcome:priorRow.outcome,observed_enabled:priorRow.observed_enabled,event_id:priorRow.event_id,replayed:true}})}
  if(!["uncertain","rejected","pending"].includes(c.status)||(c.status==="pending"&&(!Number.isFinite(Date.parse(c.created_at))||Date.now()-Date.parse(c.created_at)<180000)))return reply({error:"command_not_reviewable"},409);
  // GET only: never repeat or recover by issuing the original mutation.
  const current=await nativeRead(c.contract_code,org,auth,origin);
  const observed=current.state==="observed"&&typeof current.enabled==="boolean"?current.enabled:null;
  const result=await fetch(sb+"/rest/v1/rpc/connect_native_reconcile_v1",{method:"POST",headers:h,signal:AbortSignal.timeout(10000),body:JSON.stringify({p_operation:operation,p_review:review,p_institution:org,p_actor:actor,p_observed:observed})});
  const data=await result.json().catch(()=>null);
  if(!result.ok){const msg=data?.message;if(msg==="command_not_found")return reply({error:msg},404);if(["command_not_reviewable","review_conflict"].includes(msg)||result.status===409)return reply({error:"review_conflict_or_not_ready"},409);return reply({error:"review_unavailable"},503)}
  return reply({ok:true,result:data,read_only_native:true})
 }catch{return reply({error:"review_unavailable"},503)}
}

async function nativeGovernance(req:Request,origin:string,auth:string,actor:string,master:boolean,valid:Map<string,{id:string,name:string}>,read:(table:string,query:Record<string,string>)=>Promise<any[]>,sb:string,h:Record<string,string>,reply:(data:unknown,status?:number)=>Response){
 const params=new URL(req.url).searchParams;
 let body:any=null;
 if(req.method==="POST"){
  if(!master)return reply({error:"master_required"},403);
  const p=await boundedJson(req,2048);if(p.error)return reply({error:p.error},p.status??400);body=p.data;
  if(!exactKeys(body,["institution_id","contract","operation_id","enabled","expected_enabled","expected_revision"])||typeof body.contract!=="string"||!NATIVE_CODES.includes(body.contract)||typeof body.operation_id!=="string"||!UUID.test(body.operation_id)||typeof body.institution_id!=="string"||!UUID.test(body.institution_id)||typeof body.enabled!=="boolean"||typeof body.expected_enabled!=="boolean"||(body.contract.startsWith("reception-")?!validRevision(body.expected_revision):body.expected_revision!==null))return reply({error:"invalid_native_command"},400)
 }
 const org=String(req.method==="POST"?body.institution_id:params.get("institution_id")||"").toLowerCase();
 if(!UUID.test(org)||!valid.has(org))return reply({error:"institution_denied"},403);
 try{
  if(req.method==="GET"){
   let contracts=GOVERNANCE_CODES;
   if(!master){const allowed=await read("connect_governance_policies",{select:"contract_code",institution_id:"eq."+org,allowed:"eq.true",limit:"6"});contracts=GOVERNANCE_CODES.filter(c=>allowed.some((x:any)=>x.contract_code===c));if(!contracts.length)return reply({error:"grant_required"},403)}
   const tasks=contracts.map(async code=>{
    if(code==="agenda-correspondence"){try{const rows=await read("connect_institution_links",{select:"id",core_institution_id:"eq."+org,limit:"1"});return {contract_code:code,state:rows.length?"linked":"unlinked",can_change:false}}catch{return {contract_code:code,state:"unavailable"}}}
    if(code==="inventory-service-desk")return {contract_code:code,state:"unit_control",can_change:false};
    const d=await nativeRead(code,org,auth,origin);return {...d,can_change:master&&d.can_change===true,can_enable:master&&d.can_enable===true}
   });
   const rows=await Promise.all(tasks);
   let recent:any[]=[];let review_history_limited=false;if(master){try{recent=await read("connect_native_commands",{select:"operation_id,contract_code,requested_enabled,status,observed_enabled,created_at,finished_at",institution_id:"eq."+org,order:"created_at.desc",limit:"20"});
    const ids=recent.map(x=>x.operation_id).filter(x=>typeof x==="string"&&UUID.test(x));
    if(ids.length){const reviews=await read("connect_native_command_reviews",{select:"review_id,operation_id,outcome,observed_enabled,event_id,reviewed_at",institution_id:"eq."+org,operation_id:"in.("+ids.join(",")+")",order:"reviewed_at.desc,review_id.desc",limit:"200"});
     review_history_limited=reviews.length===200;recent=recent.map(x=>({...x,latest_review:reviews.find(y=>y.operation_id===x.operation_id)||null,reviewable:["uncertain","rejected"].includes(x.status)||(x.status==="pending"&&Number.isFinite(Date.parse(x.created_at))&&Date.now()-Date.parse(x.created_at)>=180000)}))
    }
   }catch{/* Source status is still shown; never infer a review. */}}
   return reply({institution:valid.get(org),rows,recent,checked_at:new Date().toISOString(),source:"native_controls",review_history_limited})
  }
  const query={select:"operation_id,institution_id,contract_code,actor_id,requested_enabled,expected_enabled,expected_revision,status,observed_enabled",operation_id:"eq."+body.operation_id,limit:"1"};
  const existing=await read("connect_native_commands",query);
  const replay=(row:any)=>{
   if(row.institution_id!==org||row.contract_code!==body.contract||row.actor_id!==actor||row.requested_enabled!==body.enabled||row.expected_enabled!==body.expected_enabled||row.expected_revision!==body.expected_revision)return reply({error:"operation_conflict"},409);
   return reply({status:row.status,observed_enabled:row.observed_enabled,replayed:true,operation_id:body.operation_id},row.status==="confirmed"?200:409)
  };
  if(existing.length)return replay(existing[0]);
  const current=await nativeRead(body.contract,org,auth,origin);
  if(current.state!=="observed"||current.can_change!==true)return reply({error:"native_permission_or_source_unavailable"},403);
  if(current.enabled!==body.expected_enabled||current.revision!==body.expected_revision)return reply({error:"native_state_conflict"},409);
  if(current.enabled===body.enabled)return reply({status:"unchanged",observed_enabled:current.enabled});
  if(body.enabled&&current.can_enable!==true)return reply({error:"native_prerequisite_required"},409);
  const url=sb+"/rest/v1/connect_native_commands";
  const insert=await fetch(url,{method:"POST",headers:{...h,Prefer:"return=minimal"},signal:AbortSignal.timeout(8000),body:JSON.stringify({operation_id:body.operation_id,institution_id:org,contract_code:body.contract,actor_id:actor,requested_enabled:body.enabled,expected_enabled:body.expected_enabled,expected_revision:body.expected_revision})});
  if(!insert.ok){if(insert.status===409){const replayRows=await read("connect_native_commands",query);if(replayRows.length)return replay(replayRows[0])}return reply({error:"audit_reservation_unavailable"},503)}
  const spec=nativeSpec(body.contract,org)!;
  let nativeHttp:null|number=null,observed:boolean|null=null,status="uncertain";
  try{
   const payload=spec.kind==="central"?{institution_id:org,contract:body.contract,enabled:body.enabled,expected_enabled:body.expected_enabled,expected_revision:body.expected_revision}:{enabled:body.enabled};
   const result=await fetch(spec.write,{method:spec.method,headers:{Authorization:auth,Origin:origin,"Content-Type":"application/json",...spec.headers},body:JSON.stringify(payload),cache:"no-store",redirect:"error",signal:AbortSignal.timeout(14000)});
   nativeHttp=result.status;
   if(result.ok){const after=await nativeRead(body.contract,org,auth,origin);if(after.state==="observed"){observed=after.enabled??null;if(observed===body.enabled)status="confirmed"}}
   else if([400,401,403,404,409,415,422].includes(result.status))status="rejected";
  }catch{/* Do not retry a possibly completed native mutation. */}
  const finish=new URL(url);finish.searchParams.set("operation_id","eq."+body.operation_id);finish.searchParams.set("status","eq.pending");
  let recorded=false;try{const r=await fetch(finish,{method:"PATCH",headers:{...h,Prefer:"return=minimal"},signal:AbortSignal.timeout(8000),body:JSON.stringify({status,observed_enabled:observed,native_http:nativeHttp,finished_at:new Date().toISOString()})});recorded=r.ok}catch{}
  return reply({status,observed_enabled:observed,operation_id:body.operation_id,audit_recorded:recorded},status==="confirmed"?200:409)
 }catch{return reply({error:"native_source_unavailable"},503)}
}

async function governance(req:Request,origin:string,auth:string,mode:string,reply:(data:unknown,status?:number)=>Response){
 const actor=actorFromVerifiedToken(auth);
 const params=new URL(req.url).searchParams;
 const master=mode==="governance_master"||mode==="governance_native_master"||mode==="governance_review_master";
 if(mode==="governance_context"&&req.method!=="GET")return reply({error:"method_denied"},405);
 let institutions:Array<{id:string,name:string}>=[];
 try{
  if(master){
   const check=await fetch(WORKER+"/v1/admin/authorize",{headers:{Authorization:auth,Origin:origin},cache:"no-store",signal:AbortSignal.timeout(9000)});
   if(!check.ok)return reply({error:"authorization_denied_or_unavailable"},[401,403].includes(check.status)?403:503);
   if((await check.json())?.admin_authorized!==true)return reply({error:"forbidden"},403);
   const orgs=await fetch(WORKER+"/v1/admin/institutions",{headers:{Authorization:auth,Origin:origin},cache:"no-store",signal:AbortSignal.timeout(9000)});
   if(!orgs.ok)return reply({error:"institutions_unavailable"},[401,403].includes(orgs.status)?403:503);
   const raw=await orgs.json();if(!Array.isArray(raw?.items))return reply({error:"institutions_invalid"},503);
   institutions=raw.items.filter((x:any)=>typeof x.id==="string"&&UUID.test(x.id)).map((x:any)=>({id:x.id.toLowerCase(),name:String(x.name||"").slice(0,160)}))
  }else{
   const check=await fetch(WORKER+"/v1/institution/me",{headers:{Authorization:auth,Origin:origin},cache:"no-store",signal:AbortSignal.timeout(9000)});
   if(!check.ok)return reply({error:"authorization_denied_or_unavailable"},[401,403].includes(check.status)?403:503);
   const access=await check.json();
   if(access?.authorized!==true||!Array.isArray(access.institutions))return reply({error:"forbidden"},403);
   // A lista combinada de módulos nunca é usada para inferir vínculo institucional.
   institutions=access.institutions.filter((x:any)=>x.role==="institution_admin"&&typeof x.id==="string"&&UUID.test(x.id)&&x.active!==false&&(!x.status||x.status==="active")).map((x:any)=>({id:x.id.toLowerCase(),name:String(x.name||"").slice(0,160)}))
  }
 }catch{return reply({error:"authorization_unavailable"},503)}
 if(!actor)return reply({error:"actor_required"},403);
 const valid=new Map(institutions.map(x=>[x.id,x]));
 institutions=[...valid.values()].slice(0,200);
 if(mode==="governance_context"&&!institutions.length)return reply({authorized:false,institutions:[]});
 const sb=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!sb||!key)return reply({error:"governance_storage_unavailable"},503);
 const h={apikey:key,Authorization:"Bearer "+key,"content-type":"application/json"};
 const read=async(table:string,query:Record<string,string>)=>{
  const url=new URL(sb+"/rest/v1/"+table);for(const [k,v] of Object.entries(query))url.searchParams.set(k,v);
  const r=await fetch(url,{headers:h,cache:"no-store",signal:AbortSignal.timeout(8500)});
  if(!r.ok)throw Error("source_unavailable");const data=await r.json();if(!Array.isArray(data))throw Error("source_invalid");return data;
 };
 if(mode==="governance_review_master")return reconcileNative(req,origin,auth,actor,master,valid,read,sb,h,reply);
 if(mode.startsWith("governance_native_"))return nativeGovernance(req,origin,auth,actor,master,valid,read,sb,h,reply);
 const defaultRows=()=>GOVERNANCE_CODES.map(contract_code=>({contract_code,allowed:false,request_state:"none",revision:0,changed_at:null}));
 const fields="contract_code,allowed,request_state,revision,changed_at";
 try{
  if(mode==="governance_context"){
   const grants=await read("connect_governance_policies",{select:"institution_id",institution_id:"in.("+institutions.map(x=>x.id).join(",")+")",allowed:"eq.true",limit:"1200"});
   const allowed=new Set(grants.map((x:any)=>x.institution_id));const items=institutions.filter(x=>allowed.has(x.id));
   return reply({authorized:items.length>0,institutions:items})
  }
  if(master&&req.method==="GET"&&!params.has("institution_id"))return reply({institutions,contracts:GOVERNANCE_CODES});
  let body:any=null;
  if(req.method==="POST"){const p=await boundedJson(req,2048);if(p.error)return reply({error:p.error},p.status??400);body=p.data;
   if(!exactKeys(body,["institution_id","contract","action","expected_revision"])||typeof body.institution_id!=="string"||typeof body.contract!=="string"||!GOVERNANCE_CODES.includes(body.contract)||!Number.isInteger(body.expected_revision)||body.expected_revision<0||body.expected_revision>=2147483647||typeof body.action!=="string")return reply({error:"invalid_governance"},400);
   const actions=master?["grant","revoke","review"]:["request_activation","request_pause","withdraw"];
   if(!actions.includes(body.action))return reply({error:"forbidden_action"},403)
  }
  const institution=String(req.method==="POST"?body.institution_id:params.get("institution_id")||"").toLowerCase();
  if(!UUID.test(institution)||!valid.has(institution))return reply({error:"institution_denied"},403);
  if(req.method==="GET"){
   const rows=await read("connect_governance_policies",{select:fields,institution_id:"eq."+institution,limit:"6"});
   const selected=defaultRows().map(x=>rows.find((y:any)=>y.contract_code===x.contract_code)||x);
   const active=selected.filter((x:any)=>x.allowed===true);
   if(!master&&!active.length)return reply({error:"grant_required"},403);
   const historyQuery:Record<string,string>={select:"contract_code,revision,action,actor_role,allowed,request_state,changed_at"+(master?",actor_id":""),institution_id:"eq."+institution,order:"changed_at.desc,id.desc",limit:"50"};
   if(!master)historyQuery.contract_code="in.("+active.map((x:any)=>x.contract_code).join(",")+")";
   const history=await read("connect_governance_history",historyQuery);
   return reply({institution:valid.get(institution),rows:master?selected:active,history,native_activation:false})
  }
  const r=await fetch(sb+"/rest/v1/rpc/connect_governance_change_v1",{method:"POST",headers:h,signal:AbortSignal.timeout(8500),body:JSON.stringify({p_institution:institution,p_contract:body.contract,p_action:body.action,p_expected:body.expected_revision,p_actor:actor,p_role:master?"master":"institution_admin"})});
  const data=await r.json().catch(()=>null);
  if(!r.ok){const msg=data?.message;if(msg==="revision_conflict")return reply({error:msg},409);if(["grant_required","forbidden_action"].includes(msg))return reply({error:msg},403);if(msg==="invalid_governance")return reply({error:msg},400);return reply({error:"governance_write_unavailable"},503)}
  return reply({ok:true,result:data,native_activation:false})
 }catch{return reply({error:"governance_source_unavailable"},503)}
}

Deno.serve(async(req:Request)=>{
 const origin=req.headers.get("origin"),head=headers(origin);
 const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:head});
 if(origin===null||!ORIGINS.has(origin))return reply({error:"origin_denied"},403);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:head});
 if(!["GET","POST"].includes(req.method))return reply({error:"method_denied"},405);
 const auth=req.headers.get("authorization")||"";
 if(!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(auth)||auth.length>8192)return reply({error:"unauthorized"},401);
 const route=new URL(req.url).searchParams.get("mode");
 if(route&&governanceModes.has(route))return governance(req,origin,auth,route,reply);
 try{
  const check=await fetch(WORKER+"/v1/admin/authorize",{headers:{Authorization:auth,Origin:origin},signal:AbortSignal.timeout(9000),cache:"no-store"});
  if(!check.ok)return reply({error:"authorization_unavailable_or_denied"},check.status===401||check.status===403?403:503);
  if((await check.json())?.admin_authorized!==true)return reply({error:"forbidden"},403);
 }catch{return reply({error:"authorization_unavailable"},503)}
 const actor=actorFromVerifiedToken(auth);
 const mode=new URL(req.url).searchParams.get("mode");
 if(mode!==null&&!["occurrences","operations","record_detail","events","health_history","health","diagnostic","occurrence_summary"].includes(mode))return reply({error:"invalid_mode"},400);
 if(req.method==="POST"&&mode!==null&&mode!=="occurrences")return reply({error:"method_denied"},405);
 if(req.method==="POST"&&!actor)return reply({error:"actor_required"},403);
 let data:any=null;
 if(req.method==="POST"){const parsed=await boundedJson(req,mode==="occurrences"?1024:2048);if(parsed.error)return reply({error:parsed.error},parsed.status??400);data=parsed.data;
  if(mode===null&&(!exactKeys(data,["action","core_institution_id","agenda_institution_id"])||data.action!=="link"||typeof data.core_institution_id!=="string"||typeof data.agenda_institution_id!=="string"||!UUID.test(data.core_institution_id)||!UUID.test(data.agenda_institution_id)))return reply({error:"invalid_mapping"},400)
 }
 const connection=Deno.env.get("AGENDA_NEON_DATABASE_URL");
 const sb=Deno.env.get("SUPABASE_URL"),serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 const api=(table:string)=>sb+"/rest/v1/"+table;
 const svcHeaders={apikey:serviceKey,Authorization:"Bearer "+serviceKey,"content-type":"application/json"};

 const appendEvent=async(event_type:"diagnostic_completed"|"diagnostic_degraded"|"mapping_created"|"integration_error",severity:"info"|"warning"|"error",summary:string,context:Record<string,number|string|boolean>={})=>{
  if(!sb||!serviceKey)return false;
  try{
   const resp=await fetch(api("connect_events"),{method:"POST",headers:{...svcHeaders,Prefer:"return=minimal"},body:JSON.stringify({source:"connect",event_type,severity,summary,context,actor_id:actor}),signal:AbortSignal.timeout(5000)});
   return resp.ok;
  }catch{return false}
 };
 if(mode==="occurrence_summary"){
  if(req.method!=="GET")return reply({error:"method_denied"},405);
  if(!sb||!serviceKey)return reply({error:"occurrences_source_not_configured"},503);
  const statuses=["open","in_progress","resolved","reopened"] as const;
  try{
   const totals=await Promise.all(statuses.map(async status=>{
    const url=new URL(api("connect_occurrences"));
    url.searchParams.set("select","id");
    url.searchParams.set("status","eq."+status);
    url.searchParams.set("limit","0");
    const response=await fetch(url,{headers:{...svcHeaders,Prefer:"count=exact"},cache:"no-store",signal:AbortSignal.timeout(8500)});
    if(!response.ok)throw Error("count_unavailable");
    const range=response.headers.get("content-range")||"";
    const totalText=range.split("/").pop()||"";
    const count=Number(totalText);
    if(!totalText||totalText==="*"||!Number.isSafeInteger(count)||count<0)throw Error("count_invalid");
    return [status,count] as const;
   }));
   const url=new URL(api("connect_occurrences"));
   url.searchParams.set("select","id,event_id,status,updated_at,connect_events(occurred_at,severity,summary)");
   url.searchParams.set("order","updated_at.desc");
   url.searchParams.set("limit","5");
   const latestResponse=await fetch(url,{headers:svcHeaders,cache:"no-store",signal:AbortSignal.timeout(8500)});
   if(!latestResponse.ok)throw Error("latest_unavailable");
   const latest=await latestResponse.json();
   if(!Array.isArray(latest))throw Error("latest_invalid");
   const counts=Object.fromEntries(totals);
   return reply({schema_version:"1.0",source:"connect_occurrences",generated_at:new Date().toISOString(),counts,total:statuses.reduce((sum,key)=>sum+counts[key],0),latest:latest.map((e:any)=>({id:e.id,status:e.status,updated_at:e.updated_at,summary:String(e.connect_events?.summary||"Evento do Connect").slice(0,240),severity:e.connect_events?.severity||"info"})),note:"Contagens exatas, separadas do histórico técnico do Health Monitor. Ocorrências não são abertas automaticamente."});
  }catch{return reply({error:"occurrence_summary_unavailable"},503)}
 }
 if(mode==="occurrences"){
  if(!sb||!serviceKey)return reply({error:"occurrences_source_not_configured"},503);
  const read=async(table:string,query:string)=>{
    const resp=await fetch(api(table)+query,{headers:svcHeaders,cache:"no-store",signal:AbortSignal.timeout(8000)});
    if(!resp.ok)throw Error("source_unavailable");
    const data=await resp.json();
    if(!Array.isArray(data))throw Error("source_invalid");
    return data;
  };
  if(req.method==="GET"){
   const status=new URL(req.url).searchParams.get("status")||"";
   if(status&&!["open","in_progress","resolved","reopened"].includes(status))return reply({error:"invalid_status"},400);
   try{
    const query="?select=id,event_id,status,created_at,updated_at,connect_events(id,occurred_at,event_type,severity,summary)&order=updated_at.desc&limit=100"+(status?"&status=eq."+status:"");
    const items=await read("connect_occurrences",query);
    const ids=items.map((x:any)=>x.id).filter((x:any)=>Number.isInteger(x)&&x>0);
    let actions:any[]=[];
    if(ids.length)actions=await read("connect_occurrence_actions","?select=occurrence_id,old_status,new_status,acted_at,note,actor_id&occurrence_id=in.("+ids.join(",")+")&order=acted_at.desc&limit=500");
    const byId=new Map<number,any[]>();
    for(const a of actions){if(!byId.has(a.occurrence_id))byId.set(a.occurrence_id,[]);byId.get(a.occurrence_id)!.push(a)}
    return reply({schema_version:"1.0",generated_at:new Date().toISOString(),items:items.map((x:any)=>({...x,actions:byId.get(x.id)||[]})),limit:100,events_scope:"connect_only",history_limited:actions.length===500});
   }catch{return reply({error:"occurrences_source_unavailable"},503)}
  }
  if(req.method!=="POST")return reply({error:"method_denied"},405);

  const positive=(x:unknown)=>Number.isSafeInteger(x)&&Number(x)>0;
  let rpc="",payload:Record<string,unknown>={};
  if(data?.action==="open"&&exactKeys(data,["action","event_id"])&&positive(data.event_id)){
   rpc="connect_start_occurrence_v2";payload={p_event_id:data.event_id,p_actor:actor};
  }else if(data?.action==="transition"&&exactKeys(data,["action","occurrence_id","expected_status","next_status","note"])&&positive(data.occurrence_id)&&["open","in_progress","resolved","reopened"].includes(data.expected_status)&&["in_progress","resolved","reopened"].includes(data.next_status)&&typeof data.note==="string"&&data.note.length<=240){
   rpc="connect_change_occurrence_v2";payload={p_id:data.occurrence_id,p_expected:data.expected_status,p_status:data.next_status,p_note:data.note,p_actor:actor};
  }else return reply({error:"invalid_action"},400);
  try{
   const result=await fetch(sb+"/rest/v1/rpc/"+rpc,{method:"POST",headers:svcHeaders,body:JSON.stringify(payload),signal:AbortSignal.timeout(8500)});
   const body=await result.json().catch(()=>null);
   if(!result.ok){
    const message=typeof body?.message==="string"?body.message:"";
    if(["event_not_eligible","occurrence_not_found"].includes(message))return reply({error:message},404);
    if(["invalid_transition","status_conflict"].includes(message))return reply({error:message},409);
    return reply({error:"occurrence_write_unavailable"},503);
   }
   return reply({ok:true,result:body},rpc==="connect_start_occurrence_v2"?201:200);
  }catch{return reply({error:"occurrence_write_unavailable"},503)}
 }
 if(mode==="operations"){
  if(req.method!=="GET")return reply({error:"method_denied"},405);
  if(!sb||!serviceKey)return reply({error:"events_source_not_configured"},503);
  const period=new URL(req.url).searchParams.get("period")||"7d";
  if(!["24h","7d"].includes(period))return reply({error:"invalid_period"},400);
  const start=new Date(Date.now()-(period==="24h"?24:168)*3600000).toISOString();
  try{
   const url=new URL(api("connect_events"));
   url.searchParams.set("select","occurred_at,event_type,severity,summary,context");
   url.searchParams.set("occurred_at","gte."+start);
   url.searchParams.set("order","occurred_at.desc");
   url.searchParams.set("limit","1000");
   const r=await fetch(url,{headers:svcHeaders,cache:"no-store",signal:AbortSignal.timeout(9000)});
   if(!r.ok)return reply({error:"operations_source_unavailable"},503);
   const items=await r.json();
   if(!Array.isArray(items))return reply({error:"operations_response_invalid"},503);
   const important=items.filter((e:any)=>e.severity==="warning"||e.severity==="error");
   const repeated=new Map<string,{source:string;count:number;latest:string}>();
   for(const event of important){
    const raw=event?.context?.unavailable_sources;
    const sources=typeof raw==="string"?raw.split(",").filter((s:string)=>/^[a-z_]{2,40}$/.test(s)).slice(0,8):[];
    const labels=sources.length?sources:["not_specified"];
    for(const source of new Set(labels)){
     const old=repeated.get(source);
     if(old)old.count++;
     else repeated.set(source,{source,count:1,latest:event.occurred_at});
    }
   }
   const recurring=[...repeated.values()].filter(x=>x.count>=3).sort((a,b)=>b.count-a.count).slice(0,12);
   const byType:Record<string,number>={};
   for(const e of items){if(typeof e.event_type==="string"&&/^[a-z_]{3,40}$/.test(e.event_type))byType[e.event_type]=(byType[e.event_type]||0)+1}
   return reply({schema_version:"1.0",period,generated_at:new Date().toISOString(),source:"connect_events",total_events:items.length,important_events:important.length,warnings:items.filter((e:any)=>e.severity==="warning").length,errors:items.filter((e:any)=>e.severity==="error").length,by_type:byType,recurring_sources:recurring,latest_important:important.slice(0,10).map((e:any)=>({occurred_at:e.occurred_at,event_type:e.event_type,severity:e.severity,summary:String(e.summary||"").slice(0,240)})),truncated:items.length===1000,recurrence_rule:"3 ou mais eventos de alerta/erro por fonte no período. Fonte não especificada agrupa ocorrências sem identificação e não implica causa comum.",note:"Somente eventos do Connect; não inclui medições do Health Monitor."});
  }catch{return reply({error:"operations_source_unavailable"},503)}
 }
 if(mode==="record_detail"){
  if(req.method!=="GET")return reply({error:"method_denied"},405);
  if(!sb||!serviceKey)return reply({error:"detail_source_not_configured"},503);
  const params=new URL(req.url).searchParams,kind=params.get("kind"),idText=params.get("id")||"";
  const id=Number(idText);
  if(!["event","occurrence"].includes(kind||"")||!/^[1-9][0-9]{0,14}$/.test(idText)||!Number.isSafeInteger(id))return reply({error:"invalid_detail_request"},400);
  const getOne=async(table:string,filters:Record<string,string>,fields:string)=>{
   const url=new URL(api(table));
   url.searchParams.set("select",fields);
   url.searchParams.set("limit","1");
   for(const [k,v] of Object.entries(filters))url.searchParams.set(k,"eq."+v);
   const response=await fetch(url,{headers:svcHeaders,cache:"no-store",signal:AbortSignal.timeout(8500)});
   if(!response.ok)throw Error("detail_unavailable");
   const rows=await response.json();
   if(!Array.isArray(rows))throw Error("detail_invalid");
   return rows[0]||null;
  };
  try{
   let event:any=null,occurrence:any=null,actions:any[]=[];
   if(kind==="event"){
    event=await getOne("connect_events",{id:idText},"id,occurred_at,source,event_type,severity,summary,context,actor_id");
    if(!event)return reply({error:"event_not_found"},404);
    occurrence=await getOne("connect_occurrences",{event_id:idText},"id,event_id,status,created_at,updated_at");
   }else{
    occurrence=await getOne("connect_occurrences",{id:idText},"id,event_id,status,created_at,updated_at");
    if(!occurrence)return reply({error:"occurrence_not_found"},404);
    event=await getOne("connect_events",{id:String(occurrence.event_id)},"id,occurred_at,source,event_type,severity,summary,context,actor_id");
   }
   if(occurrence){
    const url=new URL(api("connect_occurrence_actions"));
    url.searchParams.set("select","old_status,new_status,acted_at,note,actor_id");
    url.searchParams.set("occurrence_id","eq."+occurrence.id);
    url.searchParams.set("order","acted_at.desc");
    url.searchParams.set("limit","100");
    const response=await fetch(url,{headers:svcHeaders,cache:"no-store",signal:AbortSignal.timeout(8500)});
    if(!response.ok)throw Error("history_unavailable");
    actions=await response.json();
    if(!Array.isArray(actions))throw Error("history_invalid");
   }
   return reply({schema_version:"1.0",kind,generated_at:new Date().toISOString(),event,occurrence,actions,history_limit:100,read_only:true});
  }catch{return reply({error:"detail_source_unavailable"},503)}
 }
 if(mode==="events"){
  if(req.method!=="GET")return reply({error:"method_denied"},405);
  if(!sb||!serviceKey)return reply({error:"events_source_not_configured"},503);
  const params=new URL(req.url).searchParams;
  const severity=params.get("severity")||"",type=params.get("type")||"";
  const offsetRaw=params.get("offset")||"0",offset=Number(offsetRaw);
  if(severity&&!["info","warning","error"].includes(severity))return reply({error:"invalid_severity"},400);
  if(type&&!["diagnostic_completed","diagnostic_degraded","mapping_created","integration_error"].includes(type))return reply({error:"invalid_event_type"},400);
  if(!/^\d{1,3}$/.test(offsetRaw)||!Number.isInteger(offset)||offset>500)return reply({error:"invalid_offset"},400);
  try{
   const url=new URL(api("connect_events"));
   url.searchParams.set("select","id,occurred_at,source,event_type,severity,summary,context,actor_id");
   url.searchParams.set("order","occurred_at.desc,id.desc");
   url.searchParams.set("limit","51");
   url.searchParams.set("offset",String(offset));
   if(severity)url.searchParams.set("severity","eq."+severity);
   if(type)url.searchParams.set("event_type","eq."+type);
   const response=await fetch(url,{headers:svcHeaders,signal:AbortSignal.timeout(8500),cache:"no-store"});
   if(!response.ok)return reply({error:"events_source_unavailable"},503);
   const items=await response.json();
   if(!Array.isArray(items))return reply({error:"events_response_invalid"},503);
   return reply({schema_version:"1.0",source:"connect_events",generated_at:new Date().toISOString(),events:items.slice(0,50),has_more:items.length>50,offset,limit:50,scope:"connect_only",note:"Eventos do Connect; as medições do Health Monitor permanecem em sua própria fonte."});
  }catch{return reply({error:"events_source_unavailable"},503)}
 }
 if(mode==="health_history"){
  if(req.method!=="GET")return reply({error:"method_denied"},405);
  if(!sb||!serviceKey)return reply({error:"health_source_not_configured"},503);
  const params=new URL(req.url).searchParams;
  const service=params.get("service")||"";
  const period=params.get("period")||"24h";
  if(!/^[a-zA-Z0-9_-]{1,64}$/.test(service)||!["24h","7d"].includes(period))return reply({error:"invalid_history_filter"},400);
  const now=Date.now(),hours=period==="7d"?168:24,from=new Date(now-hours*3600000),stepMs=(period==="7d"?6:1)*3600000;
  try{
   const samples:Array<{checked_at:string;healthy:boolean;latency_ms:number|null}>=[];
   const maxPages=4,pageSize=1000;let truncated=false;
   for(let page=0;page<maxPages;page++){
    const url=new URL(api("health_monitor_checks"));
    url.searchParams.set("select","checked_at,healthy,latency_ms");
    url.searchParams.set("service_code","eq."+service);
    url.searchParams.set("checked_at","gte."+from.toISOString());
    url.searchParams.set("order","checked_at.desc");
    url.searchParams.set("limit",String(pageSize));
    url.searchParams.set("offset",String(page*pageSize));
    const response=await fetch(url,{headers:svcHeaders,cache:"no-store",signal:AbortSignal.timeout(9000)});
    if(!response.ok)return reply({error:"health_history_unavailable"},503);
    const rows=await response.json();
    if(!Array.isArray(rows))return reply({error:"health_history_invalid"},503);
    for(const row of rows){
     const t=Date.parse(row?.checked_at),healthy=row?.healthy;
     if(!Number.isFinite(t)||t>now||t<from.getTime()||typeof healthy!=="boolean")continue;
     samples.push({checked_at:new Date(t).toISOString(),healthy,latency_ms:Number.isInteger(row.latency_ms)&&row.latency_ms>=0?row.latency_ms:null});
    }
    if(rows.length<pageSize)break;
    if(page===maxPages-1)truncated=true;
   }
   const buckets=new Map<number,{start:string;total:number;healthy:number;failures:number;latency_sum:number;latency_count:number}>();
   for(const sample of samples){
    const time=Date.parse(sample.checked_at),key=Math.floor(time/stepMs)*stepMs;
    let b=buckets.get(key);
    if(!b){b={start:new Date(key).toISOString(),total:0,healthy:0,failures:0,latency_sum:0,latency_count:0};buckets.set(key,b)}
    b.total++;if(sample.healthy)b.healthy++;else b.failures++;
    if(sample.latency_ms!==null){b.latency_sum+=sample.latency_ms;b.latency_count++}
   }
   const timeline=Array.from(buckets.values()).sort((a,b)=>a.start.localeCompare(b.start)).map(b=>({start:b.start,total:b.total,healthy:b.healthy,failures:b.failures,success_rate_pct:Math.round(1000*b.healthy/b.total)/10,avg_latency_ms:b.latency_count?Math.round(b.latency_sum/b.latency_count):null}));
   const failures=samples.filter(s=>!s.healthy).slice(0,20).map(s=>({checked_at:s.checked_at,latency_ms:s.latency_ms}));
   return reply({schema_version:"1.0",source:"supabase.health_monitor_checks",service,period,from:from.toISOString(),to:new Date(now).toISOString(),generated_at:new Date().toISOString(),sample_count:samples.length,truncated,timeline,failures,warning:"Historico de amostras, nao uptime continuo. Intervalos sem registros nao sao assumidos como saudaveis."});
  }catch{return reply({error:"health_history_unavailable"},503)}
 }
 if(mode==="health"){
  if(req.method!=="GET")return reply({error:"method_denied"},405);
  if(!sb||!serviceKey)return reply({error:"health_source_not_configured"},503);
  try{
   const url=new URL(api("health_monitor_checks"));
   url.searchParams.set("select","service_code,checked_at,healthy,latency_ms");
   url.searchParams.set("order","checked_at.desc");
   url.searchParams.set("limit","1000");
   const response=await fetch(url,{headers:svcHeaders,cache:"no-store",signal:AbortSignal.timeout(9000)});
   if(!response.ok)return reply({error:"health_source_unavailable"},503);
   const raw=await response.json();
   if(!Array.isArray(raw))return reply({error:"health_source_invalid"},503);
   const seen=new Set<string>(),services:Array<{code:string;checked_at:string;healthy:boolean;latency_ms:number|null;freshness:string}>=[];
   for(const sample of raw){
    const code=sample?.service_code;
    if(typeof code!=="string"||!/^[a-zA-Z0-9_-]{1,64}$/.test(code)||seen.has(code))continue;
    if(typeof sample.checked_at!=="string"||!Number.isFinite(Date.parse(sample.checked_at))||typeof sample.healthy!=="boolean")continue;
    seen.add(code);
    const age=Date.now()-Date.parse(sample.checked_at);
    services.push({code,checked_at:sample.checked_at,healthy:sample.healthy,latency_ms:Number.isInteger(sample.latency_ms)&&sample.latency_ms>=0?sample.latency_ms:null,freshness:age>=0&&age<=60*60*1000?"recent":"stale"});
   }
   return reply({schema_version:"1.0",source:"supabase.health_monitor_checks",generated_at:new Date().toISOString(),services,latest_samples_only:true,sample_limit:1000,truncated:raw.length===1000,disclaimer:"Ultima medicao registrada; nao representa status continuo ou em tempo real."});
  }catch{return reply({error:"health_source_unavailable"},503)}
 }
 if(mode==="diagnostic"){
  if(req.method!=="GET")return reply({error:"method_denied"},405);
  const checks:Record<string,{status:string,detail:string}>={authorization:{status:"ok",detail:"Master confirmado pelo Worker"},agenda_neon:{status:"pending",detail:"Nao verificado"},connect_storage:{status:"pending",detail:"Nao verificado"},core_institutions:{status:"pending",detail:"Nao verificado"}};
  const probes=await Promise.allSettled([
   (async()=>{if(!connection)return false;const sqlProbe=postgres(connection,{max:1,connect_timeout:5,idle_timeout:2,ssl:"require"});try{await sqlProbe`select 1 as ok`;return true}finally{await sqlProbe.end({timeout:2}).catch(()=>{})}})(),
   (async()=>{if(!sb||!serviceKey)return false;const r=await fetch(api("connect_institution_links")+"?select=id&limit=1",{headers:svcHeaders,signal:AbortSignal.timeout(9000),cache:"no-store"});return r.ok})(),
   (async()=>{const r=await fetch(WORKER+"/v1/admin/institutions",{headers:{Authorization:auth,Origin:origin},signal:AbortSignal.timeout(9000),cache:"no-store"});if(!r.ok)return false;const j=await r.json();return Array.isArray(j?.items)})()
  ]);
  for(const [i,key] of ["agenda_neon","connect_storage","core_institutions"].entries()){
   const result=probes[i];const ok=result.status==="fulfilled"&&result.value===true;
   checks[key]={status:ok?"ok":"unavailable",detail:ok?"Consulta de leitura bem-sucedida":"Consulta nao concluida ou indisponivel"};
  }
  const healthy=Object.values(checks).every(v=>v.status==="ok");
  const unavailable=Object.values(checks).filter(v=>v.status!=="ok").length;
  const record=new URL(req.url).searchParams.get("record")!=="0";
  const event_recorded=record&&!!actor&&await appendEvent(healthy?"diagnostic_completed":"diagnostic_degraded",healthy?"info":"warning",healthy?"Diagnóstico das integrações concluído":"Diagnóstico das integrações com fontes indisponíveis",{checks_count:Object.keys(checks).length,unavailable_count:unavailable,unavailable_sources:Object.entries(checks).filter(([,v])=>v.status!=="ok").map(([key])=>key).join(",")});
  return reply({schema_version:"1.2",generated_at:new Date().toISOString(),overall:healthy?"ready":"degraded",checks,read_only:!event_recorded,session_required:true,event_recorded},healthy?200:503);
 }
 if(mode!==null)return reply({error:"invalid_mode"},400);
 if(!connection)return reply({error:"agenda_connection_not_configured"},503);
 if(!sb||!serviceKey)return reply({error:"integration_storage_not_configured"},503);
 const sql=postgres(connection,{max:1,connect_timeout:5,idle_timeout:3,ssl:"require"});
 try{
  const coreResponse=await fetch(WORKER+"/v1/admin/institutions",{headers:{Authorization:auth,Origin:origin},signal:AbortSignal.timeout(8000),cache:"no-store"});
  if(!coreResponse.ok)return reply({error:"core_institutions_unavailable"},503);
  const coreRaw=await coreResponse.json();
  if(!Array.isArray(coreRaw?.items))return reply({error:"core_response_invalid"},503);
  const core=coreRaw.items.filter((x:any)=>UUID.test(x?.id||"")).map((x:any)=>({id:x.id,name:String(x.name||"").slice(0,160),status:String(x.status||"")}));
  const agenda=await sql`select id,name,active from public.institutions order by name limit 200`;
  const units=await sql`select count(*)::int as n from public.school_units`;
  const health= {source:"agenda_neon",result:"ok",institution_count:agenda.length,unit_count:units[0]?.n??0};
  if(req.method==="GET"){
    const existing=await fetch(api("connect_institution_links")+"?select=core_institution_id,agenda_institution_id&limit=200",{headers:svcHeaders,signal:AbortSignal.timeout(8000)});
    if(!existing.ok)return reply({error:"links_unavailable"},503);
    let audit_status="unavailable";
    try{
      if(actor){const log=await fetch(api("connect_integration_runs"),{method:"POST",headers:{...svcHeaders,Prefer:"return=minimal"},body:JSON.stringify({...health,checked_by:actor}),signal:AbortSignal.timeout(8000)});
      if(log.ok)audit_status="recorded";}
    }catch{ /* A falha de auditoria não deve invalidar a consulta autorizada. */ }
    return reply({schema_version:"1.2",source:"live",generated_at:new Date().toISOString(),core_institutions:core,agenda_institutions:agenda.map((x:any)=>({id:x.id,name:x.name,active:x.active})),agenda_units_count:health.unit_count,links:await existing.json(),audit_status,note:"Consulta Master em tempo real; nenhuma sincronização automática"});
  }

  if(!core.some((x:any)=>x.id===data.core_institution_id)||!agenda.some((x:any)=>x.id===data.agenda_institution_id))return reply({error:"institution_not_found"},404);
  const write=await fetch(sb+"/rest/v1/rpc/connect_link_institution_v2",{method:"POST",headers:svcHeaders,body:JSON.stringify({p_core:data.core_institution_id,p_agenda:data.agenda_institution_id,p_actor:actor}),signal:AbortSignal.timeout(8000)});
  if(!write.ok)return reply({error:write.status===409?"mapping_conflict":"mapping_write_failed"},write.status===409?409:503);
  return reply({ok:true,action:"linked",event_recorded:true},201);
 }catch{return reply({error:"source_or_service_unavailable"},503)}finally{await sql.end({timeout:2}).catch(()=>{})}
});