import {validDiaryYear,diaryToday} from "./agenda-class-diary.js";
const reply=(b,s=200,c={})=>new Response(JSON.stringify(b),{status:s,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...c}});
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const date=(x,y)=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&x.slice(0,4)===String(y)&&Number.isFinite(+new Date(x+"T00:00:00Z"))&&new Date(x+"T00:00:00Z").toISOString().slice(0,10)===x;
const str=(x,max,required=false)=>typeof x==="string"&&x.trim().length<=max&&(!required||x.trim().length>0);
export const curriculumSources={bncc:"https://basenacionalcomum.mec.gov.br/a-base",computacao:"https://basenacionalcomum.mec.gov.br/historico/"};
export function validateCurriculumItem(b,y){
 if(!b||!date(b.period_start,y)||!date(b.period_end,y)||b.period_start>b.period_end||!str(b.object,3000,true)||!str(b.competence??"",2000)||!str(b.strategy??"",3000)||!Number.isInteger(b.expected_lessons)||b.expected_lessons<0||b.expected_lessons>500||!Array.isArray(b.skills)||b.skills.length>30)return null;
 const seen=new Set(),skills=[];
 for(const h of b.skills){if(!h||!["bncc","computacao","local"].includes(h.framework)||!str(h.code,40,true)||!str(h.description,1500,true))return null;const code=h.code.trim().toUpperCase();if(!/^[A-Z0-9][A-Z0-9._/-]{0,39}$/.test(code))return null;const key=h.framework+":"+code;if(seen.has(key))return null;seen.add(key);skills.push({framework:h.framework,code,description:h.description.trim()});}
 return {object:b.object.trim(),competence:(b.competence??"").trim(),strategy:(b.strategy??"").trim(),expected_lessons:b.expected_lessons,skills};
}
export function curriculumCoverage(items,entries){
 const confirmed=entries.filter(e=>e.confirmed_at),linked=confirmed.filter(e=>e.items?.length),actual=new Map(),skills=new Map(),worked=new Set();
 for(const p of items)for(const h of p.content.skills)skills.set(h.framework+":"+h.code,h);
 for(const e of linked)for(const p of e.items){const row=actual.get(p.id)??{dates:0,lessons:0};row.dates++;row.lessons+=Number(e.lesson_count);actual.set(p.id,row);for(const h of p.content.skills)worked.add(h.framework+":"+h.code);}
 return {planned_items:items.length,worked_items:items.filter(p=>actual.has(p.id)).length,planned_skills:skills.size,worked_skills:[...skills.keys()].filter(k=>worked.has(k)).length,confirmed_dates:confirmed.length,linked_dates:linked.length,unlinked_dates:confirmed.length-linked.length,by_item:items.map(p=>({id:p.id,...(actual.get(p.id)??{dates:0,lessons:0})}))};
}
export async function handleDiaryCurriculum(request,url,sql,{institution,user,manager,teacher},cors,clock){
 if(!manager&&!teacher)return reply({error:"Acesso restrito à gestão e docentes"},403,cors);
 const year=url.searchParams.get("year"),assignment=url.searchParams.get("assignment_id");
 if(!validDiaryYear(year)||!uuid(assignment))return reply({error:"Ano ou atribuição inválida"},400,cors);
 const y=Number(year),today=diaryToday(clock);
 const authorized=await sql`SELECT a.id,a.grade,a.classroom,a.subject,a.teacher_user_id,a.active FROM public.agenda_teaching_assignments a WHERE a.id=${assignment}::uuid AND a.institution_id=${institution}::uuid AND a.academic_year=${y} AND (${manager} OR a.teacher_user_id=${user}::uuid)`;
 if(!authorized.length)return reply({error:"Atribuição não autorizada"},403,cors);
 const a=authorized[0],can_plan=a.active&&(manager||a.teacher_user_id===user),can_link=a.active&&a.teacher_user_id===user;
 if(request.method==="GET"){
  const items=await sql`SELECT p.*,EXISTS(SELECT 1 FROM public.agenda_curriculum_links l JOIN public.agenda_daily_entries e ON e.id=l.entry_id WHERE e.assignment_id=p.assignment_id AND l.items @> jsonb_build_array(jsonb_build_object('id',p.id))) AS linked,EXISTS(SELECT 1 FROM public.agenda_diary_closures c WHERE c.assignment_id=p.assignment_id AND c.status IN ('submitted','closed') AND c.period_start<=p.period_end AND c.period_end>=p.period_start) AS locked FROM public.agenda_curriculum_items p WHERE p.assignment_id=${assignment}::uuid ORDER BY p.period_start,p.id`;
  const entries=await sql`SELECT e.id AS entry_id,e.agenda_date,d.lesson_count,d.taught_content,d.confirmed_at,COALESCE(l.items,'[]'::jsonb) AS items,EXISTS(SELECT 1 FROM public.agenda_diary_closures c WHERE c.assignment_id=e.assignment_id AND c.status IN ('submitted','closed') AND e.agenda_date BETWEEN c.period_start AND c.period_end) AS locked,(e.author_id=${user}::uuid AND d.confirmed_by=${user}::uuid) AS owned FROM public.agenda_daily_entries e JOIN public.agenda_class_diary d ON d.entry_id=e.id LEFT JOIN public.agenda_curriculum_links l ON l.entry_id=e.id WHERE e.assignment_id=${assignment}::uuid AND e.agenda_date>=make_date(${y},1,1) AND e.agenda_date<make_date(${y}+1,1,1) ORDER BY e.agenda_date`;
  const prior=can_plan&&y>2027?await sql`SELECT p.id,p.period_start,p.period_end,p.content,t.grade,t.classroom,t.academic_year FROM public.agenda_curriculum_items p JOIN public.agenda_teaching_assignments t ON t.id=p.assignment_id WHERE t.institution_id=${institution}::uuid AND t.academic_year=${y-1} AND t.teacher_user_id=${a.teacher_user_id}::uuid AND lower(btrim(t.subject))=lower(btrim(${a.subject}::text)) AND lower(btrim(t.grade))=lower(btrim(${a.grade}::text)) ORDER BY t.classroom,p.period_start,p.id LIMIT 200`:[];
  return reply({selected:a,year:y,today,can_plan,can_link,items,entries,prior,coverage:curriculumCoverage(items,entries),sources:curriculumSources},200,cors);
 }
 if(request.method!=="POST")return reply({error:"Método não permitido"},405,cors);
 const b=await request.json().catch(()=>null);
 if(b?.action==="plan"){
  if(!can_plan)return reply({error:"Planejamento não autorizado"},403,cors);
  const content=validateCurriculumItem(b,y);if(!content||b.id&&!uuid(b.id))return reply({error:"Revise período, objeto, habilidades e quantidade de aulas"},400,cors);
  const result=b.id?await sql`WITH changed AS (UPDATE public.agenda_curriculum_items p SET period_start=${b.period_start}::date,period_end=${b.period_end}::date,content=${JSON.stringify(content)}::jsonb,updated_by=${user}::uuid,updated_at=now() FROM public.agenda_teaching_assignments a WHERE p.id=${b.id}::uuid AND p.assignment_id=a.id AND a.id=${assignment}::uuid AND a.institution_id=${institution}::uuid AND a.academic_year=${y} AND a.active=true AND (${manager} OR a.teacher_user_id=${user}::uuid) RETURNING p.*), audit AS (INSERT INTO public.agenda_curriculum_history(assignment_id,actor_id,kind,snapshot) SELECT assignment_id,${user}::uuid,'plan',to_jsonb(changed) FROM changed RETURNING id) SELECT id FROM changed`:await sql`WITH changed AS (INSERT INTO public.agenda_curriculum_items(assignment_id,period_start,period_end,content,updated_by) SELECT id,${b.period_start}::date,${b.period_end}::date,${JSON.stringify(content)}::jsonb,${user}::uuid FROM public.agenda_teaching_assignments WHERE id=${assignment}::uuid AND institution_id=${institution}::uuid AND academic_year=${y} AND active=true AND (${manager} OR teacher_user_id=${user}::uuid) RETURNING *), audit AS (INSERT INTO public.agenda_curriculum_history(assignment_id,actor_id,kind,snapshot) SELECT assignment_id,${user}::uuid,'plan',to_jsonb(changed) FROM changed RETURNING id) SELECT id FROM changed`;
  return result.length?reply({saved:true,id:result[0].id},200,cors):reply({error:"Item não disponível"},403,cors);
 }
 if(b?.action==="link"){
  if(!can_link)return reply({error:"Somente o docente responsável vincula aulas"},403,cors);
  if(!uuid(b.entry_id)||b.confirmed!==true||!Array.isArray(b.item_ids)||b.item_ids.length>20||!b.item_ids.every(uuid)||new Set(b.item_ids.map(x=>x.toLowerCase())).size!==b.item_ids.length)return reply({error:"Selecione até 20 itens distintos e confirme o vínculo"},400,cors);
  const result=await sql`WITH source AS (SELECT e.id FROM public.agenda_daily_entries e JOIN public.agenda_class_diary d ON d.entry_id=e.id JOIN public.agenda_teaching_assignments a ON a.id=e.assignment_id WHERE e.id=${b.entry_id}::uuid AND a.id=${assignment}::uuid AND a.institution_id=${institution}::uuid AND a.academic_year=${y} AND a.active AND a.teacher_user_id=${user}::uuid AND e.author_id=${user}::uuid AND d.confirmed_by=${user}::uuid AND e.agenda_date<=${today}::date), changed AS (INSERT INTO public.agenda_curriculum_links(entry_id,items,updated_by) SELECT id,${JSON.stringify(b.item_ids.map(id=>({id})))}::jsonb,${user}::uuid FROM source ON CONFLICT(entry_id) DO UPDATE SET items=EXCLUDED.items,updated_by=EXCLUDED.updated_by,updated_at=now() RETURNING *), audit AS (INSERT INTO public.agenda_curriculum_history(assignment_id,actor_id,kind,snapshot) SELECT ${assignment}::uuid,${user}::uuid,'link',to_jsonb(changed) FROM changed RETURNING id) SELECT entry_id FROM changed`;
  return result.length?reply({saved:true},200,cors):reply({error:"Aula confirmada não autorizada"},403,cors);
 }
 return reply({error:"Ação inválida"},400,cors);
}
