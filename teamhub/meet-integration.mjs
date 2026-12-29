// Dedicated AnnA Meet contract; never establishes a browser session or grants permissions.
const PILOT='2a17b944-5d32-426a-b73d-8ae2a870db86';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const valid=x=>typeof x==='string'&&UUID.test(x);
const fail=(status,message)=>{throw Object.assign(new Error(message),{status})};
export function meetTaskInput(d,checkDueDate){
 const keys=['request_id','project_id','title','description','priority','due_at'];
 if(!d||Array.isArray(d)||typeof d!=='object'||Object.keys(d).length!==keys.length||!keys.every(k=>Object.hasOwn(d,k))||!valid(d.request_id)||!valid(d.project_id)||typeof d.title!=='string'||d.title.trim()!==d.title||d.title.length<2||d.title.length>150||/[\u0000-\u001f\u007f]/.test(d.title)||
 typeof d.description!=='string'||d.description.trim()!==d.description||d.description.length<1||d.description.length>1200||/[\u0000-\u0008\u000b-\u001f\u007f]/.test(d.description)||!['low','medium','high'].includes(d.priority)||!(d.due_at===null||typeof d.due_at==='string'))fail(400,'Decisão inválida.');
 checkDueDate(d.due_at);return d;
}
export async function meetIntegration({req,url,sql,authorize,workspaceList,membership,readJson,checkDueDate}){
 const path=url.pathname,base='/api/integrations/v1/meet/';
 if(![base+'projects',base+'tasks'].includes(path))fail(404,'Contrato não encontrado.');
 if((path.endsWith('/projects')&&req.method!=='GET')||(path.endsWith('/tasks')&&req.method!=='POST'))fail(405,'Método não autorizado.');
 if(req.headers.origin||req.headers.cookie)fail(403,'Integração restrita servidor a servidor.');
 if(url.search||typeof req.headers.authorization!=='string')fail(401,'Autorização necessária.');
 const {identity,context,meetAuthorized}=await authorize(req.headers.authorization);
 if(meetAuthorized!==true||!identity?.subject||!context?.institutions?.some(x=>x.institution_id===PILOT))fail(403,'Instituição piloto não autorizada.');
 const found=(await workspaceList(identity.subject,context)).filter(o=>o.master_institution_id===PILOT&&o.workspace_ready&&valid(o.id));
 if(found.length!==1)fail(403,'Workspace piloto indisponível.');
 const org=found[0].id,subject=identity.subject,role=await membership(subject,org,context),master=context.master===true;
 if(!['admin','manager'].includes(role))fail(403,'Somente gestor responsável ou administrador.');
 if(path.endsWith('/projects')){
  const projects=await sql`SELECT id,name FROM teamhub.projects WHERE organization_id=${org}::uuid AND card_type='project' AND archived_at IS NULL AND paused_at IS NULL AND completion_status='active' AND (${role==='admin'}::boolean OR manager_subject=${subject}) ORDER BY name,id LIMIT 501`;
  if(projects.length>500||projects.some(p=>!valid(p.id)||typeof p.name!=='string'||!p.name.trim()))fail(503,'Lista de projetos inválida ou acima do limite.');
  return {status:200,body:{schema_version:'1.0',institution_id:PILOT,projects:projects.map(p=>({id:p.id,name:p.name.trim().slice(0,200)}))}};
 }
 const d=meetTaskInput(await readJson(req),checkDueDate),due=d.due_at===null?null:d.due_at+'T12:00:00Z';
 // Recheck local membership and exact project within the single atomic insert.
 // The caller-created UUID is the task id: retries do not produce extra rows or events.
 const rows=await sql`WITH allowed AS (
  SELECT p.id,p.organization_id FROM teamhub.projects p JOIN teamhub.organizations o ON o.id=p.organization_id
  WHERE p.id=${d.project_id}::uuid AND p.organization_id=${org}::uuid AND o.master_institution_id=${PILOT}::uuid AND o.module_enabled=true
   AND p.card_type='project' AND p.archived_at IS NULL AND p.paused_at IS NULL AND p.completion_status='active'
   AND (${role==='admin'}::boolean OR p.manager_subject=${subject})
   AND (${master}::boolean OR EXISTS(SELECT 1 FROM teamhub.memberships m WHERE m.organization_id=o.id AND m.auth_subject=${subject} AND m.active=true AND ((${role==='admin'}::boolean AND m.role='admin') OR (${role==='manager'}::boolean AND m.role IN ('manager','admin')))))
 ), inserted AS (
  INSERT INTO teamhub.tasks(id,organization_id,project_id,title,description,priority,due_at,created_by_subject,position)
  SELECT ${d.request_id}::uuid,a.organization_id,a.id,${d.title},${d.description},${d.priority},${due}::timestamptz,${subject},(SELECT coalesce(max(position),0)+1 FROM teamhub.tasks WHERE project_id=a.id)
  FROM allowed a ON CONFLICT(id) DO NOTHING RETURNING id,organization_id,project_id
 ), activity AS (
  INSERT INTO teamhub.activities(organization_id,actor_subject,action,project_id,task_id)
  SELECT organization_id,${subject},'task.created',project_id,id FROM inserted
 ), updates AS (
  INSERT INTO teamhub.task_updates(organization_id,task_id,actor_subject,event_type,summary)
  SELECT organization_id,id,${subject},'created','Tarefa criada a partir do AnnA Meet' FROM inserted
 )
 SELECT id FROM inserted`;
 if(rows.length===1)return {status:201,body:{schema_version:'1.0',institution_id:PILOT,task_id:rows[0].id,reused:false}};
 const existing=await sql`SELECT t.id FROM teamhub.tasks t JOIN teamhub.projects p ON p.id=t.project_id AND p.organization_id=t.organization_id JOIN teamhub.organizations o ON o.id=p.organization_id
 WHERE t.id=${d.request_id}::uuid AND t.organization_id=${org}::uuid AND t.project_id=${d.project_id}::uuid AND t.created_by_subject=${subject}
 AND t.title=${d.title} AND t.description=${d.description} AND t.priority=${d.priority} AND t.due_at IS NOT DISTINCT FROM ${due}::timestamptz
 AND t.deleted_at IS NULL AND t.archived_at IS NULL AND o.master_institution_id=${PILOT}::uuid AND o.module_enabled=true AND p.card_type='project' AND p.archived_at IS NULL
 AND (${role==='admin'}::boolean OR p.manager_subject=${subject}) AND (${master}::boolean OR EXISTS(SELECT 1 FROM teamhub.memberships m WHERE m.organization_id=o.id AND m.auth_subject=${subject} AND m.active=true AND ((${role==='admin'}::boolean AND m.role='admin') OR (${role==='manager'}::boolean AND m.role IN ('manager','admin')))))`;
 if(existing.length!==1)fail(409,'Projeto não disponível ou solicitação já utilizada.');
 return {status:200,body:{schema_version:'1.0',institution_id:PILOT,task_id:existing[0].id,reused:true}};
}
