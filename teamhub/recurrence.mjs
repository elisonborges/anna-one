import {cappedDirectoryRole} from './directory-client.mjs';
const bad=(message,status=400)=>{throw Object.assign(Error(message),{status})};
const dateKey=x=>x instanceof Date?x.toISOString().slice(0,10):String(x||'').slice(0,10);
const toDate=x=>new Date(x+'T00:00:00Z');
export function validRecurrenceDate(x){return typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&x>='2000-01-01'&&x<='2100-12-31'&&Number.isFinite(toDate(x).getTime())&&dateKey(toDate(x))===x}
export function nextOccurrence(frequency,anchor,scheduled,today){
 if(!['daily','weekly','monthly'].includes(frequency)||![anchor,scheduled,today].every(validRecurrenceDate)||scheduled>today)bad('Dados da recorrência inválidos.');
 if(frequency!=='monthly'){
  const d=toDate(scheduled),step=frequency==='daily'?1:7;
  d.setUTCDate(d.getUTCDate()+step*(Math.floor((toDate(today)-d)/86400000/step)+1));return dateKey(d);
 }
 const anchorDay=toDate(anchor).getUTCDate(),current=toDate(today);
 const monthDate=(y,m)=>dateKey(new Date(Date.UTC(y,m,Math.min(anchorDay,new Date(Date.UTC(y,m+1,0)).getUTCDate()))));
 let candidate=monthDate(current.getUTCFullYear(),current.getUTCMonth());
 if(candidate<=today)candidate=monthDate(current.getUTCFullYear(),current.getUTCMonth()+1);
 return candidate;
}
export function recurrenceAuthority(row,central){
 if(!central)return false;
 if(row.local_active===false)return false;
 if(central.role==='master')return true;
 if(row.local_active!==true)return false;
 const role=cappedDirectoryRole(row.local_role,central.role);
 return role==='admin'||role==='manager'&&row.manager_subject===row.authorized_by_subject;
}
export function templateSpecs(tasks){
 if(!Array.isArray(tasks)||!tasks.length||tasks.length>200)bad('O modelo deve conter de 1 a 200 tarefas ativas.');
 // No participants, deadlines, attachments, comments, sensitive descriptions, histories or completion state.
 return tasks.map(t=>({title:t.title,priority:t.priority||'medium',labels:Array.isArray(t.labels)?t.labels:[]}));
}
export async function readReusableTemplate(sql,org,subject,role,id){
 const [t]=await sql`SELECT task_specs FROM teamhub.project_templates WHERE id=${id} AND organization_id=${org} AND active AND (${role==='admin'} OR created_by_subject=${subject})`;
 if(!t)bad('Modelo indisponível ou não autorizado.',404);
 return t.task_specs;
}
export async function createProjectFromSpecs(sql,{org,subject,name,description,legacyColor,cardColor,owner,manager,custom,specs}){
  const rows=await sql`WITH created_project AS(
   INSERT INTO teamhub.projects(organization_id,name,description,card_color,card_theme,owner_subject,manager_subject,access_mode)
   VALUES(${org},${name},${description},${legacyColor},${cardColor},${owner},${manager},${custom?'restricted':'organization'})
   RETURNING id,name,description,COALESCE(card_theme,card_color) AS card_color,owner_subject,manager_subject
  ), created_tasks AS(
   INSERT INTO teamhub.tasks(organization_id,project_id,title,priority,labels,created_by_subject,position)
   SELECT ${org}::uuid,p.id,x.spec->>'title',x.spec->>'priority',x.spec->'labels',${subject},x.ord::integer
   FROM created_project p CROSS JOIN jsonb_array_elements(${JSON.stringify(specs)}::jsonb) WITH ORDINALITY AS x(spec,ord)
   RETURNING id
  )
  SELECT p.*, (SELECT count(*)::int FROM created_tasks) AS starter_tasks FROM created_project p`;
 return rows;
}
export async function processRecurrences({sql,centralMembers,today,org=null,projectId=null,limit=20}){
 // Best effort on existing free service. Query only due rules in enabled active projects.
 const rules=await sql`SELECT r.id,r.organization_id,r.project_id,r.source_task_id,r.frequency,r.anchor_date,r.next_date,r.revision,r.authorized_by_subject,
  m.role AS local_role,m.active AS local_active,p.manager_subject
  FROM teamhub.task_recurrences r JOIN teamhub.organizations o ON o.id=r.organization_id
  JOIN teamhub.projects p ON p.id=r.project_id AND p.organization_id=r.organization_id
  JOIN teamhub.tasks t ON t.id=r.source_task_id AND t.organization_id=r.organization_id AND t.project_id=r.project_id
  LEFT JOIN teamhub.memberships m ON m.organization_id=r.organization_id AND m.auth_subject=r.authorized_by_subject
  WHERE r.active AND r.next_date<=${today}::date AND o.module_enabled AND o.master_institution_id IS NOT NULL
   AND p.card_type='project' AND p.archived_at IS NULL AND p.paused_at IS NULL AND p.completion_status='active'
   AND t.deleted_at IS NULL AND t.archived_at IS NULL
   AND (${org}::uuid IS NULL OR r.organization_id=${org}) AND (${projectId}::uuid IS NULL OR r.project_id=${projectId})
  ORDER BY r.last_checked_at NULLS FIRST,r.next_date,r.id LIMIT ${limit}`;
 const groups=new Map();
 for(const rule of rules){if(!groups.has(rule.organization_id))groups.set(rule.organization_id,[]);groups.get(rule.organization_id).push(rule)}
 let created=0,blocked=0,failed=0;
 const recordCheck=async(r,status)=>{try{await sql`UPDATE teamhub.task_recurrences SET last_checked_at=now(),last_result=${status} WHERE id=${r.id} AND organization_id=${r.organization_id} AND revision=${r.revision} AND active`}catch{}};
 for(const [organization,orgRules] of groups){
  let directory;try{directory=await centralMembers(organization,orgRules.map(r=>r.authorized_by_subject))}catch{failed+=orgRules.length;for(const r of orgRules)await recordCheck(r,'unavailable');continue}
  for(const r of orgRules){
   const central=directory.get(r.authorized_by_subject);
   if(!recurrenceAuthority(r,central)){blocked++;await recordCheck(r,'blocked');continue}
   try{
    const scheduled=dateKey(r.next_date),next=nextOccurrence(r.frequency,dateKey(r.anchor_date),scheduled,today);
    // Conditional update claims exactly one occurrence; creation, audit and next date commit together.
    const rows=await sql`WITH eligible AS (
     SELECT t.title,t.description,t.priority,t.labels FROM teamhub.tasks t
     JOIN teamhub.projects p ON p.id=t.project_id AND p.organization_id=t.organization_id
     JOIN teamhub.organizations o ON o.id=p.organization_id
     LEFT JOIN teamhub.memberships m ON m.organization_id=o.id AND m.auth_subject=${r.authorized_by_subject}
     WHERE t.id=${r.source_task_id} AND t.project_id=${r.project_id} AND t.organization_id=${organization}
      AND t.deleted_at IS NULL AND t.archived_at IS NULL AND o.module_enabled AND o.master_institution_id IS NOT NULL
      AND p.card_type='project' AND p.archived_at IS NULL AND p.paused_at IS NULL AND p.completion_status='active'
      AND ((${central.role==='master'} AND m.active IS DISTINCT FROM false) OR
       (m.active AND ((${central.role==='institution_admin'} AND m.role='admin') OR
        (${['institution_admin','manager'].includes(central.role)} AND m.role IN ('admin','manager') AND p.manager_subject=${r.authorized_by_subject}))))
    ), claimed AS (
     UPDATE teamhub.task_recurrences SET next_date=${next}::date,revision=revision+1,last_generated_at=now(),last_checked_at=now(),last_result='generated',updated_at=now()
     WHERE id=${r.id} AND organization_id=${organization} AND project_id=${r.project_id}
      AND active AND revision=${r.revision} AND next_date=${scheduled}::date AND authorized_by_subject=${r.authorized_by_subject}
      AND EXISTS(SELECT 1 FROM eligible) RETURNING id
    ), made AS (
     INSERT INTO teamhub.tasks(organization_id,project_id,title,description,priority,labels,due_at,created_by_subject,position)
     SELECT ${organization},${r.project_id},e.title,e.description,e.priority,e.labels,${today+'T12:00:00Z'},${r.authorized_by_subject},
      (SELECT COALESCE(max(position),0)+1 FROM teamhub.tasks WHERE organization_id=${organization} AND project_id=${r.project_id})
     FROM eligible e CROSS JOIN claimed RETURNING id
    ), recorded AS (
     INSERT INTO teamhub.recurrence_occurrences(recurrence_id,scheduled_date,task_id)
     SELECT claimed.id,${scheduled}::date,made.id FROM claimed CROSS JOIN made RETURNING task_id
    ), audited AS (
     INSERT INTO teamhub.activities(organization_id,actor_subject,action,project_id,task_id)
     SELECT ${organization},'system:recurrence','task.recurrence.created',${r.project_id},task_id FROM recorded RETURNING id
    ), history AS (
     INSERT INTO teamhub.task_updates(organization_id,task_id,actor_subject,event_type,summary)
     SELECT ${organization},task_id,'system:recurrence','created','Tarefa gerada pela recorrência configurada' FROM recorded RETURNING id
    ) SELECT task_id FROM recorded`;
    created+=rows.length;
   }catch{failed++;await recordCheck(r,'unavailable')}
  }
 }
 return {checked:rules.length,created,blocked,failed,mode:'best-effort'};
}
export async function handleReuse({p,req,res,org,subject,role,sql,reply,json,canManageProject,validId,centralMembers,today}){
 const templates=p==='/api/project-templates',template=/^\/api\/project-templates\/([0-9a-f-]+)$/.exec(p);
 const save=/^\/api\/projects\/([0-9a-f-]+)\/template$/.exec(p);
 const recurring=/^\/api\/projects\/([0-9a-f-]+)\/recurrences(?:\/(run|[0-9a-f-]+))?$/.exec(p);
 if(!templates&&!template&&!save&&!recurring)return false;
 if(!['admin','manager'].includes(role))bad('Recurso reservado ao gestor ou administrador.',403);
 if(templates||template){
  if(templates&&req.method==='GET'){
   const rows=await sql`SELECT id,name,active,created_at,jsonb_array_length(task_specs) AS task_count FROM teamhub.project_templates
    WHERE organization_id=${org} AND (${role==='admin'} OR created_by_subject=${subject}) ORDER BY active DESC,updated_at DESC LIMIT 100`;
   reply(res,200,{templates:rows});return true;
  }
  if(template&&validId(template[1])&&req.method==='PATCH'){
   const b=await json(req);if(!b||typeof b.active!=='boolean')bad('Informe se o modelo deve estar disponível.');
   const rows=await sql`UPDATE teamhub.project_templates SET active=${b.active},updated_at=now()
    WHERE id=${template[1]} AND organization_id=${org} AND (${role==='admin'} OR created_by_subject=${subject})
     AND (NOT ${b.active} OR active OR (SELECT count(*) FROM teamhub.project_templates WHERE organization_id=${org} AND active)<100) RETURNING id,active`;
   if(!rows.length)bad('Modelo indisponível.',404);reply(res,200,{template:rows[0]});return true;
  }
  bad('Método não permitido.',405);
 }
 const id=(save||recurring)[1];
 if(!validId(id)||!await canManageProject(id))bad('Ação reservada ao gestor responsável ou administrador.',403);
 const [project]=await sql`SELECT id,card_type,completion_status,paused_at FROM teamhub.projects WHERE organization_id=${org} AND id=${id} AND archived_at IS NULL`;
 if(!project||project.card_type!=='project')bad('Recurso disponível apenas para projetos.',404);
 if(save&&req.method==='POST'){
  const b=await json(req),name=typeof b?.name==='string'?b.name.trim():'';
  if(name.length<2||name.length>100)bad('Nome do modelo entre 2 e 100 caracteres.');
  const tasks=await sql`SELECT title,priority,labels FROM teamhub.tasks WHERE organization_id=${org} AND project_id=${id} AND archived_at IS NULL AND deleted_at IS NULL ORDER BY position,created_at LIMIT 201`;
  const specs=templateSpecs(tasks);
  const rows=await sql`WITH added AS(
    INSERT INTO teamhub.project_templates(organization_id,source_project_id,name,task_specs,created_by_subject)
    SELECT ${org},${id},${name},${JSON.stringify(specs)}::jsonb,${subject}
    WHERE (SELECT count(*) FROM teamhub.project_templates WHERE organization_id=${org} AND active)<100 RETURNING id,name
   ), logged AS(INSERT INTO teamhub.activities(organization_id,actor_subject,action,project_id)
    SELECT ${org},${subject},'project.template.created',${id} FROM added RETURNING id)
   SELECT * FROM added`;
  if(!rows.length)bad('Limite de 100 modelos ativos atingido.',409);
  reply(res,201,{template:rows[0],task_count:specs.length});return true;
 }
 if(!recurring)bad('Método não permitido.',405);
 const action=recurring[2];
 const editable=project.completion_status==='active'&&!project.paused_at;
 if(!action&&req.method==='GET'){
  const rules=await sql`SELECT r.id,r.source_task_id,r.frequency,r.anchor_date,r.next_date,r.active,r.revision,r.last_generated_at,r.last_checked_at,r.last_result,
    t.title,t.archived_at,t.deleted_at,(SELECT count(*)::int FROM teamhub.recurrence_occurrences x WHERE x.recurrence_id=r.id) AS generated
    FROM teamhub.task_recurrences r JOIN teamhub.tasks t ON t.id=r.source_task_id AND t.organization_id=r.organization_id AND t.project_id=r.project_id
    WHERE r.organization_id=${org} AND r.project_id=${id} ORDER BY r.active DESC,r.next_date,r.id LIMIT 100`;
  reply(res,200,{rules,editable,mode:'best-effort'});return true;
 }
 if(req.method==='POST'&&action==='run'){
  if(!editable)bad('Projeto pausado ou encerrado.',409);
  reply(res,200,await processRecurrences({sql,centralMembers,today,org,projectId:id}));return true;
 }
 if(action&&validId(action)&&req.method==='PUT'){
  const b=await json(req);
  if(!b||typeof b.active!=='boolean'||!Number.isInteger(b.revision)||b.revision<0)bad('Configuração inválida.');
  const [existing]=await sql`SELECT id,revision,frequency,anchor_date,next_date,active FROM teamhub.task_recurrences WHERE organization_id=${org} AND project_id=${id} AND source_task_id=${action}`;
  if((existing?.revision||0)!==b.revision)bad('Regra alterada. Atualize antes de salvar.',409);
  if(!b.active&&existing){
   const rows=await sql`UPDATE teamhub.task_recurrences SET active=false,revision=revision+1,updated_at=now() WHERE id=${existing.id} AND organization_id=${org} AND project_id=${id} AND revision=${b.revision} RETURNING id,revision`;
   if(!rows.length)bad('Regra alterada. Atualize antes de salvar.',409);
   await sql`INSERT INTO teamhub.activities(organization_id,actor_subject,action,project_id,task_id) VALUES(${org},${subject},'task.recurrence.paused',${id},${action})`;
   reply(res,200,{rule:rows[0]});return true;
  }
  if(!editable)bad('Projeto pausado ou encerrado.',409);
  if(!b.active||!['daily','weekly','monthly'].includes(b.frequency)||!validRecurrenceDate(b.next_date)||b.next_date<today)bad('Escolha a frequência e uma próxima data válida a partir de hoje.');
  const [source]=await sql`SELECT id FROM teamhub.tasks WHERE id=${action} AND organization_id=${org} AND project_id=${id} AND archived_at IS NULL AND deleted_at IS NULL`;
  if(!source)bad('Tarefa indisponível.',404);
  if(existing){const [old]=await sql`SELECT max(scheduled_date) AS last FROM teamhub.recurrence_occurrences WHERE recurrence_id=${existing.id}`;if(old?.last&&b.next_date<=dateKey(old.last))bad('Escolha uma data posterior à última ocorrência gerada.',409);}
  const anchor=existing&&existing.frequency===b.frequency&&dateKey(existing.next_date)===b.next_date?dateKey(existing.anchor_date):b.next_date;
  const rows=await sql`INSERT INTO teamhub.task_recurrences(organization_id,project_id,source_task_id,frequency,anchor_date,next_date,authorized_by_subject)
   SELECT ${org},${id},${action},${b.frequency},${anchor}::date,${b.next_date}::date,${subject}
   WHERE ${b.revision}=0 AND (SELECT count(*) FROM teamhub.task_recurrences WHERE organization_id=${org} AND project_id=${id})<20
    OR EXISTS(SELECT 1 FROM teamhub.task_recurrences WHERE organization_id=${org} AND project_id=${id} AND source_task_id=${action})
   ON CONFLICT(organization_id,project_id,source_task_id) DO UPDATE SET frequency=excluded.frequency,anchor_date=excluded.anchor_date,next_date=excluded.next_date,
   authorized_by_subject=excluded.authorized_by_subject,active=true,last_result='waiting',last_checked_at=NULL,revision=teamhub.task_recurrences.revision+1,updated_at=now()
   WHERE teamhub.task_recurrences.revision=${b.revision} RETURNING id,revision`;
  if(!rows.length)bad('Regra alterada ou limite de 20 regras atingido.',409);
  await sql`INSERT INTO teamhub.activities(organization_id,actor_subject,action,project_id,task_id) VALUES(${org},${subject},'task.recurrence.configured',${id},${action})`;
  reply(res,200,{rule:rows[0]});return true;
 }
 bad('Método não permitido.',405);
}
