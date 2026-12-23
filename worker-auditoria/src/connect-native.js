import { neon } from "@neondatabase/serverless";
import { verifyBearer } from "./auth.js";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const contracts=new Set(["classroom-display","reception-flow","reception-display"]);
const response=(data,status,cors)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...cors}});
export async function handleConnectNative(request,env,cors,url,deps={}){
 const out=(data,status=200)=>response(data,status,cors);
 const origin=request.headers.get("origin");if(origin&&![env.APP_ORIGIN||"https://annaone.com.br","https://elisonborges.github.io"].includes(origin))return out({error:"origin_denied"},403);
 if(!["GET","POST"].includes(request.method))return out({error:"method_denied"},405);
 let identity;try{identity=await (deps.verify||verifyBearer)(request,env)}catch{return out({error:"authentication_required"},401)}
 if(!UUID.test(identity?.userId||""))return out({error:"authentication_required"},401);
 if(!env.DATABASE_URL)return out({error:"database_unavailable"},503);
 let org=url.searchParams.get("institution_id"),contract=url.searchParams.get("contract"),enabled=null,expected=null,revision=null;
 if(request.method==="POST"){
  if(!/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get("content-type")||""))return out({error:"json_required"},415);
  const declared=request.headers.get("content-length");if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>1024))return out({error:"request_too_large"},413);
  if(!request.body)return out({error:"invalid_json"},400);
  let data,reader=request.body.getReader(),bytes=0,parts=[];
  try{while(true){const x=await reader.read();if(x.done)break;bytes+=x.value.byteLength;if(bytes>1024){await reader.cancel().catch(()=>{});return out({error:"request_too_large"},413)}parts.push(x.value)}
    const raw=new Uint8Array(bytes);let offset=0;for(const p of parts){raw.set(p,offset);offset+=p.byteLength}data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw))
  }catch{return out({error:"invalid_json"},400)}finally{reader.releaseLock()}
  const keys=["institution_id","contract","enabled","expected_enabled","expected_revision"];
  if(!data||typeof data!=="object"||Array.isArray(data)||Object.keys(data).length!==keys.length||!keys.every(k=>Object.hasOwn(data,k)))return out({error:"invalid_command"},400);
  ({institution_id:org,contract,enabled,expected_enabled:expected,expected_revision:revision}=data);
  if(typeof enabled!=="boolean"||typeof expected!=="boolean"||(contract==="classroom-display"?revision!==null:(typeof revision!=="string"||!/^\d{1,16}$/.test(revision))))return out({error:"invalid_command"},400)
 }
 if(typeof org!=="string"||!UUID.test(org)||!contracts.has(contract))return out({error:"invalid_scope"},400);
 try{
  const sql=(deps.neon||neon)(env.DATABASE_URL);
  const rows=await sql`SELECT agenda_display.connect_native_policy(${identity.userId}::uuid,${org}::uuid,${contract}::text,${enabled}::boolean,${expected}::boolean,${revision}::text) AS result`;
  const data=rows[0]?.result;
  if(!data)return out({error:"native_access_denied"},403);
  if(data.error)return out({error:["state_conflict","prerequisite_required"].includes(data.error)?data.error:"native_command_rejected"},409);
  if(data.contract_code!==contract||data.state!=="observed"||typeof data.enabled!=="boolean"||typeof data.available!=="boolean"||typeof data.can_change!=="boolean"||typeof data.can_enable!=="boolean"||(contract==="classroom-display"?data.revision!==null:(typeof data.revision!=="string"||!/^\d{1,16}$/.test(data.revision))))return out({error:"invalid_native_response"},503);
  return out({contract_code:data.contract_code,state:data.state,enabled:data.enabled,available:data.available,revision:data.revision,can_change:data.can_change,can_enable:data.can_enable});
 }catch{return out({error:"native_policy_unavailable"},503)}
}
