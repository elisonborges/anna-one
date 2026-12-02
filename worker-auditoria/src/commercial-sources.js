// Master authority: only an authenticated platform administrator may decide a commercial source.
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
export async function commercialSourceRoute(request,{sql,actor}){
 if(actor?.isMaster!==true||!uuid(actor.userId))return reply({error:'Acesso Master negado'},403);
 const path=new URL(request.url).pathname;
 const match=path.match(/^\/v1\/admin\/institutions\/([0-9a-f-]{36})\/commercial-sources$/i);
 if(!match||!uuid(match[1]))return reply({error:'Instituição inválida'},400);
 const institution=match[1].toLowerCase();
 if(request.method==='GET'){
  const rows=await sql`WITH sources AS (
    SELECT allocation_id,institution_id,module_id FROM business.master_commercial_candidates WHERE institution_id=${institution}::uuid
    UNION SELECT allocation_id,institution_id,module_id FROM business.master_commercial_decisions WHERE institution_id=${institution}::uuid
   ) SELECT s.allocation_id,s.institution_id,s.module_id,m.code AS module_code,
    (c.allocation_id IS NOT NULL) AS eligible,(a.allocation_id IS NOT NULL) AS active,
    d.action AS last_action,d.created_at AS decided_at,d.reason,
    CASE WHEN binding.allocation_id IS NULL THEN 'institution' ELSE 'screen' END AS scope_kind,binding.channel_id,binding.screen_id,
    COALESCE(im.enabled,false) AS manual_enabled,
    COALESCE(e.enabled,false) AS institution_enabled
    FROM sources s JOIN public.modules m ON m.id=s.module_id
    LEFT JOIN business.display_screen_allocations binding ON binding.allocation_id=s.allocation_id AND binding.institution_id=s.institution_id
    LEFT JOIN business.master_commercial_candidates c ON c.allocation_id=s.allocation_id AND c.institution_id=s.institution_id AND c.module_id=s.module_id
    LEFT JOIN business.master_commercial_active a ON a.allocation_id=s.allocation_id AND a.institution_id=s.institution_id AND a.module_id=s.module_id
    LEFT JOIN LATERAL (SELECT action,created_at,reason FROM business.master_commercial_decisions WHERE allocation_id=s.allocation_id ORDER BY created_at DESC,id DESC LIMIT 1)d ON true
    LEFT JOIN public.institution_modules im ON im.institution_id=s.institution_id AND im.module_id=s.module_id
    LEFT JOIN business.master_effective_institution_modules e ON e.institution_id=s.institution_id AND e.module_id=s.module_id
    ORDER BY s.module_id,s.allocation_id LIMIT 200`;
  return reply({items:rows,limit:200,scope:'institution',individual_access:false});
 }
 if(request.method!=='POST')return reply({error:'Método não permitido'},405);
 if(!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')||''))return reply({error:'Envie JSON'},415);
 let b;try{const raw=await request.text();if(raw.length>4096)return reply({error:'Dados excedem o limite'},413);b=JSON.parse(raw);}catch{return reply({error:'JSON inválido'},400);}
 if(!b||b.confirmed!==true||!uuid(b.allocation_id)||!uuid(b.request_id)||!['approve','revoke'].includes(b.action)||typeof b.reason!=='string'||!b.reason.trim()||b.reason.trim().length>300)return reply({error:'Confirme origem, decisão e justificativa'},400);
 try{
 const rows=await sql`SELECT * FROM business.master_decide_commercial(${actor.userId}::uuid,${b.allocation_id}::uuid,${institution}::uuid,${b.action},${b.reason.trim()},${b.request_id}::uuid)`;
 if(!rows.length)return reply({error:'Origem indisponível, inelegível ou operação divergente'},409);
 return reply({item:rows[0],scope:'institution',individual_access:false,manual_permissions_changed:false},rows[0].reused?200:201);
 }catch(e){if(e?.code==='23505'||e?.code==='40001')return reply({error:'Operação concorrente; consulte a origem e tente novamente com o mesmo identificador'},409);throw e;}
}
