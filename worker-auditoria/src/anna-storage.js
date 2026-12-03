import {neon} from "@neondatabase/serverless";
import {verifyBearer} from "./auth.js";
const uuid=x=>typeof x==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(x);
const MAX=5000000;
async function readBounded(req){if(!req.body)return null;const n=Number(req.headers.get("content-length")||0);if(n>MAX)return null;const reader=req.body.getReader();let size=0;const parts=[];while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX){await reader.cancel();return null}parts.push(value)}const out=new Uint8Array(size);let offset=0;for(const p of parts){out.set(p,offset);offset+=p.length}return out}
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
export async function handleAnnaStorage(request,env,cors,url,makeSql=neon){
 const headers={"cache-control":"no-store","x-content-type-options":"nosniff",...cors};
 const send=(b,s=200)=>new Response(JSON.stringify(b),{status:s,headers:{...headers,"content-type":"application/json; charset=utf-8"}});
 const fail=k=>{const e={forbidden:[403,"Organização não autorizada"],invalid:[400,"Dados inválidos"],quota:[409,"Cota não configurada ou atingida"],disabled:[503,"Arquivamento desativado"],below_usage:[409,"O limite não pode ser inferior ao consumo reservado"]}[k]||[503,"Operação indisponível"];return send({error:e[1]},e[0])};
 let actor;try{actor=(await verifyBearer(request,env)).userId}catch{return send({error:"Autenticação necessária"},401)}
 const inst=url.searchParams.get("institution_id")?.toLowerCase()||null,id=url.searchParams.get("file_id")?.toLowerCase()||null,bucket=env.ANNA_STORAGE_BUCKET;
 try{
 const sql=makeSql(env.DATABASE_URL);
 const master=(await sql`SELECT EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=${actor}::uuid) AS ok`)[0]?.ok===true;
 if(inst&&(!uuid(inst)||!(await sql`SELECT public.anna_storage_allowed(${inst}::uuid,${actor}::uuid) AS ok`)[0]?.ok))return fail("forbidden");
 if(!inst&&!master)return fail("forbidden");
 if(request.method==="GET"&&id){
  if(!inst||!uuid(id))return fail("invalid");
  if(!bucket)return fail("disabled");
  const f=(await sql`SELECT id,filename,size_bytes,sha256 FROM public.anna_storage_files WHERE institution_id=${inst}::uuid AND id=${id}::uuid AND status='ready' AND public.anna_storage_allowed(${inst}::uuid,${actor}::uuid)`)[0];
  if(!f)return send({error:"Arquivo não encontrado"},404);
  if(!(await sql`SELECT public.anna_storage_charge_ops(${inst}::uuid,${actor}::uuid,0,1) AS ok`)[0]?.ok)return send({error:"Orçamento mensal de operações atingido"},429);
  const obj=await bucket.get("agenda/"+inst+"/"+f.id+".pdf");
  if(!obj||obj.size!==f.size_bytes||obj.customMetadata?.sha256!==f.sha256)return send({error:"Arquivo indisponível; requer reconciliação"},503);
  return new Response(obj.body,{headers:{...headers,"content-type":"application/pdf","content-disposition":"attachment; filename=\"documento-"+f.id+".pdf\"","content-security-policy":"sandbox","content-length":String(f.size_bytes)}});
 }
 if(request.method==="GET"){
  const policy=(await sql`SELECT enabled,max_bytes FROM public.anna_storage_policy WHERE singleton`)[0];
  if(!inst){
   const usage=(await sql`SELECT COALESCE(sum(size_bytes),0)::bigint AS reserved_bytes,COALESCE(sum(size_bytes) FILTER(WHERE status='ready'),0)::bigint AS ready_bytes,count(*)::int AS files FROM public.anna_storage_files`)[0];
   const quotas=await sql`SELECT i.id,i.name,q.max_bytes,COALESCE(f.used,0)::bigint AS reserved_bytes FROM public.institutions i LEFT JOIN public.anna_storage_quotas q ON q.institution_id=i.id LEFT JOIN (SELECT institution_id,sum(size_bytes) AS used FROM public.anna_storage_files GROUP BY institution_id) f ON f.institution_id=i.id WHERE i.status='active' ORDER BY i.name LIMIT 2000`;
   const database=(await sql`SELECT pg_database_size(current_database())::bigint AS bytes`)[0];
   return send({master,provider_configured:!!bucket,policy,usage,quotas,database_bytes:database.bytes});
  }
  const quota=(await sql`SELECT max_bytes FROM public.anna_storage_quotas WHERE institution_id=${inst}::uuid`)[0];
  const usage=(await sql`SELECT COALESCE(sum(size_bytes),0)::bigint AS reserved_bytes,COALESCE(sum(size_bytes) FILTER(WHERE status='ready'),0)::bigint AS ready_bytes,count(*)::int AS files FROM public.anna_storage_files WHERE institution_id=${inst}::uuid`)[0];
  const files=await sql`SELECT id,filename,size_bytes,sha256,status,created_at,ready_at FROM public.anna_storage_files WHERE institution_id=${inst}::uuid ORDER BY created_at DESC,id LIMIT 100`;
  return send({master,provider_configured:!!bucket,enabled:policy.enabled,quota_bytes:quota?.max_bytes??0,usage,files,limit:100});
 }
 if(request.method!=="POST")return send({error:"Método não permitido"},405);
 if(url.searchParams.get("action")==="config"){
  if(!master)return fail("forbidden");
  const b=await request.json().catch(()=>null);
  if(!b||b.confirmed!==true||!Number.isSafeInteger(b.max_bytes)||b.max_bytes<0||b.max_bytes>8000000000||!inst&&typeof b.enabled!=="boolean")return fail("invalid");
  if(!inst&&b.enabled&&!bucket)return fail("disabled");
  const d=(await sql`SELECT public.anna_storage_config(${actor}::uuid,${inst}::uuid,${b.max_bytes}::bigint,${inst?null:b.enabled}) AS result`)[0]?.result;
  return d?.ok?send(d):fail(d?.error);
 }
 if(!inst||url.searchParams.get("action")!=="upload")return fail("invalid");
 if(!bucket)return fail("disabled");
 if(request.headers.get("content-type")?.split(";")[0]!=="application/pdf")return fail("invalid");
 let name;try{name=decodeURIComponent(request.headers.get("x-file-name")||"")}catch{return fail("invalid")}
 if(!name||name.length>160||/[\u0000-\u001f\u007f/\\]/.test(name)||!/\.pdf$/i.test(name))return fail("invalid");
 const bytes=await readBounded(request);if(!bytes||bytes.length<5||new TextDecoder().decode(bytes.slice(0,5))!=="%PDF-")return fail("invalid");
 const sha=await hash(bytes);
 const reservation=(await sql`SELECT public.anna_storage_reserve(${inst}::uuid,${actor}::uuid,${name},${sha},${bytes.length}) AS result`)[0]?.result;
 if(!reservation?.ok)return fail(reservation?.error);
 const key="agenda/"+inst+"/"+reservation.id+".pdf";
 if(!(await sql`SELECT public.anna_storage_charge_ops(${inst}::uuid,${actor}::uuid,${reservation.status==="ready"?0:1},1) AS ok`)[0]?.ok)return send({error:"Orçamento mensal de operações atingido; reserva preservada"},429);
 if(reservation.status==="ready"){
  const head=await bucket.head(key);
  if(!head||head.size!==bytes.length||head.customMetadata?.sha256!==sha)return send({error:"Arquivo registrado indisponível; requer reconciliação"},503);
  return send({ok:true,id:reservation.id,duplicate:true});
 }
 // No overwrite; retry of same content reuses reservation. Ambiguous errors leave bytes reserved.
 const written=await bucket.put(key,bytes,{onlyIf:{etagDoesNotMatch:"*"},httpMetadata:{contentType:"application/pdf"},customMetadata:{sha256:sha}});
 const head=written||await bucket.head(key);
 if(!head||head.size!==bytes.length||head.customMetadata?.sha256!==sha)return send({error:"Reserva mantida; arquivo requer reconciliação"},503);
 const done=(await sql`SELECT public.anna_storage_ready(${inst}::uuid,${actor}::uuid,${reservation.id}::uuid) AS result`)[0]?.result;
 if(!done?.ok)return send({error:"Reserva mantida; tente novamente com o mesmo arquivo"},503);
 return send({ok:true,id:reservation.id,duplicate:reservation.duplicate},201);
 }catch(e){console.error("anna storage",e?.code||"error");return send({error:"Operação indisponível; reservas pendentes são preservadas"},503)}
}
