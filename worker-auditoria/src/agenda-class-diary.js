import {readMonth} from "./agenda-read-window.js";
// P0: aproveita a agenda existente, sem inferir aulas realizadas.
const reply=(body,status=200,cors={})=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...cors}});
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
export const validDiaryYear=x=>typeof x==="string"&&/^\d{4}$/.test(x)&&Number(x)>=2027&&Number(x)<=2100;
export function validDiaryConfirmation(b){
 return !!b&&uuid(b.entry_id)&&b.confirmed===true&&Number.isInteger(b.lesson_count)&&b.lesson_count>=1&&b.lesson_count<=20&&typeof b.taught_content==="string"&&b.taught_content.trim().length>0&&b.taught_content.trim().length<=24000;
}
// Relógio interno injetável nos testes; nenhuma data de confirmação é aceita da requisição.
export function diaryToday(clock=()=>new Date()){
 const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Fortaleza",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(clock());
 const part=k=>parts.find(p=>p.type===k).value;
 return part("year")+"-"+part("month")+"-"+part("day");
}
// P1: lote explícito, no máximo 100 datas, sem sobrescrever registros existentes.
export function validateDiaryImport(b,today){
 if(!b||!uuid(b.assignment_id)||!validDiaryYear(String(b.year))||b.confirmed!==true||!["manual","csv"].includes(b.source)||!Array.isArray(b.rows)||b.rows.length<1||b.rows.length>100)return null;
 const dates=new Set(),rows=[];
 for(const row of b.rows){
  const day=row?.date;
  if(typeof day!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(day)||day.slice(0,4)!==String(b.year)||day>today||dates.has(day))return null;
  const parsed=new Date(day+"T00:00:00Z");
  if(!Number.isFinite(+parsed)||parsed.toISOString().slice(0,10)!==day||!Number.isInteger(row.lesson_count)||row.lesson_count<1||row.lesson_count>20||typeof row.taught_content!=="string"||!row.taught_content.trim()||row.taught_content.trim().length>12000)return null;
  dates.add(day);rows.push({day,lesson_count:row.lesson_count,taught_content:row.taught_content.trim()});
 }
 return rows;
}
export async function handleClassDiary(request,url,sql,{institution,user,manager,teacher,name},cors,clock){
 const today=diaryToday(clock);
 if(!manager&&!teacher)return reply({error:"Acesso restrito ao docente e à gestão"},403,cors);
 if(request.method==="GET"){
  const raw=url.searchParams.get("year"),assignment=url.searchParams.get("assignment_id");
  if(!validDiaryYear(raw)||assignment&&!uuid(assignment))return reply({error:"Informe ano letivo a partir de 2027 e atribuição válida"},400,cors);
  const year=Number(raw),compact=url.searchParams.get("compact")==="1"&&!!assignment,window=readMonth(url.searchParams.get("month"),year);if(!window)return reply({error:"Mês inválido para o ano letivo"},400,cors);
  if(compact){
    // The selected assignment is constrained in SQL; no cached scope. JSON dates
    // and UTC ISO timestamps are kept compatible with the ordinary route.
    const result=await sql`WITH selected AS (SELECT a.id,a.grade,a.classroom,a.subject,a.academic_year,a.active,a.teacher_user_id,(a.active AND a.teacher_user_id=${user}::uuid) AS can_import,COALESCE(NULLIF(u.display_name,''),'Docente') AS teacher_name
      FROM public.agenda_teaching_assignments a JOIN public.app_users u ON u.id=a.teacher_user_id
      WHERE a.institution_id=${institution}::uuid AND a.academic_year=${year} AND (${manager} OR a.teacher_user_id=${user}::uuid) AND a.id=${assignment}::uuid),
      entries AS (SELECT e.id AS entry_id,e.agenda_date,e.status AS editorial_status,
       CASE WHEN e.author_id=${user}::uuid AND a.teacher_user_id=${user}::uuid THEN CASE WHEN e.status='approved' THEN COALESCE(e.review_content,e.content) ELSE e.content END ELSE NULL END AS source_content,
       d.lesson_count,d.taught_content,CASE WHEN d.confirmed_at IS NULL THEN NULL ELSE to_char(d.confirmed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END AS confirmed_at,
       COALESCE((SELECT l.items FROM public.agenda_curriculum_links l WHERE l.entry_id=e.id),'[]'::jsonb) AS curriculum_items,
       CASE WHEN d.entry_id IS NOT NULL THEN e.updated_at>d.source_updated_at ELSE false END AS source_changed,
       locked.value AS locked,(a.active AND e.author_id=${user}::uuid AND a.teacher_user_id=${user}::uuid AND e.agenda_date<=${today}::date AND NOT locked.value) AS can_confirm
       FROM selected a JOIN public.agenda_daily_entries e ON e.assignment_id=a.id
       LEFT JOIN public.agenda_class_diary d ON d.entry_id=e.id
       CROSS JOIN LATERAL (SELECT EXISTS(SELECT 1 FROM public.agenda_diary_closures c WHERE c.assignment_id=a.id AND c.status IN ('submitted','closed') AND e.agenda_date BETWEEN c.period_start AND c.period_end) AS value) locked
       WHERE e.agenda_date>=COALESCE(${window.from}::date,make_date(${year},1,1)) AND e.agenda_date<COALESCE(${window.to}::date,make_date(${year}+1,1,1))
       AND (${manager} OR (a.teacher_user_id=${user}::uuid AND e.author_id=${user}::uuid)))
      SELECT (SELECT row_to_json(selected) FROM selected) AS selected,COALESCE((SELECT json_agg(entries ORDER BY agenda_date,entry_id) FROM entries),'[]'::json) AS entries`;
    const r=result[0];if(!r?.selected)return reply({error:"Atribuição não autorizada neste ano letivo"},403,cors);
    return reply({institution:{id:institution,name},year,assignments:[r.selected],selected:r.selected,entries:r.entries,compact:true},200,cors);
  }
  const assignments=await sql`SELECT a.id,a.grade,a.classroom,a.subject,a.academic_year,a.active,a.teacher_user_id,(a.active AND a.teacher_user_id=${user}::uuid) AS can_import,COALESCE(NULLIF(u.display_name,''),'Docente') AS teacher_name
    FROM public.agenda_teaching_assignments a JOIN public.app_users u ON u.id=a.teacher_user_id
    WHERE a.institution_id=${institution}::uuid AND a.academic_year=${year} AND (${manager} OR a.teacher_user_id=${user}::uuid) AND (NOT ${compact}::boolean OR a.id=${assignment||null}::uuid)
    ORDER BY a.grade,a.classroom,a.subject,u.display_name,a.id`;
  if(!assignment)return reply({institution:{id:institution,name},year,assignments,entries:[],selected:null},200,cors);
  const selected=assignments.find(a=>a.id===assignment);
  if(!selected)return reply({error:"Atribuição não autorizada neste ano letivo"},403,cors);
  const entries=await sql`SELECT e.id AS entry_id,e.agenda_date,e.status AS editorial_status,
    CASE WHEN e.author_id=${user}::uuid AND a.teacher_user_id=${user}::uuid THEN
      CASE WHEN e.status='approved' THEN COALESCE(e.review_content,e.content) ELSE e.content END
    ELSE NULL END AS source_content,
    d.lesson_count,d.taught_content,d.confirmed_at,COALESCE((SELECT l.items FROM public.agenda_curriculum_links l WHERE l.entry_id=e.id),'[]'::jsonb) AS curriculum_items,
    CASE WHEN d.entry_id IS NOT NULL THEN e.updated_at>d.source_updated_at ELSE false END AS source_changed,
    EXISTS(SELECT 1 FROM public.agenda_diary_closures c WHERE c.assignment_id=a.id AND c.status IN ('submitted','closed') AND e.agenda_date BETWEEN c.period_start AND c.period_end) AS locked,
    (a.active AND e.author_id=${user}::uuid AND a.teacher_user_id=${user}::uuid AND e.agenda_date<=${today}::date AND NOT EXISTS(SELECT 1 FROM public.agenda_diary_closures c WHERE c.assignment_id=a.id AND c.status IN ('submitted','closed') AND e.agenda_date BETWEEN c.period_start AND c.period_end)) AS can_confirm
    FROM public.agenda_daily_entries e JOIN public.agenda_teaching_assignments a ON a.id=e.assignment_id
    LEFT JOIN public.agenda_class_diary d ON d.entry_id=e.id
    WHERE a.id=${assignment}::uuid AND a.institution_id=${institution}::uuid AND a.academic_year=${year}
      AND e.agenda_date>=COALESCE(${window.from}::date,make_date(${year},1,1)) AND e.agenda_date<COALESCE(${window.to}::date,make_date(${year}+1,1,1))
      AND (${manager} OR (a.teacher_user_id=${user}::uuid AND e.author_id=${user}::uuid))
    ORDER BY e.agenda_date,e.id`;
  return reply({institution:{id:institution,name},year,assignments,selected,entries,...(compact?{compact:true}:{})},200,cors);
 }
 if(request.method==="POST"){
  const b=await request.json().catch(()=>null),rows=validateDiaryImport(b,today);
  if(!rows)return reply({error:"Informe de 1 a 100 datas distintas, válidas, de 2027 em diante, não futuras, com 1 a 20 aulas e confirmação explícita"},400,cors);
  const result=await sql`WITH authorized AS (
    SELECT id FROM public.agenda_teaching_assignments WHERE id=${b.assignment_id}::uuid AND institution_id=${institution}::uuid AND teacher_user_id=${user}::uuid AND academic_year=${Number(b.year)} AND active=true
  ), input AS (
    SELECT * FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r(day date,lesson_count integer,taught_content text)
  ), created AS (
    INSERT INTO public.agenda_daily_entries(assignment_id,author_id,agenda_date,content)
    SELECT a.id,${user}::uuid,i.day,jsonb_build_object('classContent',i.taught_content,'classActivity','','homeActivity','') FROM authorized a CROSS JOIN input i
    ON CONFLICT(assignment_id,agenda_date) DO NOTHING RETURNING *
  ), editorial_history AS (
    INSERT INTO public.agenda_daily_entry_history(entry_id,actor_id,snapshot) SELECT id,${user}::uuid,to_jsonb(c)||jsonb_build_object('origin','class_diary_'||${b.source}::text) FROM created c RETURNING entry_id
  ), confirmed AS (
    INSERT INTO public.agenda_class_diary(entry_id,confirmed_by,lesson_count,taught_content,source_updated_at)
    SELECT c.id,${user}::uuid,i.lesson_count,i.taught_content,c.updated_at FROM created c JOIN input i ON i.day=c.agenda_date RETURNING *
  ), audited AS (
    INSERT INTO public.agenda_class_diary_history(entry_id,actor_id,snapshot) SELECT entry_id,${user}::uuid,to_jsonb(c)||jsonb_build_object('origin',${b.source}::text) FROM confirmed c RETURNING entry_id
  )
  SELECT EXISTS(SELECT 1 FROM authorized) AS authorized,
    (SELECT count(*)::int FROM audited) AS imported,
    (SELECT count(*)::int FROM editorial_history) AS editorial_created,
    COALESCE((SELECT jsonb_agg(to_char(i.day,'YYYY-MM-DD') ORDER BY i.day) FROM input i WHERE NOT EXISTS(SELECT 1 FROM created c WHERE c.agenda_date=i.day)),'[]'::jsonb) AS skipped`;
  const row=result[0];
  if(!row.authorized)return reply({error:"Atribuição ativa do docente não encontrada neste ano"},403,cors);
  return reply({imported:row.imported,skipped:row.skipped},200,cors);
 }
 if(request.method==="PATCH"){
  // A gestão consulta, mas não confirma aulas em nome de outro professor.
  if(!teacher&&!manager)return reply({error:"Confirmação restrita ao docente responsável"},403,cors);
  const b=await request.json().catch(()=>null);
  if(!validDiaryConfirmation(b))return reply({error:"Confirme o conteúdo efetivamente ministrado e informe de 1 a 20 aulas"},400,cors);
  const rows=await sql`WITH source AS (
    SELECT e.id,e.updated_at FROM public.agenda_daily_entries e JOIN public.agenda_teaching_assignments a ON a.id=e.assignment_id
    WHERE e.id=${b.entry_id}::uuid AND a.institution_id=${institution}::uuid AND a.active=true AND a.teacher_user_id=${user}::uuid AND e.author_id=${user}::uuid
      AND a.academic_year>=2027 AND a.academic_year<=2100 AND EXTRACT(YEAR FROM e.agenda_date)=a.academic_year
      AND e.agenda_date<=${today}::date
  ), changed AS (
    INSERT INTO public.agenda_class_diary(entry_id,confirmed_by,lesson_count,taught_content,source_updated_at)
    SELECT id,${user}::uuid,${b.lesson_count},${b.taught_content.trim()},updated_at FROM source
    ON CONFLICT(entry_id) DO UPDATE SET confirmed_by=EXCLUDED.confirmed_by,lesson_count=EXCLUDED.lesson_count,taught_content=EXCLUDED.taught_content,source_updated_at=EXCLUDED.source_updated_at,confirmed_at=now()
    RETURNING *
  ), audited AS (
    INSERT INTO public.agenda_class_diary_history(entry_id,actor_id,snapshot) SELECT entry_id,${user}::uuid,to_jsonb(changed) FROM changed RETURNING entry_id
  )
  SELECT changed.entry_id,changed.lesson_count,changed.taught_content,changed.confirmed_at FROM changed JOIN audited USING(entry_id)`;
  return rows.length?reply(rows[0],200,cors):reply({error:"Registro não disponível para confirmação: confira autoria, data e ano letivo"},403,cors);
 }
 return reply({error:"Método não permitido"},405,cors);
}
