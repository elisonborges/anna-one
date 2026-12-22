// Service-only lookup; cannot authorize a user session, mutate a grant, or return
// unrelated institutional people. Credential is randomly generated, stored hashed.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const emailPattern=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const digest=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),b=>b.toString(16).padStart(2,'0')).join('');
const fail=(message,status)=>{throw Object.assign(Error(message),{status})};
export function directoryInput(body){
 const institutionId=String(body?.institutionId||'').toLowerCase(),mode=body?.mode;
 if(!UUID.test(institutionId)||!['check','lookup','roster'].includes(mode))fail('Consulta inválida.',400);
 if(mode==='check'){
  if(!Array.isArray(body.subjects)||body.subjects.length>100||body.subjects.some(x=>typeof x!=='string'||!UUID.test(x)))fail('Destinatários inválidos.',400);
  return {institutionId,mode,subjects:[...new Set(body.subjects.map(x=>x.toLowerCase()))],email:'',after:null};
 }
 if(mode==='lookup'){
  const email=typeof body.email==='string'?body.email.trim().toLowerCase():'';
  if(email.length>254||!emailPattern.test(email))fail('E-mail inválido.',400);
  return {institutionId,mode,subjects:[],email,after:null};
 }
 const after=body.after==null?null:String(body.after).toLowerCase();
 if(after&&!UUID.test(after))fail('Cursor inválido.',400);
 return {institutionId,mode,subjects:[],email:'',after};
}
export async function authorizeDirectory(request,sql){
 if(request.headers.get('Origin'))fail('Rota exclusiva do serviço Nexus.',403);
 const token=/^NexusService (ns_[a-f0-9]{64})$/.exec(request.headers.get('Authorization')||'')?.[1];
 if(!token)fail('Credencial do serviço necessária.',401);
 const hash=await digest(token);
 const rows=await sql`SELECT EXISTS(SELECT 1 FROM anna_nexus_service.credentials WHERE service_name='render-nexus' AND enabled AND token_hash=${hash}) AS allowed`;
 if(rows[0]?.allowed!==true)fail('Credencial do serviço inválida.',401);
}
export async function nexusDirectory(sql,input){
 const {institutionId,mode,subjects,email,after}=input;
 const rows=await sql`WITH institution AS (
  SELECT i.id,mo.id AS module_id,im.manual_enabled FROM public.institutions i
  JOIN business.master_effective_institution_modules im ON im.institution_id=i.id
  JOIN public.modules mo ON mo.id=im.module_id AND mo.code='nexus' AND mo.status='available'
  WHERE i.id=${institutionId}::uuid AND i.status='active' AND im.enabled=true
  AND (i.parent_institution_id IS NULL OR EXISTS(SELECT 1 FROM public.institutions parent
    JOIN business.master_effective_institution_modules pim ON pim.institution_id=parent.id AND pim.module_id=mo.id
    WHERE parent.id=i.parent_institution_id AND parent.status='active' AND pim.enabled=true))
 ), allowed AS (
  SELECT m.user_id,m.role FROM institution i JOIN public.memberships m ON m.institution_id=i.id AND m.active
  LEFT JOIN public.user_module_permissions up ON up.institution_id=i.id AND up.user_id=m.user_id AND up.module_id=i.module_id
  WHERE up.enabled=true OR (m.role='institution_admin' AND i.manual_enabled=true AND NOT EXISTS(
    SELECT 1 FROM public.user_module_permissions x WHERE x.institution_id=i.id AND x.user_id=m.user_id))
  UNION ALL
  SELECT p.user_id,'master' AS role FROM institution i CROSS JOIN public.platform_admins p WHERE ${mode}<>'roster'
 ), unique_allowed AS (
  SELECT DISTINCT ON(user_id) user_id,role FROM allowed ORDER BY user_id,(role='master') DESC
 )
 SELECT u.id AS user_id, CASE WHEN EXISTS(SELECT 1 FROM public.platform_admins pa WHERE pa.user_id=u.id) THEN 'master' ELSE a.role END AS role,
   lower(trim(u.email)) AS email,u.name AS display_name
 FROM unique_allowed a JOIN neon_auth."user" u ON u.id=a.user_id
 WHERE u."emailVerified"=true AND NOT COALESCE(u.banned,false)
 AND ((${mode}='check' AND u.id IN (SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(subjects)}::jsonb)))
   OR (${mode}='lookup' AND lower(trim(u.email))=${email})
   OR (${mode}='roster' AND (${after}::uuid IS NULL OR u.id>${after}::uuid)))
 ORDER BY u.id LIMIT 201`;
 const hasMore=mode==='roster'&&rows.length>200,selected=hasMore?rows.slice(0,200):rows;
 const members=await Promise.all(selected.map(async r=>{
  const member={user_id:String(r.user_id),role:r.role,email_hash:await digest(String(r.email||'').trim().toLowerCase())};
  if(mode==='roster'){member.email=r.email;member.display_name=r.display_name||''}
  return member
 }));
 return {scope:'nexus-directory-v1',institution_id:institutionId,members,hasMore,nextCursor:hasMore?members.at(-1).user_id:null};
}
export async function handleNexusDirectory(request,env,sql,send){
 try{
  if(request.method!=='POST')fail('Método não permitido.',405);
  await authorizeDirectory(request,sql);
  if(!(request.headers.get('Content-Type')||'').toLowerCase().startsWith('application/json'))fail('Envie JSON.',415);
  const raw=await request.text();if(raw.length>12000)fail('Dados excessivos.',413);
  let body;try{body=JSON.parse(raw)}catch{fail('JSON inválido.',400)}
  return send(await nexusDirectory(sql,directoryInput(body)),200);
 }catch(e){if(e.status)return send({error:e.message},e.status);console.error('nexus directory',e?.code||'db_error');return send({error:'Diretório central indisponível.'},503)}
}
