import {neon} from "@neondatabase/serverless";
import {verifyBearer} from "./auth.js";
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const hex=a=>Array.from(a,x=>x.toString(16).padStart(2,"0")).join("");
export const newInviteToken=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
export const validInviteToken=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
export const inviteHash=async v=>hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v))));
const status={forbidden:403,unavailable:409,identity:403,conflict:409,invalid:400};
const messages={forbidden:"Organização não autorizada",unavailable:"Convite indisponível, expirado ou já utilizado",identity:"Entre com o e-mail convidado e confirme sua titularidade",conflict:"Conflito de identidade ou vínculo. Solicite revisão ao administrador",invalid:"Dados inválidos"};
export async function handleOrganizationInvites(request,env,cors,url,makeSql=neon){
 const send=(b,s=200)=>new Response(JSON.stringify(b),{status:s,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","referrer-policy":"no-referrer",...cors}});
 const fail=k=>send({error:messages[k]||"Operação indisponível"},status[k]||503);
 if(request.method!=="POST")return send({error:"Método não permitido"},405);
 if(!(request.headers.get("content-type")||"").toLowerCase().startsWith("application/json"))return send({error:"Envie JSON"},415);
 let b;try{const raw=await request.text();if(raw.length>8192)return send({error:"Dados excessivos"},413);b=JSON.parse(raw)}catch{return fail("invalid")}
 const admin=url.pathname==="/v1/admin/organization-invitations";
 try{
  let actor;
  if(admin||b?.action==="accept"){try{actor=(await verifyBearer(request,env)).userId}catch{return send({error:"Autenticação necessária"},401)}}
  const sql=makeSql(env.DATABASE_URL);
  if(admin){
   const institution=url.searchParams.get("institution_id");
   if(!uuid(institution)||b.confirmed!==true||!["issue","revoke"].includes(b.action)||!uuid(b.request_id))return fail("invalid");
   const token=b.action==="issue"?newInviteToken():null,hash=token?await inviteHash(token):null;
   const result=(await sql`SELECT public.organization_invite_manage(${institution}::uuid,${actor}::uuid,${b.request_id}::uuid,${b.action},${hash}) AS result`)[0]?.result;
   if(!result?.ok)return fail(result?.error);
   // Segredo retornado uma única vez, nunca armazenado em claro nem colocado em query string.
   return send(token?{ok:true,expires_at:result.expires_at,link:"https://annaone.com.br/app/convite-profissional.html#"+token}:{ok:true});
  }
  if(!validInviteToken(b?.token)||!["inspect","accept"].includes(b.action))return fail("invalid");
  const hash=await inviteHash(b.token);
  if(b.action==="inspect"){
   const rows=await sql`SELECT r.display_name,r.email,r.requested_role,i.name AS institution_name FROM public.organization_user_invites v JOIN public.organization_user_requests r ON r.id=v.request_id JOIN public.institutions i ON i.id=r.institution_id LEFT JOIN public.institutions p ON p.id=i.parent_institution_id WHERE v.token_hash=${hash} AND r.status='pending' AND v.revoked_at IS NULL AND v.accepted_at IS NULL AND v.expires_at>now() AND i.status='active' AND (p.id IS NULL OR p.status='active')`;
   if(!rows.length)return fail("unavailable");
   return send({invitation:rows[0]});
  }
  const result=(await sql`SELECT public.organization_invite_accept(${actor}::uuid,${hash}) AS result`)[0]?.result;
  if(!result?.ok)return fail(result?.error);
  return send(result);
 }catch(e){if(["23505","P7510"].includes(e?.code))return fail("conflict");console.error("organization invitations",e?.code||"error");return send({error:"Operação indisponível"},503)}
}
