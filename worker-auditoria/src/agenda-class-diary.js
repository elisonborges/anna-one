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
export async function handleClassDiary(request,url,sql,{institution,user,manager,teacher,name},cors,clock){
 const today=diaryToday(clock);
 if(!manager&&!teacher)return reply({error:"Acesso restrito ao docente e à gestão"},403,cors);
 if(request.method==="GET"){
  const raw=url.searchParams.get("year"),assignment=url.searchParams.get("assignment_id");
  if(!validDiaryYear(raw)||assignment&&!uuid(assignment))return reply({error:"Informe ano letivo a partir de 2027 e atribuição válida"},400,cors);
  const year=Number(raw);
  const assignments=await sql`SELECT a.id,a.grade,a.classroom,a.subject,a.academic_year,a.active,a.teacher_user_id,COALESCE(NULLIF(u.display_name,''),'Docente') AS teacher_name
    FROM public.agenda_teaching_assignments a JOIN public.app_users u ON u.id=a.teacher_user_id
    WHERE a.institution_id=${institution}::uuid AND a.academic_year=${year} AND (${manager} OR a.teacher_user_id=${user}::uuid)
    ORDER BY a.grade,a.classroom,a.subject,u.display_name,a.id`;
  if(!assignment)return reply({institution:{id:institution,name},year,assignments,entries:[],selected:null},200,cors);
  const selected=assignments.find(a=>a.id===assignment);
  if(!selected)return reply({error:"Atribuição não autorizada neste ano letivo"},403,cors);
  const entries=await sql`SELECT e.id AS entry_id,e.agenda_date,e.status AS editorial_status,
    CASE WHEN e.author_id=${user}::uuid AND a.teacher_user_id=${user}::uuid THEN
      CASE WHEN e.status='approved' THEN COALESCE(e.review_content,e.content) ELSE e.content END
    ELSE NULL END AS source_content,
    d.lesson_count,d.taught_content,d.confirmed_at,
    CASE WHEN d.entry_id IS NOT NULL THEN e.updated_at>d.source_updated_at ELSE false END AS source_changed,
    (a.active AND e.author_id=${user}::uuid AND a.teacher_user_id=${user}::uuid AND e.agenda_date<=${today}::date) AS can_confirm
    FROM public.agenda_daily_entries e JOIN public.agenda_teaching_assignments a ON a.id=e.assignment_id
    LEFT JOIN public.agenda_class_diary d ON d.entry_id=e.id
    WHERE a.id=${assignment}::uuid AND a.institution_id=${institution}::uuid AND a.academic_year=${year}
      AND e.agenda_date>=make_date(${year},1,1) AND e.agenda_date<make_date(${year}+1,1,1)
      AND (${manager} OR (a.teacher_user_id=${user}::uuid AND e.author_id=${user}::uuid))
    ORDER BY e.agenda_date,e.id`;
  return reply({institution:{id:institution,name},year,assignments,selected,entries},200,cors);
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
