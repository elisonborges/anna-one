// Pendências calculadas dos registros existentes; não cria notificações nem dispara mensagens.
export async function agendaPendingTasks(sql,institution,user,manager,teacher,printer){
 const rows=await sql`WITH scope AS (SELECT ${institution}::uuid AS inst,${user}::uuid AS actor,${manager}::boolean AS manager,${teacher}::boolean AS teacher,${printer}::boolean AS printer,(now() AT TIME ZONE 'America/Fortaleza')::date AS today),
tasks AS (
SELECT e.id::text AS id,'daily'::text AS kind,CASE e.status WHEN 'submitted' THEN 'review' WHEN 'needs_clarification' THEN 'correction' ELSE 'draft' END AS category,a.subject AS title,concat_ws(' · ',a.grade,a.classroom,to_char(e.agenda_date,'DD/MM/YYYY')) AS detail,NULL::date AS deadline,e.updated_at AS updated,CASE WHEN e.status='needs_clarification' THEN 1 WHEN e.status='submitted' THEN 2 ELSE 3 END AS priority
FROM public.agenda_daily_entries e JOIN public.agenda_teaching_assignments a ON a.id=e.assignment_id CROSS JOIN scope p
WHERE a.institution_id=p.inst AND ((p.manager AND e.status='submitted') OR (p.teacher AND a.active AND a.teacher_user_id=p.actor AND e.author_id=p.actor AND e.status IN ('draft','needs_clarification')))
UNION ALL
SELECT s.id::text,'guide',CASE WHEN s.status='submitted' THEN 'review' WHEN g.deadline<p.today THEN 'late' WHEN s.status='revision' THEN 'correction' WHEN g.deadline<=p.today+2 THEN 'due' ELSE 'pending' END,g.title,concat_ws(' · ',g.grade,g.classroom,s.subject),CASE WHEN s.status IN ('pending','revision') THEN g.deadline END,s.updated_at,CASE WHEN s.status IN ('pending','revision') AND g.deadline<p.today THEN 0 WHEN s.status='revision' OR (s.status='pending' AND g.deadline<=p.today+2) THEN 1 WHEN s.status='submitted' THEN 2 ELSE 3 END
FROM public.agenda_study_guide_subjects s JOIN public.agenda_study_guides g ON g.id=s.guide_id CROSS JOIN scope p WHERE g.institution_id=p.inst AND g.status IN ('open','review') AND ((p.manager AND s.status IN ('submitted','pending','revision')) OR (p.teacher AND s.teacher_user_id=p.actor AND s.status IN ('pending','revision')))
UNION ALL
SELECT c.id::text,'communication','review',COALESCE(NULLIF(c.content->'fields'->>'titulo',''),'Comunicado escolar'), 'Aguardando revisão',NULL::date,c.updated_at,2 FROM public.agenda_communications_central c CROSS JOIN scope p WHERE p.manager AND c.institution_id=p.inst AND c.status='review'
UNION ALL
SELECT j.id::text,'print','print',COALESCE(j.snapshot->>'title',j.snapshot->'fields'->>'titulo','Agenda escolar'),concat_ws(' · ',j.grade,j.classroom,(j.copies-COALESCE(e.done,0))::text||' cópia(s) pendente(s)'),NULL::date,j.created_at,3 FROM public.agenda_print_jobs j CROSS JOIN scope p LEFT JOIN LATERAL (SELECT sum(copies) AS done FROM public.agenda_print_events WHERE job_id=j.id) e ON true WHERE (p.manager OR p.printer) AND j.institution_id=p.inst AND COALESCE(e.done,0)<j.copies
UNION ALL
SELECT d.id::text,'inbox','unread',COALESCE(j.snapshot->>'title',j.snapshot->'fields'->>'titulo','Documento escolar'),concat_ws(' · ',j.grade,j.classroom),NULL::date,d.scheduled_at,3 FROM public.agenda_editorial_delivery d JOIN public.agenda_print_jobs j ON j.id=d.job_id AND j.institution_id=d.institution_id CROSS JOIN scope p WHERE (p.manager OR p.teacher) AND d.institution_id=p.inst AND d.recipient_id=p.actor AND d.cancelled_at IS NULL AND d.scheduled_at<=now() AND d.read_at IS NULL
)
SELECT (SELECT count(*)::int FROM tasks) AS total,(SELECT COALESCE(jsonb_object_agg(category,n),'{}'::jsonb) FROM (SELECT category,count(*)::int AS n FROM tasks GROUP BY category) x) AS counts,(SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY priority,deadline NULLS LAST,updated,id),'[]'::jsonb) FROM (SELECT * FROM tasks ORDER BY priority,deadline NULLS LAST,updated,id LIMIT 200) t) AS tasks`;
 return rows[0];
}
