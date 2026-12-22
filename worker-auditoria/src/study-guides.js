import {handleAgendaOperations} from "./agenda-operations.js";
import {handleReviewer} from "./agenda-reviewer.js";
import {editorialAIProvider,suggestEditorialText} from "./agenda-editorial-ai.js";
import {agendaArchiveYear} from "./agenda-archive.js";
import { neon } from "@neondatabase/serverless";
import { verifyBearer } from "./auth.js";
import {institutionalReport,validReportPeriod} from "./agenda-institutional-report.js";
import {agendaPendingTasks} from "./agenda-pending-tasks.js";
import {handleClassDiary} from "./agenda-class-diary.js";
import {readMonth,readPage} from "./agenda-read-window.js";
import {handleDiaryCalendar} from "./agenda-diary-calendar.js";
import {handleDiaryReplication} from "./agenda-diary-replication.js";
import {handleDiaryClosure} from "./agenda-diary-closure.js";
import {handleDiaryCurriculum} from "./agenda-diary-curriculum.js";
import {handleDiaryInteroperability} from "./agenda-diary-interoperability.js";
import {handleAssignmentImport} from "./agenda-assignment-import.js";

const reply=(body,status=200,cors={})=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...cors}});
const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const clean=(v,n)=>typeof v==="string"?v.trim().slice(0,n):"";
const date=x=>x==null||x===""||typeof x==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x);
export async function handleStudyGuides(request,env,cors,url,sqlFactory=neon){
  let identity;
  try{identity=await verifyBearer(request,env,{cachePublicKeys:true})}catch{return reply({error:"Autenticação central necessária"},401,cors)}
  if(!env.DATABASE_URL)return reply({error:"Banco central indisponível"},503,cors);
  const sql=sqlFactory(env.DATABASE_URL),user=identity.userId;
  try{
    let grants,isMaster=false;
    const requested=url.searchParams.get("institution_id"),rootRoute=url.pathname==="/v1/agenda/study-guides";
    if(requested&&!rootRoute){
      if(!uuid(requested))return reply({error:"Instituição não autorizada"},403,cors);
      // All operational links supply a scope. Authorize that one institution in
      // one indexed query; do not enumerate every institution or cache grants.
      const rows=await sql`SELECT i.id AS institution_id,i.name,CASE WHEN a.is_master THEN 'master' WHEN m.role='technician' AND up.agenda_reviewer=true THEN 'reviewer' ELSE m.role::text END AS role,a.is_master
       FROM public.institutions i CROSS JOIN (SELECT EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=${user}::uuid) AS is_master) a
       LEFT JOIN public.memberships m ON m.institution_id=i.id AND m.user_id=${user}::uuid AND m.active=true
       LEFT JOIN public.modules mo ON mo.code='agenda' AND mo.status='available'
       LEFT JOIN public.institution_modules im ON im.institution_id=i.id AND im.module_id=mo.id AND im.enabled=true
       LEFT JOIN public.institutions parent ON parent.id=i.parent_institution_id
       LEFT JOIN business.master_effective_institution_modules pim ON pim.institution_id=parent.id AND pim.module_id=mo.id
       LEFT JOIN public.user_module_permissions up ON up.institution_id=i.id AND up.module_id=mo.id AND up.user_id=m.user_id
       WHERE i.id=${requested}::uuid AND i.status='active' AND (a.is_master OR (
        m.user_id IS NOT NULL AND im.module_id IS NOT NULL AND (parent.id IS NULL OR (parent.status='active' AND pim.enabled=true))
        AND ((m.role='institution_admin' AND NOT EXISTS(SELECT 1 FROM public.user_module_permissions p WHERE p.institution_id=i.id AND p.user_id=m.user_id)) OR up.enabled=true)))`;
      isMaster=rows.some(r=>r.is_master===true);grants=rows.map(({is_master,...g})=>g);
    }else{
    const master=await sql`SELECT EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=${user}::uuid) AS ok`;
    isMaster=master[0]?.ok===true;
    grants=isMaster?await sql`SELECT id AS institution_id,name,'master' AS role FROM public.institutions WHERE status='active' ORDER BY name`:await sql`SELECT m.institution_id,CASE WHEN m.role='technician' AND up.agenda_reviewer=true THEN 'reviewer' ELSE m.role END AS role,i.name FROM public.memberships m
      JOIN public.institutions i ON i.id=m.institution_id
      JOIN public.institution_modules im ON im.institution_id=i.id AND im.enabled=true
      JOIN public.modules mo ON mo.id=im.module_id AND mo.code='agenda' AND mo.status='available'
      LEFT JOIN public.institutions parent ON parent.id=i.parent_institution_id
      LEFT JOIN business.master_effective_institution_modules pim ON pim.institution_id=parent.id AND pim.module_id=mo.id
      LEFT JOIN public.user_module_permissions up ON up.institution_id=i.id AND up.module_id=mo.id AND up.user_id=m.user_id
      WHERE m.user_id=${user}::uuid AND m.active=true AND i.status='active'
        AND (parent.id IS NULL OR (parent.status='active' AND pim.enabled=true))
        AND ((m.role='institution_admin' AND NOT EXISTS(
          SELECT 1 FROM public.user_module_permissions p WHERE p.institution_id=i.id AND p.user_id=m.user_id
        )) OR up.enabled=true)`;
    }
    if(!grants.length)return isMaster&&request.method==="GET"&&url.pathname==="/v1/agenda/study-guides"?reply({is_master:true,manager:true,institution:null,institutions:[],guides:[],subjects:[]},200,cors):reply({error:isMaster?"Cadastre uma instituição antes de criar roteiros":"Sem acesso institucional à Agenda"},403,cors);
    const institution=url.searchParams.get("institution_id")||grants[0].institution_id;
    const grant=grants.find(g=>g.institution_id===institution);
    if(!grant)return reply({error:"Instituição não autorizada"},403,cors);
    const manager=isMaster||["institution_admin","manager","coordinator","coordenacao","coordenador"].includes(grant.role);
    const base="/v1/agenda/study-guides";
    const reviewer=grant.role==="reviewer";
    if(url.pathname===base+"/reviewer")return await handleReviewer(request,url,sql,{institution,user,manager,reviewer},cors,env);
    if(url.pathname===base+"/operations-status"){if(!requested)return reply({error:"Selecione a instituição"},400,cors);return await handleAgendaOperations(request,sql,{institution,user,master:isMaster,admin:grant.role==="institution_admin"},cors,env);}
    if(reviewer)return reply({error:"Perfil Revisor: acesso exclusivo à fila de revisão"},403,cors);
    // O técnico com Agenda liberada é operador exclusivo de reprografia nesta instituição.
    const printOperator=!isMaster&&grant.role==="technician";
    const printRoute=url.pathname===base+"/print-jobs";
    const printOperation=printRoute&&["GET","PATCH"].includes(request.method);
    if(url.pathname===base+"/pending-tasks"){
      if(request.method!=="GET")return reply({error:"Método não permitido"},405,cors);
      const teacher=grant.role==="teacher";
      if(!manager&&!teacher&&!printOperator)return reply({error:"Perfil não autorizado"},403,cors);
      const page=readPage(url.searchParams);if(!page)return reply({error:"Paginação inválida"},400,cors);
      const tasks=await agendaPendingTasks(sql,institution,user,manager,teacher,printOperator,page);
      return reply({institution:{id:institution,name:grant.name},role:grant.role,...tasks},200,cors);
    }
    if(printOperator&&!printOperation)return reply({error:"Perfil Reprografia: acesso exclusivo à fila e confirmação de cópias"},403,cors);
    // Lista mínima de vínculos do docente, sem conteúdo de aulas e sem dados de colegas.
    // Read-only annual archive. Not a full database dump; no restore endpoint.
    if(url.pathname===base+"/archive-year"){
      if(!isMaster&&grant.role!=="institution_admin")return reply({error:"Arquivo restrito ao Master ou administrador institucional"},403,cors);
      if(request.method!=="GET")return reply({error:"Método não permitido"},405,cors);
      const raw=url.searchParams.get("year");
      if(!url.searchParams.get("institution_id")||!/^\d{4}$/.test(raw||"")||Number(raw)<2027||Number(raw)>2100)return reply({error:"Informe instituição e ano entre 2027 e 2100"},400,cors);
      const r=await agendaArchiveYear(sql,institution,Number(raw),user);return reply(r,r.status,cors);
    }
    if(url.pathname===base+"/my-assignments"){
      if(request.method!=="GET")return reply({error:"Método não permitido"},405,cors);
      if(grant.role!=="teacher")return reply({error:"Acesso exclusivo ao docente"},403,cors);
      const assignments=await sql`SELECT id,academic_year,grade,classroom,subject FROM public.agenda_teaching_assignments WHERE institution_id=${institution}::uuid AND teacher_user_id=${user}::uuid AND active=true ORDER BY academic_year DESC,grade,classroom,subject,id`;
      return reply({institution:{id:institution,name:grant.name},assignments},200,cors);
    }
    if(url.pathname===base+"/class-diary/calendar"){
      return await handleDiaryCalendar(request,url,sql,{institution,user,manager,teacher:grant.role==="teacher",name:grant.name},cors);
    }
    if(url.pathname===base+"/class-diary/replicate"){
      return await handleDiaryReplication(request,url,sql,{institution,user,manager,teacher:grant.role==="teacher"},cors);
    }
    if(url.pathname===base+"/class-diary/closure"){
      return await handleDiaryClosure(request,url,sql,{institution,user,manager,teacher:grant.role==="teacher"},cors);
    }
    if(url.pathname===base+"/class-diary/curriculum"){
      return await handleDiaryCurriculum(request,url,sql,{institution,user,manager,teacher:grant.role==="teacher"},cors);
    }
    if(url.pathname===base+"/class-diary/interoperability"){
      return await handleDiaryInteroperability(request,url,sql,{institution,user,manager},cors);
    }
    if(url.pathname===base+"/class-diary"){
      return await handleClassDiary(request,url,sql,{institution,user,manager,teacher:grant.role==="teacher",name:grant.name},cors);
    }
    if(url.pathname===base+"/institutional-report"){
      if(!manager)return reply({error:"Acesso restrito à gestão institucional"},403,cors);
      if(request.method!=="GET")return reply({error:"Método não permitido"},405,cors);
      const from=url.searchParams.get("from"),to=url.searchParams.get("to");
      if(!validReportPeriod(from,to))return reply({error:"Informe datas válidas, com intervalo de até 366 dias"},400,cors);
      const report=await institutionalReport(sql,institution,from,to);
      return reply({institution:{id:institution,name:grant.name},period:{from,to},...report},200,cors);
    }
    if(url.pathname===base+"/guide-print"){
      if(!manager)return reply({error:"Acesso restrito à coordenação"},403,cors);
      if(request.method!=="POST")return reply({error:"Método não permitido"},405,cors);
      const b=await request.json().catch(()=>null);
      if(!uuid(b?.guide_id)||!Number.isInteger(b.copies)||b.copies<1||b.copies>500)return reply({error:"Roteiro ou cópias inválidos"},400,cors);
      const rows=await sql`WITH source AS (SELECT g.id,g.grade,g.classroom,g.title,g.period,g.academic_year,g.updated_at,jsonb_agg(jsonb_build_object('id',s.id,'subject',s.subject,'exam_date',s.exam_date,'topics',s.topics,'materials',s.materials) ORDER BY s.exam_date NULLS LAST,s.subject,s.id) AS entries FROM public.agenda_study_guides g JOIN public.agenda_study_guide_subjects s ON s.guide_id=g.id WHERE g.id=${b.guide_id}::uuid AND g.institution_id=${institution}::uuid AND g.status='published' GROUP BY g.id HAVING bool_and(s.status='approved')) INSERT INTO public.agenda_print_jobs(institution_id,approved_by,grade,classroom,agenda_date,snapshot,copies) SELECT ${institution}::uuid,${user}::uuid,grade,classroom,(updated_at AT TIME ZONE 'America/Fortaleza')::date,jsonb_build_object('kind','study_guide','guide_id',id,'institution',${grant.name}::text,'title',title,'period',period,'academic_year',academic_year,'entries',entries),${b.copies} FROM source ON CONFLICT DO NOTHING RETURNING id`;
      return rows.length?reply(rows[0],201,cors):reply({error:"Roteiro não publicado, incompleto ou já liberado"},409,cors);
    }
    if(url.pathname===base+"/guide-suggest"){
      if(!manager)return reply({error:"Acesso restrito à revisão"},403,cors);
      if(request.method!=="POST")return reply({error:"Método não permitido"},405,cors);
      if(!editorialAIProvider(env))return reply({error:"IA não configurada; revisão manual disponível"},503,cors);
      const b=await request.json().catch(()=>null);
      if(!uuid(b?.id))return reply({error:"Disciplina inválida"},400,cors);
      const rows=await sql`SELECT s.topics,s.materials FROM public.agenda_study_guide_subjects s JOIN public.agenda_study_guides g ON g.id=s.guide_id WHERE s.id=${b.id}::uuid AND g.institution_id=${institution}::uuid AND g.status IN ('open','review') AND s.status='submitted'`;
      if(!rows.length)return reply({error:"Disciplina indisponível"},404,cors);
      const result=await suggestEditorialText(env,rows[0],{topics:20000,materials:20000});
      return reply(result,result.status,cors);
    }
    if(printRoute){
      if(!manager&&!printOperator)return reply({error:"Acesso restrito à coordenação e reprografia"},403,cors);
      if(!["GET","POST","PATCH"].includes(request.method))return reply({error:"Método não permitido"},405,cors);
      if(request.method==="POST"&&!manager)return reply({error:"Liberação restrita à coordenação"},403,cors);
      if(request.method==="GET"){
        const jobs=await sql`SELECT j.*,COALESCE((SELECT sum(e.copies) FROM public.agenda_print_events e WHERE e.job_id=j.id),0) AS printed_copies FROM public.agenda_print_jobs j WHERE institution_id=${institution}::uuid ORDER BY created_at DESC LIMIT 100`;
        return reply({jobs},200,cors);
      }
      const b=await request.json().catch(()=>null);
      if(!Number.isInteger(b?.copies)||b.copies<1||b.copies>500)return reply({error:"Quantidade inválida"},400,cors);
      if(request.method==="POST"){
        const grade=clean(b.grade,100),classroom=clean(b.classroom,100),day=b.day;
        if(!grade||typeof day!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Array.isArray(b.entry_ids)||!b.entry_ids.length||!b.entry_ids.every(uuid))return reply({error:"Turma, data ou conferência inválida"},400,cors);
        const rows=await sql`WITH source AS (SELECT e.id,e.status,a.subject,e.review_content AS content FROM public.agenda_daily_entries e JOIN public.agenda_teaching_assignments a ON a.id=e.assignment_id WHERE a.institution_id=${institution}::uuid AND a.grade=${grade} AND a.classroom=${classroom} AND e.agenda_date=${day}::date), snapshot AS (SELECT jsonb_agg(jsonb_build_object('id',id,'subject',subject,'content',content) ORDER BY subject,id) AS entries FROM source HAVING count(*)>0 AND bool_and(status='approved') AND array_agg(id ORDER BY id)=ARRAY(SELECT DISTINCT x FROM unnest(${b.entry_ids}::uuid[]) AS x ORDER BY x)) INSERT INTO public.agenda_print_jobs(institution_id,approved_by,grade,classroom,agenda_date,snapshot,copies) SELECT ${institution}::uuid,${user}::uuid,${grade},${classroom},${day}::date,jsonb_build_object('institution',${grant.name}::text,'entries',entries),${b.copies} FROM snapshot ON CONFLICT DO NOTHING RETURNING id`;
        return rows.length?reply(rows[0],201,cors):reply({error:"Documento já liberado ou conteúdo alterado; confira novamente"},409,cors);
      }
      if(request.method==="PATCH"&&uuid(b.id)&&b.confirmed===true){
        if(b.event_id!==undefined&&!uuid(b.event_id))return reply({error:"Identificador da confirmação inválido"},400,cors);
        const rows=await sql`INSERT INTO public.agenda_print_events(id,job_id,actor_id,copies) SELECT COALESCE(${b.event_id||null}::uuid,gen_random_uuid()),id,${user}::uuid,${b.copies} FROM public.agenda_print_jobs WHERE id=${b.id}::uuid AND institution_id=${institution}::uuid ON CONFLICT(id) DO NOTHING RETURNING id`;
        if(rows.length)return reply({saved:true,event_id:rows[0].id},200,cors);
        if(b.event_id){
          const existing=await sql`SELECT e.id,e.copies FROM public.agenda_print_events e JOIN public.agenda_print_jobs j ON j.id=e.job_id WHERE e.id=${b.event_id}::uuid AND e.job_id=${b.id}::uuid AND e.actor_id=${user}::uuid AND j.institution_id=${institution}::uuid`;
          if(existing.length)return Number(existing[0].copies)===b.copies?reply({saved:true,event_id:b.event_id,repeated:true},200,cors):reply({error:"Confirmação já registrada com outra quantidade"},409,cors);
        }
        return reply({error:"Documento ou confirmação indisponível"},404,cors);
      }
      return reply({error:"Ação inválida"},400,cors);
    }
    if(url.pathname===base+"/daily-entries/suggest"){
      if(!manager)return reply({error:"Acesso restrito à revisão"},403,cors);
      if(request.method!=="POST")return reply({error:"Método não permitido"},405,cors);
      if(!editorialAIProvider(env))return reply({error:"Serviço de IA não configurado; revisão humana disponível"},503,cors);
      const b=await request.json().catch(()=>null);
      if(!uuid(b?.id))return reply({error:"Registro inválido"},400,cors);
      const rows=await sql`SELECT e.content FROM public.agenda_daily_entries e JOIN public.agenda_teaching_assignments a ON a.id=e.assignment_id WHERE e.id=${b.id}::uuid AND a.institution_id=${institution}::uuid AND e.status='submitted'`;
      if(!rows.length)return reply({error:"Registro indisponível"},404,cors);
      const result=await suggestEditorialText(env,rows[0].content,{classContent:12000,classActivity:12000,homeActivity:12000});
      return reply(result,result.status,cors);
    }
    if(url.pathname===base+"/daily-entries/compile"){
      if(!manager)return reply({error:"Acesso restrito à coordenação"},403,cors);
      if(request.method!=="GET")return reply({error:"Método não permitido"},405,cors);
      const day=url.searchParams.get("day"),grade=clean(url.searchParams.get("grade"),100),classroom=clean(url.searchParams.get("classroom"),100);
      if(!day||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!grade)return reply({error:"Informe turma e data"},400,cors);
      const rows=await sql`SELECT e.id,e.status,a.subject,CASE WHEN e.status='approved' THEN e.review_content ELSE NULL END AS content FROM public.agenda_daily_entries e JOIN public.agenda_teaching_assignments a ON a.id=e.assignment_id WHERE a.institution_id=${institution}::uuid AND a.grade=${grade} AND a.classroom=${classroom} AND e.agenda_date=${day}::date ORDER BY a.subject,e.id`;
      const missing=await sql`SELECT a.subject,CASE WHEN a.academic_year>=2027 AND c.config IS NOT NULL AND s.config IS NOT NULL THEN jsonb_array_length(public.agenda_diary_day_slots(c.config,s.config,${day}::date)) ELSE NULL END AS planned FROM public.agenda_teaching_assignments a LEFT JOIN public.agenda_school_calendars c ON c.institution_id=a.institution_id AND c.academic_year=a.academic_year LEFT JOIN public.agenda_class_schedules s ON s.assignment_id=a.id WHERE a.institution_id=${institution}::uuid AND a.grade=${grade} AND a.classroom=${classroom} AND a.academic_year=EXTRACT(YEAR FROM ${day}::date) AND a.active=true AND NOT EXISTS(SELECT 1 FROM public.agenda_daily_entries e WHERE e.assignment_id=a.id AND e.agenda_date=${day}::date) ORDER BY a.subject,a.id`;
      return reply({institution:grant.name,grade,classroom,day,entries:rows.filter(r=>r.status==='approved'),pending:rows.filter(r=>r.status!=='approved').length,missing_subjects:[...new Set(missing.map(r=>r.subject))],scheduled_missing_subjects:[...new Set(missing.filter(r=>Number(r.planned)>0).map(r=>r.subject))],unconfigured_subjects:[...new Set(missing.filter(r=>r.planned===null).map(r=>r.subject))]},200,cors);
    }
    if(url.pathname===base+"/daily-entries"){
      if(request.method==="GET"){
        const window=readMonth(url.searchParams.get("month")),page=readPage(url.searchParams),entry=url.searchParams.get("entry_id");if(!window||!page||entry&&!uuid(entry))return reply({error:"Período ou paginação inválidos"},400,cors);
        const summaryOnly=url.searchParams.get("summary")==="1"&&!entry;
        let assignments,entries;
        if(summaryOnly){
          // One round trip for the compact list and the current user's active assignments.
          // Exact record details still use the previous restricted query, never this summary.
          const result=await sql`WITH own AS (SELECT id,grade,classroom,subject,academic_year FROM public.agenda_teaching_assignments WHERE institution_id=${institution}::uuid AND active=true AND teacher_user_id=${user}::uuid), listed AS (SELECT e.id,e.assignment_id,e.author_id,e.agenda_date,e.status,a.grade,a.classroom,a.subject,true AS summary_only FROM public.agenda_daily_entries e JOIN public.agenda_teaching_assignments a ON a.id=e.assignment_id WHERE a.institution_id=${institution}::uuid AND (e.author_id=${user}::uuid OR (${manager} AND e.status<>'draft')) AND (${window.from}::date IS NULL OR e.agenda_date>=${window.from}::date AND e.agenda_date<${window.to}::date) ORDER BY e.agenda_date DESC,e.id DESC LIMIT ${page.limit+(page.paged?1:0)} OFFSET ${page.offset})
          SELECT COALESCE((SELECT json_agg(own ORDER BY grade,classroom,subject,id) FROM own),'[]'::json) AS assignments,COALESCE((SELECT json_agg(listed ORDER BY agenda_date DESC,id DESC) FROM listed),'[]'::json) AS entries`;
          assignments=result[0].assignments;entries=result[0].entries;
        }else{
          assignments=await sql`SELECT id,grade,classroom,subject,academic_year FROM public.agenda_teaching_assignments WHERE institution_id=${institution}::uuid AND active=true AND teacher_user_id=${user}::uuid ORDER BY grade,classroom,subject,id`;
          entries=await sql`SELECT e.*,a.grade,a.classroom,a.subject FROM public.agenda_daily_entries e JOIN public.agenda_teaching_assignments a ON a.id=e.assignment_id WHERE a.institution_id=${institution}::uuid AND (e.author_id=${user}::uuid OR (${manager} AND e.status<>'draft')) AND (${entry}::uuid IS NULL OR e.id=${entry}::uuid) AND (${window.from}::date IS NULL OR e.agenda_date>=${window.from}::date AND e.agenda_date<${window.to}::date) ORDER BY e.agenda_date DESC,e.id DESC LIMIT ${page.limit+(page.paged?1:0)} OFFSET ${page.offset}`;
        }
        const has_more=page.paged&&entries.length>page.limit;
        return reply({assignments,entries:has_more?entries.slice(0,page.limit):entries,manager,...(page.paged?{pagination:{offset:page.offset,limit:page.limit,has_more}}:{})},200,cors);
      }
      const b=await request.json().catch(()=>null);
      const fields=v=>({classContent:clean(v?.classContent,12000),classActivity:clean(v?.classActivity,12000),homeActivity:clean(v?.homeActivity,12000)});
      if(request.method==="POST"){
        if(!uuid(b?.assignment_id)||typeof b.agenda_date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(b.agenda_date))return reply({error:"Registro inválido"},400,cors);
        const content=fields(b.content);
        if(!Object.values(content).some(Boolean))return reply({error:"Preencha o conteúdo"},400,cors);
        const rows=await sql`WITH changed AS (INSERT INTO public.agenda_daily_entries(assignment_id,author_id,agenda_date,content) SELECT id,${user}::uuid,${b.agenda_date}::date,${JSON.stringify(content)}::jsonb FROM public.agenda_teaching_assignments WHERE id=${b.assignment_id}::uuid AND institution_id=${institution}::uuid AND teacher_user_id=${user}::uuid AND active=true AND academic_year=EXTRACT(YEAR FROM ${b.agenda_date}::date) ON CONFLICT(assignment_id,agenda_date) DO NOTHING RETURNING *) INSERT INTO public.agenda_daily_entry_history(entry_id,actor_id,snapshot) SELECT id,${user}::uuid,to_jsonb(changed) FROM changed RETURNING entry_id AS id`;
        return reply(rows.length?rows[0]:{error:"Vínculo inválido ou agenda já existente"},rows.length?201:409,cors);
      }
      if(request.method==="PATCH"){
        if(!uuid(b?.id))return reply({error:"Registro inválido"},400,cors);
        let rows;
        if(b.action==="save"||b.action==="submit"){
          const content=fields(b.content);
          if(!Object.values(content).some(Boolean))return reply({error:"Preencha o conteúdo"},400,cors);
          rows=await sql`WITH changed AS (UPDATE public.agenda_daily_entries e SET content=${JSON.stringify(content)}::jsonb,status=${b.action==="submit"?"submitted":"draft"},review_content=NULL,reviewer_id=NULL,review_note=NULL,updated_at=now() FROM public.agenda_teaching_assignments a WHERE a.id=e.assignment_id AND a.institution_id=${institution}::uuid AND a.active=true AND a.teacher_user_id=${user}::uuid AND e.author_id=${user}::uuid AND e.id=${b.id}::uuid AND e.status IN ('draft','needs_clarification') RETURNING e.*) INSERT INTO public.agenda_daily_entry_history(entry_id,actor_id,snapshot) SELECT id,${user}::uuid,to_jsonb(changed) FROM changed RETURNING entry_id AS id`;
        }else if(manager&&(b.action==="approve"||b.action==="return")){
          const content=fields(b.content),note=clean(b.note,2000);
          if(b.action==="return"&&!note||b.action==="approve"&&!Object.values(content).some(Boolean))return reply({error:"Informe revisão ou justificativa"},400,cors);
          rows=await sql`WITH changed AS (UPDATE public.agenda_daily_entries e SET status=${b.action==="approve"?"approved":"needs_clarification"},review_content=${JSON.stringify(content)}::jsonb,reviewer_id=${user}::uuid,review_note=${note},updated_at=now() FROM public.agenda_teaching_assignments a WHERE a.id=e.assignment_id AND a.institution_id=${institution}::uuid AND e.id=${b.id}::uuid AND e.status='submitted' RETURNING e.*) INSERT INTO public.agenda_daily_entry_history(entry_id,actor_id,snapshot) SELECT id,${user}::uuid,to_jsonb(changed) FROM changed RETURNING entry_id AS id`;
        }else return reply({error:"Ação não autorizada"},403,cors);
        return reply(rows.length?rows[0]:{error:"Registro indisponível para esta ação"},rows.length?200:409,cors);
      }
      return reply({error:"Método não permitido"},405,cors);
    }
    if(url.pathname===base+"/editorial-inbox"){
      if(request.method==="GET"){
        const documents=await sql`SELECT d.id,d.scheduled_at,d.read_at,j.grade,j.classroom,j.agenda_date,j.snapshot FROM public.agenda_editorial_delivery d JOIN public.agenda_print_jobs j ON j.id=d.job_id AND j.institution_id=d.institution_id WHERE d.institution_id=${institution}::uuid AND d.recipient_id=${user}::uuid AND d.cancelled_at IS NULL AND d.scheduled_at<=now() ORDER BY d.scheduled_at DESC LIMIT 100`;
        return reply({documents},200,cors);
      }
      if(request.method==="PATCH"){
        const b=await request.json().catch(()=>null);
        if(!uuid(b?.id))return reply({error:"Documento inválido"},400,cors);
        const rows=await sql`UPDATE public.agenda_editorial_delivery SET read_at=COALESCE(read_at,now()) WHERE id=${b.id}::uuid AND institution_id=${institution}::uuid AND recipient_id=${user}::uuid AND cancelled_at IS NULL AND scheduled_at<=now() RETURNING id`;
        return rows.length?reply({saved:true},200,cors):reply({error:"Documento indisponível"},404,cors);
      }
      return reply({error:"Método inválido"},405,cors);
    }
    if(url.pathname===base+"/editorial-distribution"){
      if(!manager)return reply({error:"Acesso restrito à coordenação"},403,cors);
      if(request.method==="GET"){
        const documents=await sql`SELECT id,grade,classroom,agenda_date,COALESCE(snapshot->>'kind','daily_agenda') AS kind,COALESCE(snapshot->>'title','Agenda diária') AS title,snapshot->>'academic_year' AS academic_year FROM public.agenda_print_jobs WHERE institution_id=${institution}::uuid ORDER BY created_at DESC LIMIT 100`;
        const recipients=await sql`SELECT DISTINCT m.user_id,u.display_name,m.role FROM public.memberships m JOIN public.app_users u ON u.id=m.user_id JOIN public.institution_modules im ON im.institution_id=m.institution_id AND im.enabled=true JOIN public.modules mo ON mo.id=im.module_id AND mo.code='agenda' AND mo.status='available' LEFT JOIN public.user_module_permissions up ON up.institution_id=m.institution_id AND up.module_id=mo.id AND up.user_id=m.user_id WHERE m.institution_id=${institution}::uuid AND m.active=true AND m.role IN ('teacher','institution_admin','manager','coordinator','coordenacao','coordenador') AND (up.enabled=true OR (m.role='institution_admin' AND NOT EXISTS(SELECT 1 FROM public.user_module_permissions p WHERE p.institution_id=m.institution_id AND p.user_id=m.user_id))) ORDER BY u.display_name`;
        const assignments=await sql`SELECT DISTINCT teacher_user_id AS user_id,grade,classroom,academic_year FROM public.agenda_teaching_assignments WHERE institution_id=${institution}::uuid AND active=true`;
        const history=await sql`SELECT d.id,d.scheduled_at,d.read_at,CASE WHEN d.cancelled_at IS NOT NULL THEN 'cancelled' WHEN d.read_at IS NOT NULL THEN 'read' WHEN d.scheduled_at<=now() THEN 'available' ELSE 'pending' END AS status,u.display_name,COALESCE(j.snapshot->>'title','Agenda diária') AS title,j.grade,j.classroom FROM public.agenda_editorial_delivery d JOIN public.agenda_print_jobs j ON j.id=d.job_id AND j.institution_id=d.institution_id JOIN public.app_users u ON u.id=d.recipient_id WHERE d.institution_id=${institution}::uuid ORDER BY d.created_at DESC LIMIT 200`;
        return reply({documents,recipients,assignments,history},200,cors);
      }
      const b=await request.json().catch(()=>null);
      if(request.method==="POST"){
        if(!uuid(b?.job_id)||!Array.isArray(b.recipient_ids)||!b.recipient_ids.length||b.recipient_ids.length>50||!b.recipient_ids.every(uuid)||typeof b.scheduled_at!=="string"||!Number.isFinite(Date.parse(b.scheduled_at)))return reply({error:"Agendamento inválido"},400,cors);
        if(new Set(b.recipient_ids.map(id=>id.toLowerCase())).size!==b.recipient_ids.length)return reply({error:"Destinatários repetidos"},400,cors);
        const rows=await sql`WITH eligible AS (SELECT DISTINCT j.institution_id,j.id AS job_id,m.user_id FROM public.agenda_print_jobs j JOIN public.memberships m ON m.institution_id=j.institution_id AND m.active=true JOIN public.institution_modules im ON im.institution_id=m.institution_id AND im.enabled=true JOIN public.modules mo ON mo.id=im.module_id AND mo.code='agenda' AND mo.status='available' LEFT JOIN public.user_module_permissions up ON up.institution_id=m.institution_id AND up.module_id=mo.id AND up.user_id=m.user_id WHERE j.id=${b.job_id}::uuid AND j.institution_id=${institution}::uuid AND m.user_id=ANY(${b.recipient_ids}::uuid[]) AND m.role IN ('teacher','institution_admin','manager','coordinator','coordenacao','coordenador') AND (up.enabled=true OR (m.role='institution_admin' AND NOT EXISTS(SELECT 1 FROM public.user_module_permissions p WHERE p.institution_id=m.institution_id AND p.user_id=m.user_id)))), valid AS (SELECT count(*)::int AS accepted FROM eligible), inserted AS (INSERT INTO public.agenda_editorial_delivery(institution_id,job_id,recipient_id,created_by,scheduled_at) SELECT institution_id,job_id,user_id,${user}::uuid,GREATEST(now(),${b.scheduled_at}::timestamptz) FROM eligible WHERE (SELECT accepted FROM valid)=${b.recipient_ids.length} ON CONFLICT DO NOTHING RETURNING id) SELECT (SELECT accepted FROM valid) AS accepted,(SELECT count(*)::int FROM inserted) AS queued`;
        const result=rows[0];
        if(result?.accepted!==b.recipient_ids.length)return reply({error:"Documento ou destinatário indisponível. Nenhum envio efetuado; atualize a lista."},409,cors);
        return reply({queued:result.queued,already_queued:result.accepted-result.queued},200,cors);
      }
      if(request.method==="PATCH"&&uuid(b?.id)&&b.action==="cancel"){
        const rows=await sql`UPDATE public.agenda_editorial_delivery SET cancelled_at=now() WHERE id=${b.id}::uuid AND institution_id=${institution}::uuid AND cancelled_at IS NULL AND read_at IS NULL AND scheduled_at>now() RETURNING id`;
        return rows.length?reply({saved:true},200,cors):reply({error:"Agendamento indisponível"},409,cors);
      }
      return reply({error:"Ação inválida"},400,cors);
    }
    if(url.pathname===base+"/distribution"){
      if(!manager)return reply({error:"Acesso restrito à coordenação"},403,cors);
      if(request.method==="GET"){
        const documents=await sql`SELECT id,content->'fields'->>'titulo' AS title FROM public.agenda_communications_central WHERE institution_id=${institution}::uuid AND status='approved' ORDER BY updated_at DESC LIMIT 100`;
        const recipients=await sql`SELECT DISTINCT m.user_id,u.display_name,m.role FROM public.memberships m
         JOIN public.app_users u ON u.id=m.user_id JOIN public.institutions i ON i.id=m.institution_id AND i.status='active'
         JOIN public.institution_modules im ON im.institution_id=i.id AND im.enabled=true JOIN public.modules mo ON mo.id=im.module_id AND mo.code='agenda' AND mo.status='available'
         LEFT JOIN public.institutions parent ON parent.id=i.parent_institution_id LEFT JOIN business.master_effective_institution_modules pim ON pim.institution_id=parent.id AND pim.module_id=mo.id
         LEFT JOIN public.user_module_permissions up ON up.institution_id=i.id AND up.module_id=mo.id AND up.user_id=m.user_id
         WHERE m.institution_id=${institution}::uuid AND m.active=true AND u.email IS NOT NULL AND u.email<>'' AND m.role IN ('teacher','institution_admin','manager','coordinator','coordenacao','coordenador')
         AND (parent.id IS NULL OR (parent.status='active' AND pim.enabled=true))
         AND (up.enabled=true OR (m.role='institution_admin' AND NOT EXISTS(SELECT 1 FROM public.user_module_permissions p WHERE p.institution_id=i.id AND p.user_id=m.user_id))) ORDER BY u.display_name`;
        const history=await sql`SELECT q.id,q.status,q.scheduled_at,q.sent_at,q.error,q.attempts,u.display_name,d.content->'fields'->>'titulo' AS title FROM public.agenda_distribution q JOIN public.app_users u ON u.id=q.recipient_id JOIN public.agenda_communications_central d ON d.id=q.document_id WHERE q.institution_id=${institution}::uuid ORDER BY q.created_at DESC LIMIT 200`;
        return reply({documents,recipients,history,delivery_enabled:env.AGENDA_DISTRIBUTION_ENABLED==="true"},200,cors);
      }
      const b=await request.json().catch(()=>null);
      if(request.method==="POST"){
        if(!uuid(b?.document_id)||!Array.isArray(b.recipient_ids)||!b.recipient_ids.length||b.recipient_ids.length>50||!b.recipient_ids.every(uuid)||!Number.isFinite(Date.parse(b.scheduled_at)))return reply({error:"Envio inválido"},400,cors);
        if(new Set(b.recipient_ids.map(id=>id.toLowerCase())).size!==b.recipient_ids.length)return reply({error:"Destinatários repetidos"},400,cors);
        const rows=await sql`WITH eligible AS (
         SELECT DISTINCT d.institution_id,d.id AS document_id,m.user_id FROM public.agenda_communications_central d
         JOIN public.institutions i ON i.id=d.institution_id AND i.status='active'
         JOIN public.memberships m ON m.institution_id=i.id AND m.active=true JOIN public.app_users u ON u.id=m.user_id
         JOIN public.institution_modules im ON im.institution_id=i.id AND im.enabled=true JOIN public.modules mo ON mo.id=im.module_id AND mo.code='agenda' AND mo.status='available'
         LEFT JOIN public.institutions parent ON parent.id=i.parent_institution_id LEFT JOIN business.master_effective_institution_modules pim ON pim.institution_id=parent.id AND pim.module_id=mo.id
         LEFT JOIN public.user_module_permissions up ON up.institution_id=i.id AND up.module_id=mo.id AND up.user_id=m.user_id
         WHERE d.id=${b.document_id}::uuid AND d.institution_id=${institution}::uuid AND d.status='approved' AND m.user_id=ANY(${b.recipient_ids}::uuid[]) AND u.email IS NOT NULL AND u.email<>''
         AND m.role IN ('teacher','institution_admin','manager','coordinator','coordenacao','coordenador')
         AND (parent.id IS NULL OR (parent.status='active' AND pim.enabled=true))
         AND (up.enabled=true OR (m.role='institution_admin' AND NOT EXISTS(SELECT 1 FROM public.user_module_permissions p WHERE p.institution_id=i.id AND p.user_id=m.user_id)))),
         valid AS (SELECT count(*)::int AS accepted FROM eligible),
         inserted AS (INSERT INTO public.agenda_distribution(institution_id,document_id,created_by,recipient_id,scheduled_at)
         SELECT institution_id,document_id,${user}::uuid,user_id,GREATEST(now(),${b.scheduled_at}::timestamptz) FROM eligible WHERE (SELECT accepted FROM valid)=${b.recipient_ids.length} ON CONFLICT DO NOTHING RETURNING id)
         SELECT (SELECT accepted FROM valid) AS accepted,(SELECT count(*)::int FROM inserted) AS queued`;
        const result=rows[0];if(result?.accepted!==b.recipient_ids.length)return reply({error:"Documento ou destinatário indisponível. Nenhum envio efetuado; atualize a lista."},409,cors);
        return reply({queued:result.queued,already_queued:result.accepted-result.queued},200,cors);
      }
      if(request.method==="PATCH"){
        if(!uuid(b?.id)||!["cancel","retry"].includes(b.action))return reply({error:"Ação inválida"},400,cors);
        const rows=await sql`UPDATE public.agenda_distribution SET status=CASE WHEN ${b.action}='cancel' THEN 'cancelled' ELSE 'pending' END,scheduled_at=now(),error=NULL WHERE id=${b.id}::uuid AND institution_id=${institution}::uuid AND ((${b.action}='cancel' AND status='pending') OR (${b.action}='retry' AND status='failed' AND attempts<3)) RETURNING id`;
        return rows.length?reply({saved:true},200,cors):reply({error:"Ação indisponível"},409,cors);
      }
    }
    if(url.pathname===base+"/communication-print"){
      if(!manager)return reply({error:"Acesso restrito à coordenação"},403,cors);
      if(request.method!=="POST")return reply({error:"Método não permitido"},405,cors);
      const b=await request.json().catch(()=>null);
      if(!uuid(b?.id)||!Number.isInteger(b.copies)||b.copies<1||b.copies>500)return reply({error:"Documento ou cópias inválidos"},400,cors);
      const rows=await sql`INSERT INTO public.agenda_print_jobs(institution_id,approved_by,grade,classroom,agenda_date,snapshot,copies) SELECT institution_id,${user}::uuid,COALESCE(content->'fields'->>'grade',''),COALESCE(content->'fields'->>'classroom',''),(updated_at AT TIME ZONE 'America/Fortaleza')::date,jsonb_build_object('kind','communication','document_id',id,'institution',${grant.name}::text,'title',content->'fields'->>'titulo','fields',content->'fields'),${b.copies} FROM public.agenda_communications_central WHERE id=${b.id}::uuid AND institution_id=${institution}::uuid AND status='approved' ON CONFLICT DO NOTHING RETURNING id`;
      return rows.length?reply(rows[0],201,cors):reply({error:"Documento não aprovado ou já liberado"},409,cors);
    }
    if(url.pathname===base+"/communication-suggest"){
      if(!manager)return reply({error:"Acesso restrito à revisão"},403,cors);
      if(request.method!=="POST")return reply({error:"Método não permitido"},405,cors);
      if(!editorialAIProvider(env))return reply({error:"IA não configurada; revisão manual disponível"},503,cors);
      const b=await request.json().catch(()=>null);
      if(!uuid(b?.id))return reply({error:"Documento inválido"},400,cors);
      const rows=await sql`SELECT content->'fields'->>'texto' AS texto FROM public.agenda_communications_central WHERE id=${b.id}::uuid AND institution_id=${institution}::uuid AND status='review'`;
      if(!rows.length||!rows[0].texto?.trim())return reply({error:"Texto indisponível para revisão"},409,cors);
      const result=await suggestEditorialText(env,rows[0],{texto:20000});
      return reply(result,result.status,cors);
    }
    if(url.pathname===base+"/communications"){
      if(!manager)return reply({error:"Acesso restrito à coordenação"},403,cors);
      if(request.method==="GET"){
        const documents=await sql`SELECT id,content,status,updated_at,editorial_review_history FROM public.agenda_communications_central WHERE institution_id=${institution}::uuid ORDER BY updated_at DESC LIMIT 100`;
        const events=await sql`SELECT DISTINCT g.grade,g.classroom,g.academic_year,s.exam_date AS date,s.subject,g.title FROM public.agenda_study_guides g JOIN public.agenda_study_guide_subjects s ON s.guide_id=g.id WHERE g.institution_id=${institution}::uuid AND g.status='published' AND s.exam_date IS NOT NULL ORDER BY s.exam_date LIMIT 500`;
        return reply({documents,events},200,cors);
      }
      if(request.method==="POST"||request.method==="PATCH"){
        const b=await request.json().catch(()=>null);
        if(!b||!b.fields||!clean(b.fields.titulo,200)||!["Aviso","Comunicado","Circular"].includes(b.fields.tipo))return reply({error:"Documento inválido"},400,cors);
        const fields={};for(const k of ["tipo","numero","modelo","escola","data","destino","titulo","texto","eventos","assinatura","cargo","rodape","grade","classroom"])fields[k]=clean(b.fields[k],k==="texto"||k==="eventos"?20000:300);
        fields.escola=grant.name;
        const state=b.status||"draft";if(!["draft","review","approved"].includes(state))return reply({error:"Situação inválida"},400,cors);
        const content=JSON.stringify({fields});
        if(request.method==="POST"){
          if(state!=="draft")return reply({error:"Salve o rascunho primeiro"},400,cors);
          const rows=await sql`INSERT INTO public.agenda_communications_central(institution_id,author_id,content) VALUES (${institution}::uuid,${user}::uuid,${content}::jsonb) RETURNING id,status`;
          return reply(rows[0],201,cors);
        }
        if(!uuid(b.id))return reply({error:"Documento inválido"},400,cors);
        const rows=await sql`UPDATE public.agenda_communications_central SET content=CASE WHEN status='review' AND ${state}='approved' THEN jsonb_set(jsonb_set(content,'{original_text}',to_jsonb(COALESCE(content->'fields'->>'texto',''))),'{fields, texto}',to_jsonb(${fields.texto}::text)) ELSE ${content}::jsonb END,status=${state},updated_at=now() WHERE id=${b.id}::uuid AND institution_id=${institution}::uuid AND ((status='draft' AND ${state} IN ('draft','review')) OR (status='review' AND ${state} IN ('draft','approved'))) RETURNING id,status`;
        return rows.length?reply(rows[0],200,cors):reply({error:"Documento indisponível ou aprovado"},409,cors);
      }
    }
    if(url.pathname===base+"/notifications/reminders"&&request.method==="POST"){
      if(!manager)return reply({error:"Acesso restrito à coordenação"},403,cors);
      const rows=await sql`INSERT INTO public.agenda_notifications(institution_id,recipient_id,guide_id,event_key,title,message)
      SELECT g.institution_id,s.teacher_user_id,g.id,s.id::text||':'||g.deadline::text||':'||CASE WHEN g.deadline < (now() AT TIME ZONE 'America/Fortaleza')::date THEN 'late' ELSE 'due' END,
      CASE WHEN g.deadline < (now() AT TIME ZONE 'America/Fortaleza')::date THEN 'Prazo vencido' ELSE 'Prazo próximo' END,g.title||' · '||s.subject
      FROM public.agenda_study_guides g JOIN public.agenda_study_guide_subjects s ON s.guide_id=g.id JOIN public.memberships m ON m.institution_id=g.institution_id AND m.user_id=s.teacher_user_id AND m.active=true
      WHERE g.institution_id=${institution}::uuid AND g.status IN ('open','review') AND s.status IN ('pending','revision') AND g.deadline <= (now() AT TIME ZONE 'America/Fortaleza')::date+2 ON CONFLICT DO NOTHING RETURNING id`;
      return reply({created:rows.length},200,cors);
    }
    if(url.pathname===base+"/notifications"){
      if(request.method==="GET"){
        const notifications=await sql`SELECT id,guide_id,title,message,created_at,read_at FROM public.agenda_notifications WHERE institution_id=${institution}::uuid AND recipient_id=${user}::uuid ORDER BY created_at DESC LIMIT 100`;
        return reply({notifications},200,cors);
      }
      if(request.method==="PATCH"){
        const b=await request.json().catch(()=>null);
        if(!uuid(b?.id))return reply({error:"Notificação inválida"},400,cors);
        await sql`UPDATE public.agenda_notifications SET read_at=COALESCE(read_at,now()) WHERE id=${b.id}::uuid AND institution_id=${institution}::uuid AND recipient_id=${user}::uuid`;
        return reply({saved:true},200,cors);
      }
    }
    if(url.pathname===base+"/assignment-import")return handleAssignmentImport(request,sql,{institution,user,manager},cors);
    if(url.pathname===base+"/assignments"){
      if(!manager)return reply({error:"Acesso restrito à coordenação"},403,cors);
      if(request.method==="GET"){
        const assignments=await sql`SELECT a.*,u.display_name,u.email FROM public.agenda_teaching_assignments a JOIN public.app_users u ON u.id=a.teacher_user_id WHERE a.institution_id=${institution}::uuid ORDER BY a.academic_year DESC,a.grade,a.classroom,a.subject`;
        return reply({assignments},200,cors);
      }
      if(request.method==="POST"){
        const b=await request.json().catch(()=>null);
        if(!b||!uuid(b.teacher_user_id)||!clean(b.grade,80)||!clean(b.subject,120)||!Number.isInteger(b.academic_year)||b.academic_year<2020||b.academic_year>2100)return reply({error:"Atribuição inválida"},400,cors);
        const rows=await sql`INSERT INTO public.agenda_teaching_assignments(institution_id,teacher_user_id,academic_year,grade,classroom,subject)
          SELECT m.institution_id,m.user_id,${b.academic_year},${clean(b.grade,80)},${clean(b.classroom,80)},${clean(b.subject,120)} FROM public.memberships m
          WHERE m.institution_id=${institution}::uuid AND m.user_id=${b.teacher_user_id}::uuid AND m.active=true AND m.role='teacher'
          ON CONFLICT(institution_id,teacher_user_id,academic_year,grade,classroom,subject) DO UPDATE SET active=true RETURNING id`;
        return rows.length?reply({saved:true},200,cors):reply({error:"Professor não vinculado"},403,cors);
      }
      if(request.method==="PATCH"){
        const b=await request.json().catch(()=>null);
        if(!uuid(b?.id)||typeof b.active!=="boolean")return reply({error:"Atribuição inválida"},400,cors);
        const rows=await sql`UPDATE public.agenda_teaching_assignments SET active=${b.active} WHERE id=${b.id}::uuid AND institution_id=${institution}::uuid RETURNING id`;
        return rows.length?reply({saved:true},200,cors):reply({error:"Atribuição não encontrada"},404,cors);
      }
    }
    if(url.pathname===base+"/import-assignments"&&request.method==="POST"){
      if(!manager)return reply({error:"Acesso restrito à coordenação"},403,cors);
      const b=await request.json().catch(()=>null);
      if(!uuid(b?.guide_id))return reply({error:"Roteiro inválido"},400,cors);
      const rows=await sql`INSERT INTO public.agenda_study_guide_subjects(guide_id,subject,teacher_user_id)
        SELECT DISTINCT g.id,a.subject,a.teacher_user_id FROM public.agenda_study_guides g JOIN public.agenda_teaching_assignments a ON a.institution_id=g.institution_id AND a.academic_year=g.academic_year AND lower(a.grade)=lower(g.grade) AND lower(a.classroom)=lower(g.classroom) AND a.active=true
        JOIN public.memberships m ON m.institution_id=a.institution_id AND m.user_id=a.teacher_user_id AND m.active=true AND m.role='teacher'
        WHERE g.id=${b.guide_id}::uuid AND g.institution_id=${institution}::uuid AND g.status='draft' AND NOT EXISTS(SELECT 1 FROM public.agenda_study_guide_subjects s WHERE s.guide_id=g.id AND lower(s.subject)=lower(a.subject) AND s.teacher_user_id=a.teacher_user_id) RETURNING id`;
      return reply({imported:rows.length},200,cors);
    }
    if(url.pathname===base&&request.method==="GET"){
      const guides=await sql`SELECT id,institution_id,grade,classroom,title,period,academic_year,deadline,status,created_at
        FROM public.agenda_study_guides g WHERE institution_id=${institution}::uuid
        AND (${manager} OR EXISTS(SELECT 1 FROM public.agenda_study_guide_subjects s WHERE s.guide_id=g.id AND g.status<>'draft' AND s.teacher_user_id=${user}::uuid))
        ORDER BY created_at DESC LIMIT 100`;
      const subjects=manager
        ? await sql`SELECT s.id,s.guide_id,s.subject,s.exam_date,s.teacher_user_id,s.topics,s.materials,s.status,s.editorial_review_history
            FROM public.agenda_study_guide_subjects s JOIN public.agenda_study_guides g ON g.id=s.guide_id
            WHERE g.institution_id=${institution}::uuid ORDER BY s.exam_date,s.subject`
        : await sql`SELECT s.id,s.guide_id,s.subject,s.exam_date,s.teacher_user_id,s.topics,s.materials,s.status
            FROM public.agenda_study_guide_subjects s JOIN public.agenda_study_guides g ON g.id=s.guide_id
            WHERE g.institution_id=${institution}::uuid AND s.teacher_user_id=${user}::uuid
              AND g.status IN ('open','review','published') ORDER BY s.exam_date,s.subject`;
      return reply({institution:{id:institution,name:grant.name},role:grant.role,is_master:isMaster,institutions:grants,manager,guides,subjects},200,cors);
    }
    if(url.pathname===base+"/teachers"&&request.method==="GET"){
      if(!manager)return reply({error:"Acesso restrito à coordenação"},403,cors);
      const teachers=await sql`SELECT m.user_id,u.display_name,u.email,m.role FROM public.memberships m
        JOIN public.app_users u ON u.id=m.user_id WHERE m.institution_id=${institution}::uuid AND m.active=true
        ORDER BY u.display_name,u.email LIMIT 250`;
      return reply({teachers},200,cors);
    }
    if(url.pathname===base&&request.method==="POST"){
      if(!manager)return reply({error:"Acesso restrito à coordenação"},403,cors);
      const body=await request.json().catch(()=>null);
      if(!body||!clean(body.grade,80)||!clean(body.title,160)||!Number.isInteger(Number(body.academic_year))||Number(body.academic_year)<2020||Number(body.academic_year)>2100||!date(body.deadline))
        return reply({error:"Dados do roteiro inválidos"},400,cors);
      const rows=await sql`INSERT INTO public.agenda_study_guides
        (institution_id,grade,classroom,title,period,academic_year,deadline,created_by,status)
        VALUES (${institution}::uuid,${clean(body.grade,80)},${clean(body.classroom,80)},${clean(body.title,160)},
        ${clean(body.period,120)},${Number(body.academic_year)},${body.deadline||null},${user}::uuid,'draft')
        RETURNING id`;
      return reply({id:rows[0].id},201,cors);
    }
    if(url.pathname===base+"/duplicate"&&request.method==="POST"){
      if(!manager)return reply({error:"Acesso restrito à coordenação"},403,cors);
      const b=await request.json().catch(()=>null);
      if(!uuid(b?.guide_id)||!Number.isInteger(b.academic_year)||b.academic_year<2020||b.academic_year>2100)return reply({error:"Dados inválidos"},400,cors);
      const rows=await sql`WITH source AS (SELECT * FROM public.agenda_study_guides WHERE id=${b.guide_id}::uuid AND institution_id=${institution}::uuid AND status='published'),
      new_guide AS (INSERT INTO public.agenda_study_guides(institution_id,grade,classroom,title,period,academic_year,created_by,status)
      SELECT institution_id,grade,classroom,title,period,${b.academic_year},${user}::uuid,'draft' FROM source
      WHERE NOT EXISTS(SELECT 1 FROM public.agenda_study_guide_subjects s WHERE s.guide_id=source.id AND NOT EXISTS(SELECT 1 FROM public.memberships m WHERE m.institution_id=source.institution_id AND m.user_id=s.teacher_user_id AND m.active=true AND m.role='teacher')) RETURNING id),
      copied AS (INSERT INTO public.agenda_study_guide_subjects(guide_id,subject,teacher_user_id,topics,materials,status)
      SELECT n.id,s.subject,s.teacher_user_id,s.topics,s.materials,'pending' FROM new_guide n CROSS JOIN public.agenda_study_guide_subjects s WHERE s.guide_id=${b.guide_id}::uuid RETURNING id)
      SELECT n.id,(SELECT count(*) FROM copied)::integer AS copied FROM new_guide n`;
      return rows.length?reply(rows[0],201,cors):reply({error:"Roteiro indisponível ou professor original sem vínculo ativo"},409,cors);
    }
    const subjectRoute=url.pathname.match(/^\/v1\/agenda\/study-guides\/([0-9a-f-]{36})\/subjects$/);
    if(subjectRoute&&request.method==="POST"){
      if(!manager)return reply({error:"Acesso restrito à coordenação"},403,cors);
      const body=await request.json().catch(()=>null),guideId=subjectRoute[1];
      if(!uuid(guideId)||!body||!clean(body.subject,120)||!uuid(body.teacher_user_id)||!date(body.exam_date))return reply({error:"Disciplina inválida"},400,cors);
      const rows=await sql`INSERT INTO public.agenda_study_guide_subjects (guide_id,subject,exam_date,teacher_user_id)
        SELECT g.id,${clean(body.subject,120)},${body.exam_date||null},m.user_id
        FROM public.agenda_study_guides g JOIN public.memberships m ON m.institution_id=g.institution_id
        WHERE g.id=${guideId}::uuid AND g.institution_id=${institution}::uuid AND g.status='draft' AND m.user_id=${body.teacher_user_id}::uuid AND m.active=true AND m.role='teacher'
        RETURNING id`;
      return rows.length?reply({id:rows[0].id},201,cors):reply({error:"Professor ou roteiro não autorizado"},403,cors);
    }
    const subjectPatch=url.pathname.match(/^\/v1\/agenda\/study-guides\/subjects\/([0-9a-f-]{36})$/);
    if(subjectPatch&&request.method==="PATCH"){
      const id=subjectPatch[1],body=await request.json().catch(()=>null);
      if(!uuid(id)||!body||!["draft","submitted","revision","approved"].includes(body.action))return reply({error:"Atualização inválida"},400,cors);
      if(body.action==="approved"||body.action==="revision"){if(!manager)return reply({error:"Aprovação restrita à coordenação"},403,cors)}
      const status={draft:"pending",submitted:"submitted",revision:"revision",approved:"approved"}[body.action];
      const rows=await sql`WITH changed AS (UPDATE public.agenda_study_guide_subjects s
        SET topics=${clean(body.topics,20000)},materials=${clean(body.materials,20000)},status=${status},updated_at=now()
        FROM public.agenda_study_guides g
        WHERE s.id=${id}::uuid AND s.guide_id=g.id AND g.institution_id=${institution}::uuid
          AND g.status<>'published' AND ( ${manager} OR (s.teacher_user_id=${user}::uuid AND (g.status='open' OR (g.status='review' AND s.status IN ('pending','revision'))) AND ${body.action} IN ('draft','submitted')))
          AND ( ${manager} OR s.status IN ('pending','revision','submitted'))
        RETURNING s.id,s.guide_id,s.teacher_user_id,s.updated_at,s.subject), notices AS (INSERT INTO public.agenda_notifications(institution_id,recipient_id,guide_id,event_key,title,message) SELECT ${institution}::uuid,c.teacher_user_id,c.guide_id,c.id::text||':'||${status}||':'||c.updated_at::text,CASE WHEN ${status}='approved' THEN 'Disciplina aprovada' ELSE 'Correção solicitada' END,c.subject FROM changed c WHERE ${status} IN ('approved','revision') ON CONFLICT DO NOTHING RETURNING id)  , coordinator_notices AS (INSERT INTO public.agenda_notifications(institution_id,recipient_id,guide_id,event_key,title,message)
      SELECT DISTINCT ${institution}::uuid,m.user_id,c.guide_id,c.id::text||':submitted:'||c.updated_at::text,'Disciplina enviada',c.subject FROM changed c JOIN public.memberships m ON m.institution_id=${institution}::uuid AND m.active=true AND m.role IN ('institution_admin','manager') WHERE ${status}='submitted' ON CONFLICT DO NOTHING RETURNING id) SELECT id FROM changed`;
      return rows.length?reply({saved:true},200,cors):reply({error:"Edição não permitida"},403,cors);
    }
    const guidePatch=url.pathname.match(/^\/v1\/agenda\/study-guides\/([0-9a-f-]{36})$/);
    if(guidePatch&&request.method==="PATCH"){
      if(!manager)return reply({error:"Acesso restrito à coordenação"},403,cors);
      const body=await request.json().catch(()=>null);
      if(!uuid(guidePatch[1])||!["draft","open","review","published"].includes(body?.status))return reply({error:"Status inválido"},400,cors);
      if(body.status==='published'){
        const pending=await sql`SELECT COUNT(*)::integer AS count FROM public.agenda_study_guide_subjects s
          JOIN public.agenda_study_guides g ON g.id=s.guide_id
          WHERE g.id=${guidePatch[1]}::uuid AND g.institution_id=${institution}::uuid AND s.status<>'approved'`;
        const total=await sql`SELECT COUNT(*)::integer AS count FROM public.agenda_study_guide_subjects s
          JOIN public.agenda_study_guides g ON g.id=s.guide_id
          WHERE g.id=${guidePatch[1]}::uuid AND g.institution_id=${institution}::uuid`;
        if(!total[0]?.count||pending[0]?.count)return reply({error:"Aprove todas as disciplinas antes de publicar"},409,cors);
      }
      const rows=await sql`WITH changed AS (UPDATE public.agenda_study_guides SET status=${body.status},updated_at=now()
        WHERE id=${guidePatch[1]}::uuid AND institution_id=${institution}::uuid AND status<>'published' AND status<>${body.status} RETURNING id,updated_at,title), notices AS (INSERT INTO public.agenda_notifications(institution_id,recipient_id,guide_id,event_key,title,message) SELECT DISTINCT ${institution}::uuid,s.teacher_user_id,c.id,c.id::text||':'||${body.status}||':'||c.updated_at::text,CASE WHEN ${body.status}='open' THEN 'Roteiro liberado' ELSE 'Roteiro publicado' END,c.title FROM changed c JOIN public.agenda_study_guide_subjects s ON s.guide_id=c.id WHERE ${body.status} IN ('open','published') ON CONFLICT DO NOTHING RETURNING id) SELECT id FROM changed`;
      return rows.length?reply({saved:true},200,cors):reply({error:"Roteiro não encontrado"},404,cors);
    }
    return reply({error:"Operação não encontrada"},404,cors);
  }catch(error){if(error?.code==="P7502"||String(error?.message||"").includes("CURRICULUM_ITEM_LINKED")||String(error?.message||"").includes("CURRICULUM_ITEMS_INVALID")||String(error?.message||"").includes("CURRICULUM_LIMIT"))return reply({error:"Item já vinculado, limite atingido ou seleção curricular inválida. Preserve os vínculos existentes."},409,cors);if(error?.code==="P7501"||String(error?.message||"").includes("DIARY_PERIOD_LOCKED"))return reply({error:"Período encaminhado ou fechado. Solicite a devolução/reabertura à gestão antes de alterar."},409,cors);console.error("study-guides",error?.code||"server_error");return reply({error:"Não foi possível processar a operação"},503,cors)}
}
