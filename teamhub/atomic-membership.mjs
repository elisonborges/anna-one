// Use Neon HTTP transactions to preserve the old assignment set if any write fails.
// Parent row lock serializes replacements; only obsolete links are removed.
export async function replaceTaskAssignees(sql,org,task,subjects){
 const list=JSON.stringify(subjects);
 await sql.transaction([
  sql`SELECT id FROM teamhub.tasks WHERE organization_id=${org} AND id=${task} FOR UPDATE`,
  sql`DELETE FROM teamhub.task_assignees WHERE organization_id=${org} AND task_id=${task}
   AND auth_subject NOT IN(SELECT jsonb_array_elements_text(${list}::jsonb))`,
  sql`INSERT INTO teamhub.task_assignees(organization_id,task_id,auth_subject)
   SELECT ${org}::uuid,${task}::uuid,x.auth_subject FROM jsonb_array_elements_text(${list}::jsonb) x(auth_subject)
   WHERE EXISTS(SELECT 1 FROM teamhub.tasks WHERE id=${task} AND organization_id=${org})
   ON CONFLICT DO NOTHING`
 ]);
}
export async function replaceSubtaskAssignees(sql,org,subtask,subjects){
 const list=JSON.stringify(subjects);
 await sql.transaction([
  sql`SELECT id FROM teamhub.subtasks WHERE organization_id=${org} AND id=${subtask} FOR UPDATE`,
  sql`DELETE FROM teamhub.subtask_assignees WHERE organization_id=${org} AND subtask_id=${subtask}
   AND auth_subject NOT IN(SELECT jsonb_array_elements_text(${list}::jsonb))`,
  sql`INSERT INTO teamhub.subtask_assignees(organization_id,subtask_id,auth_subject)
   SELECT ${org}::uuid,${subtask}::uuid,x.auth_subject FROM jsonb_array_elements_text(${list}::jsonb) x(auth_subject)
   WHERE EXISTS(SELECT 1 FROM teamhub.subtasks WHERE id=${subtask} AND organization_id=${org})
   ON CONFLICT DO NOTHING`
 ]);
}
export async function replaceProjectAccess(sql,{org,projectId,subject,role,mode,members}){
 const list=JSON.stringify(members),admin=role==='admin';
 const result=await sql.transaction([
  sql`SELECT id FROM teamhub.projects WHERE organization_id=${org} AND id=${projectId} AND archived_at IS NULL AND (${admin} OR manager_subject=${subject}) FOR UPDATE`,
  sql`DELETE FROM teamhub.project_members WHERE organization_id=${org} AND project_id=${projectId}
   AND auth_subject NOT IN(SELECT jsonb_array_elements_text(${list}::jsonb))
   AND EXISTS(SELECT 1 FROM teamhub.projects WHERE organization_id=${org} AND id=${projectId} AND archived_at IS NULL AND (${admin} OR manager_subject=${subject}))`,
  sql`INSERT INTO teamhub.project_members(organization_id,project_id,auth_subject,added_by_subject)
   SELECT ${org}::uuid,${projectId}::uuid,x.auth_subject,${subject}
   FROM jsonb_array_elements_text(${list}::jsonb) x(auth_subject)
   WHERE EXISTS(SELECT 1 FROM teamhub.projects WHERE organization_id=${org} AND id=${projectId} AND archived_at IS NULL AND (${admin} OR manager_subject=${subject}))
   ON CONFLICT DO NOTHING`,
  sql`WITH changed AS(
   UPDATE teamhub.projects SET access_mode=${mode} WHERE id=${projectId} AND organization_id=${org} AND archived_at IS NULL
    AND (${admin} OR manager_subject=${subject}) RETURNING id,access_mode
  ),audit AS(
   INSERT INTO teamhub.activities(organization_id,actor_subject,action,project_id)
   SELECT ${org},${subject},'project.access.updated',id FROM changed RETURNING id
  ) SELECT * FROM changed`
 ]);
 return result[3];
}
export async function transitionApproval(sql,{org,projectId,subject,role,action,step,note,checklist}){
 const event={request:'requested',approve:'approved',reject:'rejected',reopen:'reopened'}[action];
 // The transition, decision record and audit entry are a single statement.
 return sql`WITH updated AS(
  UPDATE teamhub.projects SET completion_status=${step.to},
    completion_requested_at=CASE WHEN ${action}='request' THEN now() WHEN ${action} IN ('reject','reopen') THEN NULL ELSE completion_requested_at END,
    completed_at=CASE WHEN ${action}='approve' THEN now() WHEN ${action} IN ('reject','reopen') THEN NULL ELSE completed_at END,
    completion_note=${note}
  WHERE id=${projectId} AND organization_id=${org} AND archived_at IS NULL
    AND (${role==='admin'} OR (${action}='request' AND manager_subject=${subject}))
    AND completion_status IN(SELECT jsonb_array_elements_text(${JSON.stringify(step.from)}::jsonb))
    AND (${!['request','approve'].includes(action)} OR (
     paused_at IS NULL AND NOT EXISTS(SELECT 1 FROM teamhub.tasks t WHERE t.organization_id=${org} AND t.project_id=${projectId}
       AND t.archived_at IS NULL AND t.deleted_at IS NULL AND (t.status<>'done' OR t.treatment_status IN ('blocked','waiting') OR t.paused_at IS NOT NULL))
     AND NOT EXISTS(SELECT 1 FROM teamhub.subtasks s JOIN teamhub.tasks t ON t.id=s.task_id AND t.organization_id=s.organization_id
       WHERE s.organization_id=${org} AND s.project_id=${projectId} AND t.archived_at IS NULL AND t.deleted_at IS NULL AND s.status<>'done')
    ))
  RETURNING id,completion_status,completed_at
 ), decision AS(
  INSERT INTO teamhub.project_approvals(organization_id,project_id,action,actor_subject,note,checklist)
  SELECT ${org},id,${event},${subject},${note},${JSON.stringify(checklist)}::jsonb FROM updated RETURNING id
 ),audit AS(
  INSERT INTO teamhub.activities(organization_id,actor_subject,action,project_id)
  SELECT ${org},${subject},${'project.completion.'+action},id FROM updated RETURNING id
 ) SELECT * FROM updated`;
}
