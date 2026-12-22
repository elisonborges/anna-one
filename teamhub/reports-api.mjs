import {productionQualitySummaries,qualityRange} from './production-quality.mjs';
import {reportSheets,buildXlsx,buildPdf} from './reporting.mjs';
export async function handleManagerReports({p,req,res,url,role,org,subject,sql,reply,bad,validId,todayInFortaleza}){
 if(!((p==='/api/reports'||p==='/api/reports/export')&&req.method==='GET'))return false;
  if(!['admin','manager'].includes(role))bad('Relatórios gerenciais indisponíveis.',403);
  const exporting=p==='/api/reports/export',format=exporting?url.searchParams.get('format'):null;
  if(exporting&&!['pdf','xlsx'].includes(format))bad('Formato inválido. Escolha PDF ou Excel.');
  const days=exporting?Number(url.searchParams.get('days')||30):30,today=todayInFortaleza(),range=qualityRange(today,days);
  const since=exporting?range.start:null,until=exporting?range.end:null,projectId=exporting?(url.searchParams.get('project')||null):null;
  if(projectId&&!validId(projectId))bad('Projeto inválido.');
  const rows=await sql`SELECT pr.id AS project_id,pr.name AS project_name,pr.card_type,pr.created_at AS project_created_at,pr.paused_at AS project_paused_at,pr.completion_status,pr.completed_at,
    (SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (COALESCE(x.ended_at,now())-x.started_at))),0)::bigint FROM teamhub.pause_periods x WHERE x.organization_id=${org} AND x.project_id=pr.id AND x.task_id IS NULL) AS project_pending_seconds,
    (SELECT count(*)::int FROM teamhub.pause_periods x WHERE x.organization_id=${org} AND x.project_id=pr.id AND x.task_id IS NULL) AS project_pauses,
    (SELECT count(*)::int FROM teamhub.tasks t WHERE t.organization_id=${org} AND t.project_id=pr.id AND t.deleted_at IS NULL) AS total_tasks,
    (SELECT count(*)::int FROM teamhub.tasks t WHERE t.organization_id=${org} AND t.project_id=pr.id AND t.status='done' AND t.deleted_at IS NULL) AS done_tasks
   FROM teamhub.projects pr WHERE pr.organization_id=${org} AND pr.archived_at IS NULL AND (${role==='admin'} OR pr.manager_subject=${subject}) AND (${projectId}::uuid IS NULL OR pr.id=${projectId}) ORDER BY pr.created_at DESC LIMIT 2001`;
  if(projectId&&!rows.length)bad('Projeto indisponível ou fora da sua gestão.',403);
  const pauses=await sql`SELECT x.project_id,x.task_id,x.reason,x.started_at,x.ended_at,x.started_by_subject,
    ROUND(EXTRACT(EPOCH FROM(COALESCE(x.ended_at,now())-x.started_at)))::bigint AS elapsed_seconds
   FROM teamhub.pause_periods x JOIN teamhub.projects pr ON pr.id=x.project_id AND pr.organization_id=x.organization_id WHERE x.organization_id=${org} AND pr.archived_at IS NULL AND (${role==='admin'} OR pr.manager_subject=${subject}) AND (${projectId}::uuid IS NULL OR pr.id=${projectId}) AND (${since}::date IS NULL OR (x.started_at AT TIME ZONE 'America/Fortaleza')::date BETWEEN ${since}::date AND ${until}::date) ORDER BY x.started_at DESC LIMIT 1001`;
  const taskRows=await sql`SELECT t.id,t.project_id,t.title,t.status,t.treatment_status,t.paused_at,t.archived_at,t.deleted_at,t.created_at,t.assignee_subject,t.due_at,t.estimated_minutes,
    COALESCE((SELECT jsonb_agg(a.auth_subject ORDER BY a.auth_subject) FROM teamhub.task_assignees a WHERE a.organization_id=t.organization_id AND a.task_id=t.id),'[]'::jsonb) AS assignees,
    (SELECT COALESCE(SUM(EXTRACT(EPOCH FROM(COALESCE(x.ended_at,now())-x.started_at))),0)::bigint
     FROM teamhub.pause_periods x WHERE x.organization_id=${org} AND x.task_id=t.id) AS pending_seconds,
    (SELECT count(*)::int FROM teamhub.pause_periods x WHERE x.organization_id=${org} AND x.task_id=t.id) AS pauses
   FROM teamhub.tasks t JOIN teamhub.projects pr ON pr.id=t.project_id AND pr.organization_id=t.organization_id WHERE t.organization_id=${org} AND pr.archived_at IS NULL AND (${role==='admin'} OR pr.manager_subject=${subject}) AND (${projectId}::uuid IS NULL OR pr.id=${projectId}) AND (${since}::date IS NULL OR (t.created_at AT TIME ZONE 'America/Fortaleza')::date BETWEEN ${since}::date AND ${until}::date) ORDER BY t.created_at DESC LIMIT 1001`;
  const subtaskRows=await sql`SELECT s.id,s.task_id,s.project_id,s.title,s.status,s.priority,s.owner_subject,s.created_at,s.due_at,s.estimated_minutes,
   t.title AS parent_title,p.name AS project_name,
   COALESCE((SELECT jsonb_agg(a.auth_subject ORDER BY a.auth_subject) FROM teamhub.subtask_assignees a WHERE a.organization_id=s.organization_id AND a.subtask_id=s.id),'[]'::jsonb) AS assignees
   FROM teamhub.subtasks s JOIN teamhub.tasks t ON t.id=s.task_id AND t.organization_id=s.organization_id
   JOIN teamhub.projects p ON p.id=s.project_id AND p.organization_id=s.organization_id
   WHERE s.organization_id=${org} AND p.archived_at IS NULL AND (${role==='admin'} OR p.manager_subject=${subject}) AND (${projectId}::uuid IS NULL OR p.id=${projectId}) AND (${since}::date IS NULL OR (s.created_at AT TIME ZONE 'America/Fortaleza')::date BETWEEN ${since}::date AND ${until}::date) ORDER BY s.created_at DESC LIMIT 1001`;
  const approvals=await sql`SELECT a.project_id,p.name AS project_name,a.action,a.actor_subject,a.note,a.checklist,a.created_at
    FROM teamhub.project_approvals a
    JOIN teamhub.projects p ON p.id=a.project_id AND p.organization_id=a.organization_id
    WHERE a.organization_id=${org} AND p.archived_at IS NULL AND (${role==='admin'} OR p.manager_subject=${subject}) AND (${projectId}::uuid IS NULL OR p.id=${projectId}) AND (${since}::date IS NULL OR (a.created_at AT TIME ZONE 'America/Fortaleza')::date BETWEEN ${since}::date AND ${until}::date) ORDER BY a.created_at DESC LIMIT 1001`;
  const blockerRows=await sql`SELECT b.id,b.project_id,b.reason,b.operational_date,
    EXISTS(SELECT 1 FROM teamhub.production_audit a
     WHERE a.organization_id=b.organization_id AND a.project_id=b.project_id
      AND a.action='blocker.resolved' AND a.details->>'blocker_id'=b.id::text) AS resolved
   FROM teamhub.production_blockers b
   JOIN teamhub.projects pr ON pr.id=b.project_id AND pr.organization_id=b.organization_id
   WHERE b.organization_id=${org} AND pr.archived_at IS NULL
    AND (${role==='admin'}::boolean OR pr.manager_subject=${subject}) AND (${projectId}::uuid IS NULL OR pr.id=${projectId}) AND (${since}::date IS NULL OR b.operational_date BETWEEN ${since}::date AND ${until}::date)
   ORDER BY b.created_at DESC LIMIT 1001`;
  const reportIds=new Set(rows.slice(0,2000).map(x=>x.project_id));
  const truncated=[];
  const bound=(a,name,max=1000)=>{if(a.length>max)truncated.push(name);return a.slice(0,max)};
  const data={projects:bound(rows,'Projetos',2000),tasks:bound(taskRows.filter(x=>reportIds.has(x.project_id)),'Tarefas'),
   subtasks:bound(subtaskRows.filter(x=>reportIds.has(x.project_id)),'Subtarefas'),pauses:bound(pauses.filter(x=>reportIds.has(x.project_id)),'Pausas'),
   approvals:bound(approvals.filter(x=>reportIds.has(x.project_id)),'Validações'),blockers:bound(blockerRows.filter(x=>reportIds.has(x.project_id)),'Impedimentos'),generated_at:new Date().toISOString(),truncated};
  if(!exporting){reply(res,200,data);return true;}
  const production=await sql`SELECT e.project_id,s.unit,e.operational_date,e.shift_name,e.status,SUM(e.quantity) AS gross,
    SUM(CASE WHEN e.status='approved' THEN COALESCE(e.quality_approved,e.quantity) ELSE 0 END) AS approved,
    SUM(CASE WHEN e.status='approved' THEN COALESCE(e.quality_rejected,0) ELSE 0 END) AS rejected,
    SUM(CASE WHEN e.status='approved' THEN COALESCE(e.quality_rework,0) ELSE 0 END) AS rework
   FROM teamhub.production_entries e JOIN teamhub.projects pr ON pr.id=e.project_id AND pr.organization_id=e.organization_id
   JOIN teamhub.production_settings s ON s.project_id=e.project_id AND s.organization_id=e.organization_id
   WHERE e.organization_id=${org} AND pr.archived_at IS NULL AND (${role==='admin'} OR pr.manager_subject=${subject})
    AND (${projectId}::uuid IS NULL OR pr.id=${projectId}) AND e.operational_date BETWEEN ${range.start}::date AND ${range.end}::date
   GROUP BY e.project_id,s.unit,e.operational_date,e.shift_name,e.status ORDER BY e.operational_date DESC,e.project_id LIMIT 1001`;
  const quality=await productionQualitySummaries({sql,org,subject,role,projectId,days,today});
  data.production=bound(production.filter(x=>reportIds.has(x.project_id)),'Produção');
  data.quality=quality.cards.filter(x=>reportIds.has(x.id));
  if(quality.cards.length>=200)truncated.push('Qualidade (até 200 cards)');
  const people=await sql`SELECT m.auth_subject,COALESCE(NULLIF(pr.display_name,''),'Colaborador') AS name FROM teamhub.memberships m LEFT JOIN teamhub.member_profiles pr ON pr.auth_subject=m.auth_subject WHERE m.organization_id=${org}`;
  const [organization]=await sql`SELECT COALESCE(NULLIF(display_name,''),name) AS name FROM teamhub.organizations WHERE id=${org}`;
  const sheets=reportSheets(data,{scope:role==='admin'?'organization':'managed',range,projectId,names:Object.fromEntries(people.map(x=>[x.auth_subject,x.name])),organization:organization?.name});
  const bytes=format==='pdf'?buildPdf(sheets):buildXlsx(sheets);
  res.writeHead(200,{'Content-Type':format==='pdf'?'application/pdf':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="anna-nexus-relatorio-'+today+'.'+format+'"','Content-Length':bytes.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(bytes);return true;
 }
