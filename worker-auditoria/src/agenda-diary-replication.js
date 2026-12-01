import {validDiaryYear,diaryToday} from "./agenda-class-diary.js";
const reply=(body,status=200,cors={})=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...cors}});
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
export function validateReplication(b,year,today){
 if(!b||!uuid(b.source_entry_id)||b.confirmed!==true||!Array.isArray(b.targets)||b.targets.length<1||b.targets.length>50)return null;
 const seen=new Set(),rows=[];
 for(const t of b.targets){
  const day=t?.date;
  if(!uuid(t?.assignment_id)||typeof day!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(day)||day.slice(0,4)!==String(year)||day>today||t.confirmed!==true||!Number.isInteger(t.lesson_count)||t.lesson_count<1||t.lesson_count>20||typeof t.taught_content!=="string"||!t.taught_content.trim()||t.taught_content.trim().length>12000)return null;
  const d=new Date(day+"T00:00:00Z"),key=t.assignment_id.toLowerCase()+":"+day;
  if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==day||seen.has(key))return null;
  seen.add(key);rows.push({assignment_id:t.assignment_id,day,lesson_count:t.lesson_count,taught_content:t.taught_content.trim()});
 }
 return rows;
}
export async function handleDiaryReplication(request,url,sql,{institution,user,manager,teacher},cors,clock){
 if(!teacher&&!manager)return reply({error:"Acesso restrito ao docente responsável"},403,cors);
 const raw=url.searchParams.get("year");if(!validDiaryYear(raw))return reply({error:"Ano letivo inválido"},400,cors);
 const year=Number(raw),today=diaryToday(clock);
 if(request.method==="GET"){
  const source=url.searchParams.get("source_entry_id");
  if(!uuid(source))return reply({error:"Selecione uma aula confirmada"},400,cors);
  const rows=await sql`SELECT e.id,e.agenda_date,a.id AS assignment_id,a.subject,a.grade,a.classroom,d.lesson_count,d.taught_content,d.confirmed_at
   FROM public.agenda_daily_entries e JOIN public.agenda_class_diary d ON d.entry_id=e.id JOIN public.agenda_teaching_assignments a ON a.id=e.assignment_id
   WHERE e.id=${source}::uuid AND a.institution_id=${institution}::uuid AND a.academic_year=${year} AND a.teacher_user_id=${user}::uuid AND e.author_id=${user}::uuid AND d.confirmed_by=${user}::uuid AND e.agenda_date<=${today}::date`;
  if(!rows.length)return reply({error:"Aula de origem não autorizada"},403,cors);
  const origin=rows[0];
  const targets=await sql`SELECT id,grade,classroom,subject FROM public.agenda_teaching_assignments WHERE institution_id=${institution}::uuid AND academic_year=${year} AND teacher_user_id=${user}::uuid AND active=true AND id<>${origin.assignment_id}::uuid AND lower(btrim(subject))=lower(btrim(${origin.subject}::text)) ORDER BY grade,classroom,id`;
  return reply({source:origin,targets,today},200,cors);
 }
 if(request.method!=="POST")return reply({error:"Método não permitido"},405,cors);
 const b=await request.json().catch(()=>null),rows=validateReplication(b,year,today);
 if(!rows)return reply({error:"Confirme individualmente de 1 a 50 destinos, datas distintas por turma, não futuras, conteúdo e quantidade de aulas"},400,cors);
 const result=await sql`WITH source AS (
   SELECT e.id,a.id AS assignment_id,a.subject FROM public.agenda_daily_entries e JOIN public.agenda_class_diary d ON d.entry_id=e.id JOIN public.agenda_teaching_assignments a ON a.id=e.assignment_id
   WHERE e.id=${b.source_entry_id}::uuid AND a.institution_id=${institution}::uuid AND a.academic_year=${year} AND a.teacher_user_id=${user}::uuid AND e.author_id=${user}::uuid AND d.confirmed_by=${user}::uuid AND e.agenda_date<=${today}::date
 ), input AS (
   SELECT * FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r(assignment_id uuid,day date,lesson_count integer,taught_content text)
 ), eligible AS (
   SELECT i.* FROM input i JOIN public.agenda_teaching_assignments a ON a.id=i.assignment_id CROSS JOIN source s
   WHERE a.institution_id=${institution}::uuid AND a.academic_year=${year} AND a.teacher_user_id=${user}::uuid AND a.active=true AND a.id<>s.assignment_id AND lower(btrim(a.subject))=lower(btrim(s.subject))
 ), allowed AS (
   SELECT EXISTS(SELECT 1 FROM source) AND (SELECT count(*) FROM eligible)=(SELECT count(*) FROM input) AS ok
 ), created AS (
   INSERT INTO public.agenda_daily_entries(assignment_id,author_id,agenda_date,content)
   SELECT i.assignment_id,${user}::uuid,i.day,jsonb_build_object('classContent',i.taught_content,'classActivity','','homeActivity','') FROM eligible i CROSS JOIN allowed a WHERE a.ok
   ON CONFLICT(assignment_id,agenda_date) DO NOTHING RETURNING *
 ), editorial_history AS (
   INSERT INTO public.agenda_daily_entry_history(entry_id,actor_id,snapshot)
   SELECT id,${user}::uuid,to_jsonb(c)||jsonb_build_object('origin','class_diary_replication','source_entry_id',${b.source_entry_id}::uuid) FROM created c RETURNING entry_id
 ), confirmed AS (
   INSERT INTO public.agenda_class_diary(entry_id,confirmed_by,lesson_count,taught_content,source_updated_at)
   SELECT c.id,${user}::uuid,i.lesson_count,i.taught_content,c.updated_at FROM created c JOIN eligible i ON i.assignment_id=c.assignment_id AND i.day=c.agenda_date RETURNING *
 ), audited AS (
   INSERT INTO public.agenda_class_diary_history(entry_id,actor_id,snapshot)
   SELECT entry_id,${user}::uuid,to_jsonb(c)||jsonb_build_object('origin','replication','source_entry_id',${b.source_entry_id}::uuid) FROM confirmed c RETURNING entry_id
 )
 SELECT (SELECT ok FROM allowed) AS authorized,(SELECT count(*)::int FROM audited) AS created,(SELECT count(*)::int FROM editorial_history) AS editorial_created,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('assignment_id',i.assignment_id,'date',to_char(i.day,'YYYY-MM-DD')) ORDER BY i.day,i.assignment_id) FROM input i WHERE NOT EXISTS(SELECT 1 FROM created c WHERE c.assignment_id=i.assignment_id AND c.agenda_date=i.day)),'[]'::jsonb) AS skipped`;
 const row=result[0];if(!row.authorized)return reply({error:"Origem ou destino não autorizado. Nenhuma aula foi replicada."},403,cors);
 return reply({created:row.created,skipped:row.skipped},200,cors);
}
