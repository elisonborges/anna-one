// Calendar-day planning, finish-to-start links, independent of execution deadlines.
const dayMs=86400000;
const reject=(message,status=400)=>{throw Object.assign(Error(message),{status})};
const day=value=>{
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value<'2000-01-01'||value>'2100-12-31')reject('Data do cronograma inválida (2000 a 2100).');
 const t=Date.parse(value+'T00:00:00Z');
 if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==value)reject('Data do cronograma inválida.');
 return t/dayMs;
};
export function validatePlan(plan,tasks){
 if(!Array.isArray(plan)||plan.length>200)reject('Limite de 200 atividades planejadas por projeto.');
 const allowed=new Set(tasks.map(t=>t.id)),byId=new Map();
 for(const input of plan){
  if(!input||typeof input!=='object'||!allowed.has(input.task_id)||byId.has(input.task_id))reject('Atividade indisponível, duplicada ou de outro projeto.');
  if(typeof input.milestone!=='boolean'||!Array.isArray(input.predecessors)||input.predecessors.length>12||new Set(input.predecessors).size!==input.predecessors.length)reject('Informe no máximo 12 predecessoras distintas por atividade.');
  const start=day(input.start),end=day(input.end);
  if(end<start||input.milestone&&end!==start)reject('Prazo anterior ao início ou marco com mais de uma data.');
  byId.set(input.task_id,{task_id:input.task_id,start:input.start,end:input.end,milestone:input.milestone,predecessors:[...input.predecessors]});
 }
 for(const val of byId.values())for(const pred of val.predecessors)if(pred===val.task_id||!byId.has(pred))reject('Cada predecessora deve ser outra atividade planejada do mesmo projeto.');
 // Topological order, cycle detection and CPM.
 const order=[],temporary=new Set(),permanent=new Set();
 const visit=id=>{if(temporary.has(id))reject('Dependência circular: altere as predecessoras.');if(permanent.has(id))return;
  temporary.add(id);for(const pred of byId.get(id).predecessors)visit(pred);temporary.delete(id);permanent.add(id);order.push(id);};
 for(const id of byId.keys())visit(id);
 return {plan:[...byId.values()],order};
}
// A deleted/archived task is omitted from the active plan, including its edges.
// Retain the stored snapshot until an authorized edit; tasks themselves are never changed.
export function activePlan(stored,tasks){
 const ids=new Set(tasks.map(t=>t.id));
 const rows=(Array.isArray(stored)?stored:[]).filter(x=>ids.has(x.task_id));
 const planned=new Set(rows.map(x=>x.task_id));
 return rows.map(x=>({...x,predecessors:x.predecessors.filter(p=>planned.has(p))}));
}
export function analyzePlan(plan,tasks){
 const {order}=validatePlan(plan,tasks);
 const rows=new Map(plan.map(p=>[p.task_id,p])),taskMap=new Map(tasks.map(t=>[t.id,t]));
 const durations=new Map(plan.map(p=>[p.task_id,p.milestone?0:day(p.end)-day(p.start)+1]));
 const earliest=new Map(),successors=new Map(order.map(id=>[id,[]]));
 for(const id of order){const p=rows.get(id);
  earliest.set(id,Math.max(0,...p.predecessors.map(x=>earliest.get(x)+durations.get(x))));
  for(const pred of p.predecessors)successors.get(pred).push(id);
 }
 const length=Math.max(0,...order.map(id=>earliest.get(id)+durations.get(id))),latest=new Map();
 for(const id of [...order].reverse()){
  latest.set(id,(successors.get(id).length?Math.min(...successors.get(id).map(s=>latest.get(s))):length)-durations.get(id));
 }
 return {duration_days:length,items:order.map(id=>{
  const p=rows.get(id),slack=latest.get(id)-earliest.get(id);
  // End of a normal activity is inclusive; milestones finish at their single instant.
  const conflict=p.predecessors.some(x=>day(p.start)<day(rows.get(x).end)+(rows.get(x).milestone?0:1));
  return {...p,duration_days:durations.get(id),slack_days:slack,critical:slack===0,date_conflict:conflict,
   waiting:p.predecessors.some(x=>taskMap.get(x)?.status!=='done')};
 })};
}
export async function handleSchedule({req,res,p,org,subject,role,sql,reply,json,canManageProject,validId}){
 const match=/^\/api\/projects\/([0-9a-f-]+)\/schedule$/.exec(p);
 if(!match)return false;
 const projectId=match[1];if(!validId(projectId))reject('Projeto inválido.');
 // Called only after the route's existing organization and project-visibility checks.
 const [project]=await sql`SELECT id,card_type,completion_status,paused_at FROM teamhub.projects WHERE id=${projectId} AND organization_id=${org} AND archived_at IS NULL`;
 if(!project||project.card_type!=='project')reject('Cronograma disponível apenas para projetos ativos ou históricos.',404);
 const manage=await canManageProject(projectId);
 const editable=manage&&project.completion_status==='active'&&!project.paused_at;
 const tasks=await sql`SELECT id,title,status,due_at FROM teamhub.tasks WHERE organization_id=${org} AND project_id=${projectId} AND deleted_at IS NULL AND archived_at IS NULL ORDER BY position,created_at LIMIT 201`;
 if(tasks.length>200)reject('Cronograma disponível para projetos com até 200 tarefas ativas.',409);
 const [existing]=await sql`SELECT revision,plan FROM teamhub.project_schedules WHERE organization_id=${org} AND project_id=${projectId}`;
 const revision=existing?.revision||0;
 const current=activePlan(existing?.plan,tasks);
 const result=(plan,rev)=>({revision:rev,editable,tasks,plan,...analyzePlan(plan,tasks)});
 if(req.method==='GET'){reply(res,200,result(current,revision));return true}
 if(req.method!=='PUT')reject('Método não permitido.',405);
 if(!manage)reject('A edição do cronograma é reservada ao gestor responsável ou administrador.',403);
 if(!editable)reject('Projeto pausado, em validação ou concluído: cronograma somente para consulta.',409);
 const body=await json(req,250000);
 if(!body||typeof body!=='object'||!Number.isInteger(body.revision)||body.revision<0||body.revision!==revision)reject('O cronograma foi alterado. Atualize antes de editar.',409);
 const {plan}=validatePlan(body.plan,tasks);
 // Optimistic compare-and-swap in one statement; no lost updates or concurrent cycles.
 // Audit is part of the same transaction; a denied/stale write leaves no partial change.
 const rows=await sql`WITH eligible AS (
  SELECT id FROM teamhub.projects WHERE id=${projectId} AND organization_id=${org}
   AND archived_at IS NULL AND paused_at IS NULL AND completion_status='active' AND card_type='project'
   AND (${role==='admin'} OR manager_subject=${subject})
   AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(${JSON.stringify(plan)}::jsonb) x
    WHERE NOT EXISTS(SELECT 1 FROM teamhub.tasks t WHERE t.id=(x->>'task_id')::uuid
      AND t.organization_id=${org} AND t.project_id=${projectId} AND t.archived_at IS NULL AND t.deleted_at IS NULL))
 ), updated AS (
  UPDATE teamhub.project_schedules s SET plan=${JSON.stringify(plan)}::jsonb,revision=s.revision+1,
   updated_by_subject=${subject},updated_at=now()
  WHERE s.organization_id=${org} AND s.project_id=${projectId} AND s.revision=${revision}
    AND EXISTS(SELECT 1 FROM eligible) RETURNING revision
 ), inserted AS (
  INSERT INTO teamhub.project_schedules(organization_id,project_id,revision,plan,updated_by_subject)
  SELECT ${org}::uuid,${projectId}::uuid,1,${JSON.stringify(plan)}::jsonb,${subject}
  FROM eligible WHERE ${revision}=0 ON CONFLICT DO NOTHING RETURNING revision
 ), changed AS (SELECT revision FROM updated UNION ALL SELECT revision FROM inserted),
 logged AS (
  INSERT INTO teamhub.activities(organization_id,actor_subject,action,project_id)
  SELECT ${org},${subject},'project.schedule.updated',${projectId} FROM changed RETURNING id
 )
 SELECT revision FROM changed`;
 if(rows.length!==1)reject('O cronograma ou projeto mudou. Atualize antes de editar.',409);
 reply(res,200,result(plan,rows[0].revision));return true;
}
