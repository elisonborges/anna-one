import postgres from "npm:postgres@3.4.7";
const ORIGIN="https://elisonborges.github.io";
const WORKER="https://anna-one-auditoria.elisonborg.workers.dev";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function headers(origin:string|null){const h:Record<string,string>={"content-type":"application/json; charset=utf-8","cache-control":"no-store","vary":"Origin","x-content-type-options":"nosniff"};if(origin===ORIGIN){h["access-control-allow-origin"]=ORIGIN;h["access-control-allow-methods"]="GET,POST,OPTIONS";h["access-control-allow-headers"]="Authorization,Content-Type"}return h}
Deno.serve(async(req:Request)=>{
 const origin=req.headers.get("origin"),head=headers(origin);
 const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:head});
 if(origin!==ORIGIN)return reply({error:"origin_denied"},403);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:head});
 if(!["GET","POST"].includes(req.method))return reply({error:"method_denied"},405);
 const auth=req.headers.get("authorization")||"";
 if(!/^Bearer [A-Za-z0-9._~-]+$/.test(auth)||auth.length>8192)return reply({error:"unauthorized"},401);
 try{
  const check=await fetch(WORKER+"/v1/admin/authorize",{headers:{Authorization:auth,Origin:ORIGIN},signal:AbortSignal.timeout(9000),cache:"no-store"});
  if(!check.ok)return reply({error:"authorization_unavailable_or_denied"},check.status===401||check.status===403?403:503);
  if((await check.json())?.admin_authorized!==true)return reply({error:"forbidden"},403);
 }catch{return reply({error:"authorization_unavailable"},503)}
 const connection=Deno.env.get("AGENDA_NEON_DATABASE_URL");
 const sb=Deno.env.get("SUPABASE_URL"),serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 const api=(table:string)=>sb+"/rest/v1/"+table;
 const svcHeaders={apikey:serviceKey,Authorization:"Bearer "+serviceKey,"content-type":"application/json"};
 const mode=new URL(req.url).searchParams.get("mode");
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
    const age=Math.max(0,Date.now()-Date.parse(sample.checked_at));
    services.push({code,checked_at:sample.checked_at,healthy:sample.healthy,latency_ms:Number.isInteger(sample.latency_ms)&&sample.latency_ms>=0?sample.latency_ms:null,freshness:age<=60*60*1000?"recent":"stale"});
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
   (async()=>{const r=await fetch(WORKER+"/v1/admin/institutions",{headers:{Authorization:auth,Origin:ORIGIN},signal:AbortSignal.timeout(9000),cache:"no-store"});if(!r.ok)return false;const j=await r.json();return Array.isArray(j?.items)})()
  ]);
  for(const [i,key] of ["agenda_neon","connect_storage","core_institutions"].entries()){
   const result=probes[i];const ok=result.status==="fulfilled"&&result.value===true;
   checks[key]={status:ok?"ok":"unavailable",detail:ok?"Consulta de leitura bem-sucedida":"Consulta nao concluida ou indisponivel"};
  }
  const healthy=Object.values(checks).every(v=>v.status==="ok");
  return reply({schema_version:"1.1",generated_at:new Date().toISOString(),overall:healthy?"ready":"degraded",checks,read_only:true,session_required:true},healthy?200:503);
 }
 if(mode!==null)return reply({error:"invalid_mode"},400);
 if(!connection)return reply({error:"agenda_connection_not_configured"},503);
 if(!sb||!serviceKey)return reply({error:"integration_storage_not_configured"},503);
 const sql=postgres(connection,{max:1,connect_timeout:5,idle_timeout:3,ssl:"require"});
 try{
  const coreResponse=await fetch(WORKER+"/v1/admin/institutions",{headers:{Authorization:auth,Origin:ORIGIN},signal:AbortSignal.timeout(8000),cache:"no-store"});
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
      const log=await fetch(api("connect_integration_runs"),{method:"POST",headers:{...svcHeaders,Prefer:"return=minimal"},body:JSON.stringify(health),signal:AbortSignal.timeout(8000)});
      if(log.ok)audit_status="recorded";
    }catch{ /* A falha de auditoria não deve invalidar a consulta autorizada. */ }
    return reply({schema_version:"1.2",source:"live",generated_at:new Date().toISOString(),core_institutions:core,agenda_institutions:agenda.map((x:any)=>({id:x.id,name:x.name,active:x.active})),agenda_units_count:health.unit_count,links:await existing.json(),audit_status,note:"Consulta Master em tempo real; nenhuma sincronização automática"});
  }
  if(Number(req.headers.get("content-length")||0)>2048)return reply({error:"invalid_request"},400);
  const body=await req.text();if(body.length>2048)return reply({error:"invalid_request"},400);
  let data:any;try{data=JSON.parse(body)}catch{return reply({error:"invalid_json"},400)}
  if(data?.action!=="link"||!UUID.test(data?.core_institution_id||"")||!UUID.test(data?.agenda_institution_id||""))return reply({error:"invalid_mapping"},400);
  if(!core.some((x:any)=>x.id===data.core_institution_id)||!agenda.some((x:any)=>x.id===data.agenda_institution_id))return reply({error:"institution_not_found"},404);
  const write=await fetch(api("connect_institution_links"),{method:"POST",headers:{...svcHeaders,Prefer:"return=minimal"},body:JSON.stringify({core_institution_id:data.core_institution_id,agenda_institution_id:data.agenda_institution_id}),signal:AbortSignal.timeout(8000)});
  if(!write.ok)return reply({error:write.status===409?"mapping_conflict":"mapping_write_failed"},write.status===409?409:503);
  return reply({ok:true,action:"linked"},201);
 }catch{return reply({error:"source_or_service_unavailable"},503)}finally{await sql.end({timeout:2}).catch(()=>{})}
});