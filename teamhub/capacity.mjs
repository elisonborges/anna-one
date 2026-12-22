import {cappedDirectoryRole} from './directory-client.mjs';
const DAY=86400000;
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status})};
const validDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&s>='2000-01-01'&&s<='2100-12-31'&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const day=s=>Date.parse(s+'T00:00:00Z')/DAY;
const key=n=>new Date(n*DAY).toISOString().slice(0,10);
export function weekRange(today,requested){
 if(!validDate(today))fail('Data atual inválida.');
 const d=day(today),monday=d-((new Date(d*DAY).getUTCDay()+6)%7);
 if(requested!==null&&requested!==undefined&&(!validDate(requested)||new Date(requested+'T00:00:00Z').getUTCDay()!==1))fail('Selecione uma segunda-feira válida.');
 const start=requested?day(requested):monday;
 return {start:key(start),end:key(start+6)};
}
export function validateMinutes(value,max,nullable=false){
 if(nullable&&value===null)return null;
 if(!Number.isInteger(value)||value<(max===10080?0:1)||value>max)fail('Informe uma quantidade válida de minutos.');
 return value;
}
export function distributeCapacity(items,members,range){
 const byId=new Map(members.map(m=>[m.auth_subject,{...m,load_minutes:0,open_count:0,week_count:0,unknown_effort:0,undated:0,backlog:0,paused:0}]));
 const summary={open:items.length,week:0,unknown_effort:0,undated:0,backlog:0,paused:0,unassigned:0,unavailable_assignments:0};
 const activities=[];
 const ws=day(range.start),we=day(range.end);
 for(const item of items){
  const ids=[...new Set((Array.isArray(item.assignees)?item.assignees:[]).filter(x=>typeof x==='string'&&x))];
  const eligible=ids.filter(x=>byId.has(x));
  const invalidCount=ids.length-eligible.length;
  const estimate=Number.isInteger(item.estimated_minutes)&&item.estimated_minutes>0?item.estimated_minutes:null;
  const planned=validDate(item.planned_start)&&validDate(item.planned_end)&&item.planned_start<=item.planned_end;
  const start=planned?item.planned_start:validDate(item.due_date)?item.due_date:null,end=planned?item.planned_end:start;
  const paused=!!item.paused,undated=!start,backlog=!!end&&day(end)<ws;
  const days=start?day(end)-day(start)+1:0,overlap=start?Math.max(0,Math.min(we,day(end))-Math.max(ws,day(start))+1):0;
  const inWeek=!paused&&overlap>0;
  const weekMinutes=inWeek&&estimate!==null?estimate*overlap/days:0;
  if(inWeek)summary.week++;
  if(estimate===null)summary.unknown_effort++;
  if(undated)summary.undated++;
  if(backlog&&!paused)summary.backlog++;
  if(paused)summary.paused++;
  if(!ids.length)summary.unassigned++;
  if(invalidCount)summary.unavailable_assignments++;
  for(const x of eligible){
   const m=byId.get(x);m.open_count++;
   if(inWeek)m.week_count++;
   if(estimate===null)m.unknown_effort++;
   if(undated)m.undated++;
   if(backlog&&!paused)m.backlog++;
   if(paused)m.paused++;
   // Divide by ALL distinct assignees, not just those still eligible; don't
   // silently redistribute work of revoked or suspended collaborators.
   m.load_minutes+=ids.length?weekMinutes/ids.length:0;
  }
  activities.push({...item,assignees:eligible,unavailable_count:invalidCount,assignment_count:ids.length,estimated_minutes:estimate,start,end,planned,in_week:inWeek,backlog:backlog&&!paused,undated,week_minutes:Math.round(weekMinutes)});
 }
 const rows=[...byId.values()].map(m=>{
  const load=Math.round(m.load_minutes),capacity=m.weekly_minutes;
  const percent=capacity===null||capacity===undefined||capacity===0?null:Math.round(m.load_minutes/capacity*100);
  const status=capacity===null||capacity===undefined?'unconfigured':capacity===0?(m.load_minutes>0?'overloaded':'unavailable'):m.load_minutes>capacity?'overloaded':m.load_minutes>=capacity*.8?'near':'available';
  return {...m,load_minutes:load,percent,status,remaining_minutes:capacity===null||capacity===undefined?null:capacity-load};
 });
 const rank={overloaded:0,near:1,unavailable:2,available:3,unconfigured:4};
 rows.sort((a,b)=>rank[a.status]-rank[b.status]||(b.percent??0)-(a.percent??0)||String(a.display_name||a.auth_subject).localeCompare(String(b.display_name||b.auth_subject),'pt-BR'));
 return {members:rows,activities,summary:{...summary,overloaded:rows.filter(x=>x.status==='overloaded').length,near:rows.filter(x=>x.status==='near').length,unconfigured:rows.filter(x=>x.status==='unconfigured').length}};
}
async function listCapacity({sql,org,subject,role,centralMembers,range}){
 const tasks=await sql`SELECT 'task' AS kind,t.id,t.project_id,p.name AS project_name,t.title,t.status,t.estimated_minutes,t.id AS parent_task_id,(p.paused_at IS NULL) AS editable,
  (t.due_at AT TIME ZONE 'UTC')::date::text AS due_date,plan.value->>'start' AS planned_start,plan.value->>'end' AS planned_end,
  (p.paused_at IS NOT NULL OR t.paused_at IS NOT NULL) AS paused,
  COALESCE((SELECT jsonb_agg(DISTINCT a.subject) FROM (
   SELECT t.assignee_subject AS subject WHERE t.assignee_subject IS NOT NULL
   UNION SELECT auth_subject FROM teamhub.task_assignees WHERE organization_id=t.organization_id AND task_id=t.id
  ) a),'[]'::jsonb) AS assignees
 FROM teamhub.tasks t JOIN teamhub.projects p ON p.id=t.project_id AND p.organization_id=t.organization_id
 LEFT JOIN teamhub.project_schedules s ON s.organization_id=t.organization_id AND s.project_id=t.project_id
 LEFT JOIN LATERAL (SELECT value FROM jsonb_array_elements(COALESCE(s.plan,'[]'::jsonb)) WHERE value->>'task_id'=t.id::text LIMIT 1) plan ON true
 WHERE t.organization_id=${org} AND t.deleted_at IS NULL AND t.archived_at IS NULL AND t.status<>'done'
  AND p.archived_at IS NULL AND p.card_type='project' AND p.completion_status='active'
  AND (${role==='admin'} OR p.manager_subject=${subject}) ORDER BY p.name,t.position,t.id LIMIT 1001`;
 const subtasks=await sql`SELECT 'subtask' AS kind,s.id,s.project_id,p.name AS project_name,s.title,s.status,s.estimated_minutes,s.task_id AS parent_task_id,(p.paused_at IS NULL) AS editable,
  (s.due_at AT TIME ZONE 'UTC')::date::text AS due_date,NULL::text AS planned_start,NULL::text AS planned_end,
  (p.paused_at IS NOT NULL OR t.paused_at IS NOT NULL) AS paused,
  COALESCE((SELECT jsonb_agg(DISTINCT a.subject) FROM (
   SELECT s.owner_subject AS subject WHERE s.owner_subject IS NOT NULL
   UNION SELECT auth_subject FROM teamhub.subtask_assignees WHERE organization_id=s.organization_id AND subtask_id=s.id
  ) a),'[]'::jsonb) AS assignees
 FROM teamhub.subtasks s JOIN teamhub.tasks t ON t.id=s.task_id AND t.organization_id=s.organization_id AND t.project_id=s.project_id
 JOIN teamhub.projects p ON p.id=s.project_id AND p.organization_id=s.organization_id
 WHERE s.organization_id=${org} AND s.status<>'done' AND t.deleted_at IS NULL AND t.archived_at IS NULL
  AND p.archived_at IS NULL AND p.card_type='project' AND p.completion_status='active'
  AND (${role==='admin'} OR p.manager_subject=${subject}) ORDER BY p.name,s.created_at,s.id LIMIT 1001`;
 if(tasks.length>1000||subtasks.length>1000)fail('Volume de atividades acima do limite do painel. Restrinja o escopo antes de calcular.',409);
 const links=role==='admin'?[]:await sql`SELECT DISTINCT pm.auth_subject FROM teamhub.project_members pm JOIN teamhub.projects p ON p.id=pm.project_id AND p.organization_id=pm.organization_id
 WHERE p.organization_id=${org} AND p.manager_subject=${subject} AND p.archived_at IS NULL AND p.card_type='project' AND p.completion_status='active'`;
 const related=new Set([subject,...links.map(x=>x.auth_subject),...tasks.flatMap(x=>x.assignees),...subtasks.flatMap(x=>x.assignees)]);
 const roster=await sql`SELECT m.auth_subject,m.role,COALESCE(NULLIF(mp.display_name,''),NULLIF(mp.email,''),'Colaborador') AS display_name,c.weekly_minutes
 FROM teamhub.memberships m LEFT JOIN teamhub.member_profiles mp ON mp.auth_subject=m.auth_subject
 LEFT JOIN teamhub.member_capacity c ON c.organization_id=m.organization_id AND c.auth_subject=m.auth_subject
 WHERE m.organization_id=${org} AND m.active AND m.role<>'guest' ORDER BY m.auth_subject LIMIT 501`;
 if(roster.length>500)fail('Limite de 500 integrantes ativos para cálculo.',409);
 const visible=roster.filter(x=>role==='admin'||related.has(x.auth_subject));
 const directory=await centralMembers(org,visible.map(x=>x.auth_subject));
 const members=visible.flatMap(m=>{const c=directory.get(m.auth_subject),effective=c?cappedDirectoryRole(m.role,c.role):null;return effective&&effective!=='guest'?[{...m,role:effective}]:[]});
 return {...distributeCapacity([...tasks,...subtasks],members,range),range,scope:role==='admin'?'organization':'managed_projects',can_configure:role==='admin'};
}
export async function handleCapacity({p,req,res,url,org,subject,role,sql,reply,json,validId,centralMembers,today}){
 if(!['/api/team/capacity','/api/team/capacity/limit','/api/team/capacity/estimate'].includes(p))return false;
 if(!['admin','manager'].includes(role))fail('Painel reservado ao gestor ou administrador.',403);
 if(p==='/api/team/capacity'&&req.method==='GET'){reply(res,200,await listCapacity({sql,org,subject,role,centralMembers,range:weekRange(today,url.searchParams.get('week'))}));return true;}
 if(p==='/api/team/capacity/limit'&&req.method==='PUT'){
  if(role!=='admin')fail('Capacidade semanal é configurada pelo administrador da organização.',403);
  const body=await json(req);if(!validId(body?.auth_subject))fail('Integrante inválido.');
  const minutes=validateMinutes(body.weekly_minutes,10080,true),target=body.auth_subject;
  const [member]=await sql`SELECT role FROM teamhub.memberships WHERE organization_id=${org} AND auth_subject=${target} AND active AND role<>'guest'`;
  if(!member)fail('Integrante indisponível.',404);
  const central=(await centralMembers(org,[target])).get(target);
  if(!central||!cappedDirectoryRole(member.role,central.role)||cappedDirectoryRole(member.role,central.role)==='guest')fail('Integrante não autorizado pelo Portal.',403);
  const rows=await sql`WITH saved AS (
   INSERT INTO teamhub.member_capacity(organization_id,auth_subject,weekly_minutes,updated_by_subject)
   SELECT ${org},${target},${minutes},${subject} WHERE EXISTS(SELECT 1 FROM teamhub.memberships WHERE organization_id=${org} AND auth_subject=${target} AND active AND role<>'guest')
   ON CONFLICT(organization_id,auth_subject) DO UPDATE SET weekly_minutes=excluded.weekly_minutes,updated_by_subject=excluded.updated_by_subject,updated_at=now()
   RETURNING auth_subject,weekly_minutes
  ), audit AS(INSERT INTO teamhub.activities(organization_id,actor_subject,action) SELECT ${org},${subject},'team.capacity.updated' FROM saved RETURNING id)
  SELECT * FROM saved`;
  if(!rows.length)fail('Vínculo alterado.',409);reply(res,200,{capacity:rows[0]});return true;
 }
 if(p==='/api/team/capacity/estimate'&&req.method==='PUT'){
  const body=await json(req);if(!body||!['task','subtask'].includes(body.kind)||!validId(body.id))fail('Atividade inválida.');
  const minutes=validateMinutes(body.estimated_minutes,60000,true);
  // Each estimate is the activity's own effort, excluding its children. Revalidate
  // project ownership and operational state in the UPDATE itself.
  const rows=body.kind==='task'?await sql`WITH updated AS (
   UPDATE teamhub.tasks t SET estimated_minutes=${minutes},updated_at=now() FROM teamhub.projects p
   WHERE t.id=${body.id} AND t.organization_id=${org} AND t.project_id=p.id AND p.organization_id=t.organization_id
    AND t.status<>'done' AND t.archived_at IS NULL AND t.deleted_at IS NULL
    AND p.archived_at IS NULL AND p.card_type='project' AND p.completion_status='active' AND p.paused_at IS NULL
    AND (${role==='admin'} OR p.manager_subject=${subject}) RETURNING t.id,t.project_id,t.estimated_minutes
  ), audit AS(INSERT INTO teamhub.activities(organization_id,actor_subject,action,project_id,task_id) SELECT ${org},${subject},'task.estimate.updated',project_id,id FROM updated RETURNING id)
  SELECT * FROM updated`:await sql`WITH updated AS (
   UPDATE teamhub.subtasks s SET estimated_minutes=${minutes},updated_at=now() FROM teamhub.tasks t,teamhub.projects p
   WHERE s.id=${body.id} AND s.organization_id=${org} AND s.task_id=t.id AND s.project_id=t.project_id AND s.organization_id=t.organization_id
    AND p.id=s.project_id AND p.organization_id=s.organization_id AND s.status<>'done'
    AND t.archived_at IS NULL AND t.deleted_at IS NULL AND p.archived_at IS NULL AND p.card_type='project' AND p.completion_status='active' AND p.paused_at IS NULL
    AND (${role==='admin'} OR p.manager_subject=${subject}) RETURNING s.id,s.project_id,s.task_id,s.estimated_minutes
  ), audit AS(INSERT INTO teamhub.activities(organization_id,actor_subject,action,project_id,task_id) SELECT ${org},${subject},'subtask.estimate.updated',project_id,task_id FROM updated RETURNING id)
  SELECT * FROM updated`;
  if(!rows.length)fail('Atividade indisponível ou fora da sua gestão.',403);
  reply(res,200,{activity:rows[0]});return true;
 }
 fail('Método não permitido.',405);
}
