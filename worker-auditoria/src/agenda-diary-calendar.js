import {validDiaryYear,diaryToday} from "./agenda-class-diary.js";
const reply=(body,status=200,cors={})=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...cors}});
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const dayOK=(x,y)=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&x.slice(0,4)===String(y)&&Number.isFinite(+new Date(x+"T00:00:00Z"))&&new Date(x+"T00:00:00Z").toISOString().slice(0,10)===x;
const reason=x=>typeof x==="string"&&x.trim().length>0&&x.trim().length<=200;
const weekday=x=>Number.isInteger(x)&&x>=1&&x<=7;
const time=x=>typeof x==="string"&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x);
const minutes=x=>Number(x.slice(0,2))*60+Number(x.slice(3));
function slotsOK(slots){
 if(!Array.isArray(slots)||slots.length>20)return null;
 const out=[];
 for(const s of slots){if(!s||!time(s.start)||!time(s.end)||s.end<=s.start)return null;out.push({start:s.start,end:s.end})}
 out.sort((a,b)=>a.start.localeCompare(b.start));
 return out.some((s,i)=>i>0&&s.start<out[i-1].end)?null:out;
}
export function validateCalendar(c,year){
 if(!c||!dayOK(c.start,year)||!dayOK(c.end,year)||c.start>c.end||!Array.isArray(c.exceptions)||c.exceptions.length>366)return null;
 const seen=new Set(),exceptions=[];
 for(const e of c.exceptions){
  if(!e||!dayOK(e.date,year)||e.date<c.start||e.date>c.end||seen.has(e.date)||!reason(e.reason)||!["closed","replacement"].includes(e.kind)||e.kind==="replacement"&&!weekday(e.weekday))return null;
  seen.add(e.date);exceptions.push({date:e.date,kind:e.kind,reason:e.reason.trim(),...(e.kind==="replacement"?{weekday:e.weekday}:{})});
 }
 return {start:c.start,end:c.end,exceptions:exceptions.sort((a,b)=>a.date.localeCompare(b.date))};
}
export function validateSchedule(c,year){
 if(!c||!Array.isArray(c.weekly)||c.weekly.length>7||!Array.isArray(c.exceptions)||c.exceptions.length>366)return null;
 const seen=new Set(),weekly=[],exceptions=[],dates=new Set();
 for(const w of c.weekly){if(!w||!weekday(w.weekday)||seen.has(w.weekday))return null;const slots=slotsOK(w.slots);if(!slots)return null;seen.add(w.weekday);weekly.push({weekday:w.weekday,slots})}
 for(const e of c.exceptions){if(!e||!dayOK(e.date,year)||dates.has(e.date)||!reason(e.reason))return null;const slots=slotsOK(e.slots);if(!slots)return null;dates.add(e.date);exceptions.push({date:e.date,reason:e.reason.trim(),slots})}
 return {weekly:weekly.sort((a,b)=>a.weekday-b.weekday),exceptions:exceptions.sort((a,b)=>a.date.localeCompare(b.date))};
}
export function calculateDiaryPlan(calendar,schedule,entries,today){
 if(!calendar||!schedule)return {configured:false,rows:[],totals:null};
 const global=new Map(calendar.exceptions.map(e=>[e.date,e])),weekly=new Map(schedule.weekly.map(e=>[e.weekday,e.slots])),specific=new Map(schedule.exceptions.map(e=>[e.date,e])),actual=new Map(entries.map(e=>[e.agenda_date,e]));
 const totals={expected_lessons:0,expected_minutes:0,elapsed_lessons:0,confirmed_lessons:0,missing_dates:0,unconfirmed_dates:0,partial_dates:0,extra_dates:0,unplanned_dates:0,changed_dates:0},rows=[];
 for(let d=new Date(calendar.start+"T00:00:00Z"),end=new Date(calendar.end+"T00:00:00Z");d<=end;d.setUTCDate(d.getUTCDate()+1)){
  const date=d.toISOString().slice(0,10),g=global.get(date),s=specific.get(date),wd=g?.kind==="replacement"?g.weekday:(d.getUTCDay()||7);
  const slots=g?.kind==="closed"?[]:(s?.slots??weekly.get(wd)??[]),planned=slots.length,expected_minutes=slots.reduce((n,x)=>n+minutes(x.end)-minutes(x.start),0),e=actual.get(date),confirmed=e?.confirmed_at?Number(e.lesson_count):0;
  totals.expected_lessons+=planned;totals.expected_minutes+=expected_minutes;totals.confirmed_lessons+=confirmed;
  let status="no_class";
  if(date>today)status=planned?"future":"no_class";
  else{
   totals.elapsed_lessons+=planned;
   if(planned&&!e){status="missing";totals.missing_dates++}
   else if(planned&&!e.confirmed_at){status="unconfirmed";totals.unconfirmed_dates++}
   else if(e&&e.confirmed_at&&e.source_changed){status="changed";totals.changed_dates++;if(confirmed<planned)totals.partial_dates++;else if(confirmed>planned)totals.extra_dates++}
   else if(planned&&confirmed<planned){status="partial";totals.partial_dates++}
   else if(confirmed>planned){status="extra";totals.extra_dates++}
   else if(planned)status="complete";
   else if(e){status=e.confirmed_at?"extra":"unplanned";if(!e.confirmed_at)totals.unplanned_dates++}
  }
  if(planned||g||s||e)rows.push({date,planned,expected_minutes,confirmed,has_entry:!!e,source_changed:!!e?.source_changed,status,reason:[g?.reason,s?.reason].filter(Boolean).join(" · "),slots});
  actual.delete(date);
 }
 for(const [date,e] of actual){const confirmed=e.confirmed_at?Number(e.lesson_count):0;totals.confirmed_lessons+=confirmed;let status="future";if(date<=today){if(confirmed)totals.extra_dates++;else totals.unplanned_dates++;if(confirmed&&e.source_changed){totals.changed_dates++;status="changed"}else status=confirmed?"extra":"unplanned"}rows.push({date,planned:0,expected_minutes:0,confirmed,has_entry:true,source_changed:!!e.source_changed,status,reason:"Fora do período letivo",slots:[]})}
 return {configured:true,rows:rows.sort((a,b)=>a.date.localeCompare(b.date)),totals};
}
export async function handleDiaryCalendar(request,url,sql,{institution,user,manager,teacher,name},cors,clock){
 if(!manager&&!teacher)return reply({error:"Acesso restrito à gestão e docentes"},403,cors);
 const raw=url.searchParams.get("year"),assignment=url.searchParams.get("assignment_id");
 if(!validDiaryYear(raw)||assignment&&!uuid(assignment))return reply({error:"Ano letivo ou atribuição inválida"},400,cors);
 const year=Number(raw),today=diaryToday(clock),summaryOnly=request.method==="GET"&&url.searchParams.get("summary")==="1";
 if(summaryOnly&&!assignment)return reply({error:"Selecione uma atribuição"},400,cors);
 const assignments=await sql`SELECT a.id,a.grade,a.classroom,a.subject,a.active,a.teacher_user_id,COALESCE(NULLIF(u.display_name,''),'Docente') AS teacher_name FROM public.agenda_teaching_assignments a JOIN public.app_users u ON u.id=a.teacher_user_id WHERE a.institution_id=${institution}::uuid AND a.academic_year=${year} AND (${manager} OR a.teacher_user_id=${user}::uuid) AND (NOT ${summaryOnly}::boolean OR a.id=${assignment||null}::uuid) ORDER BY a.grade,a.classroom,a.subject,u.display_name,a.id`;
 const selected=assignment?assignments.find(a=>a.id===assignment):null;
 if(assignment&&!selected)return reply({error:"Atribuição não autorizada"},403,cors);
 if(request.method==="GET"){
  const cal=await sql`SELECT config,updated_at FROM public.agenda_school_calendars WHERE institution_id=${institution}::uuid AND academic_year=${year}`;
  const calendar=cal[0]?.config??null;
  const schedules=selected?await sql`SELECT config,updated_at FROM public.agenda_class_schedules WHERE assignment_id=${assignment}::uuid`:[];
  const schedule=schedules[0]?.config??null;
  const entries=selected?await sql`SELECT e.agenda_date,d.lesson_count,(d.confirmed_at IS NOT NULL) AS confirmed_at,COALESCE(e.updated_at>d.source_updated_at,false) AS source_changed FROM public.agenda_daily_entries e LEFT JOIN public.agenda_class_diary d ON d.entry_id=e.id WHERE e.assignment_id=${assignment}::uuid AND e.agenda_date>=make_date(${year},1,1) AND e.agenda_date<make_date(${year}+1,1,1)`:[];
  const normalized=entries.map(e=>({...e,agenda_date:e.agenda_date instanceof Date?e.agenda_date.toISOString().slice(0,10):String(e.agenda_date).slice(0,10)}));
  const plan=calculateDiaryPlan(calendar,schedule,normalized,today);
  if(summaryOnly){
   if(!selected)return reply({error:"Selecione uma atribuição"},400,cors);
   return reply({institution:{id:institution,name},year,today,selected:{id:selected.id},calendar_configured:!!calendar,schedule_configured:!!schedule,plan:{configured:plan.configured,totals:plan.totals??null}},200,cors);
  }
  return reply({institution:{id:institution,name},year,today,manager,assignments,selected,calendar,schedule,plan},200,cors);
 }
 if(request.method!=="PUT")return reply({error:"Método não permitido"},405,cors);
 if(!manager)return reply({error:"Somente a gestão configura calendário e horários"},403,cors);
 const b=await request.json().catch(()=>null);
 if(b?.kind==="calendar"){
  const config=validateCalendar(b.config,year);if(!config)return reply({error:"Calendário inválido: revise período e exceções"},400,cors);
  await sql`WITH changed AS (INSERT INTO public.agenda_school_calendars(institution_id,academic_year,config,updated_by) VALUES(${institution}::uuid,${year},${JSON.stringify(config)}::jsonb,${user}::uuid) ON CONFLICT(institution_id,academic_year) DO UPDATE SET config=EXCLUDED.config,updated_by=EXCLUDED.updated_by,updated_at=now() RETURNING *) INSERT INTO public.agenda_calendar_history(institution_id,academic_year,actor_id,snapshot) SELECT institution_id,academic_year,${user}::uuid,to_jsonb(changed) FROM changed`;
  return reply({saved:true},200,cors);
 }
 if(b?.kind==="schedule"&&selected){
  if(!selected.active)return reply({error:"Atribuição inativa: somente consulta"},403,cors);
  const config=validateSchedule(b.config,year);if(!config)return reply({error:"Horários inválidos: verifique dias, horários e sobreposições"},400,cors);
  const written=await sql`WITH changed AS (INSERT INTO public.agenda_class_schedules(assignment_id,config,updated_by) SELECT id,${JSON.stringify(config)}::jsonb,${user}::uuid FROM public.agenda_teaching_assignments WHERE id=${assignment}::uuid AND institution_id=${institution}::uuid AND academic_year=${year} AND active=true ON CONFLICT(assignment_id) DO UPDATE SET config=EXCLUDED.config,updated_by=EXCLUDED.updated_by,updated_at=now() RETURNING *) INSERT INTO public.agenda_calendar_history(institution_id,academic_year,assignment_id,actor_id,snapshot) SELECT ${institution}::uuid,${year},assignment_id,${user}::uuid,to_jsonb(changed) FROM changed RETURNING id`;
  return written.length?reply({saved:true},200,cors):reply({error:"Atribuição indisponível"},409,cors);
 }
 return reply({error:"Configuração inválida"},400,cors);
}
