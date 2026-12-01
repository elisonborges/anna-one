// Indicadores somente leitura, com escopo autorizado pelo handler principal.
export function validReportPeriod(from,to){
  const parse=s=>{if(typeof s!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(s))return NaN;const d=new Date(s+"T00:00:00Z");return Number.isFinite(+d)&&d.toISOString().slice(0,10)===s?+d:NaN};
  const a=parse(from),b=parse(to);return Number.isFinite(a)&&Number.isFinite(b)&&a<=b&&b-a<=365*86400000;
}
export async function institutionalReport(sql,institution,from,to){
  const rows=await sql`WITH params AS (SELECT ${institution}::uuid AS inst, ${from}::date AS d1, ${to}::date AS d2),
daily AS (SELECT e.status,e.author_id FROM public.agenda_daily_entries e JOIN public.agenda_teaching_assignments a ON a.id=e.assignment_id CROSS JOIN params p WHERE a.institution_id=p.inst AND e.agenda_date BETWEEN p.d1 AND p.d2),
teachers AS (SELECT author_id,count(*)::int AS total,count(*) FILTER(WHERE status='draft')::int AS draft,count(*) FILTER(WHERE status='submitted')::int AS submitted,count(*) FILTER(WHERE status='needs_clarification')::int AS returned,count(*) FILTER(WHERE status='approved')::int AS approved FROM daily GROUP BY author_id),
guides AS (SELECT g.status FROM public.agenda_study_guides g CROSS JOIN params p WHERE g.institution_id=p.inst AND (g.updated_at AT TIME ZONE 'America/Fortaleza')::date BETWEEN p.d1 AND p.d2),
comms AS (SELECT c.status FROM public.agenda_communications_central c CROSS JOIN params p WHERE c.institution_id=p.inst AND (c.updated_at AT TIME ZONE 'America/Fortaleza')::date BETWEEN p.d1 AND p.d2),
mail AS (SELECT d.status FROM public.agenda_distribution d CROSS JOIN params p WHERE d.institution_id=p.inst AND (d.scheduled_at AT TIME ZONE 'America/Fortaleza')::date BETWEEN p.d1 AND p.d2),
inbox AS (SELECT CASE WHEN d.cancelled_at IS NOT NULL THEN 'cancelled' WHEN d.read_at IS NOT NULL THEN 'read' WHEN d.scheduled_at>now() THEN 'scheduled' ELSE 'available' END AS status FROM public.agenda_editorial_delivery d CROSS JOIN params p WHERE d.institution_id=p.inst AND (d.scheduled_at AT TIME ZONE 'America/Fortaleza')::date BETWEEN p.d1 AND p.d2),
print_jobs AS (SELECT j.id,j.copies,COALESCE((SELECT sum(e.copies) FROM public.agenda_print_events e WHERE e.job_id=j.id),0) AS done FROM public.agenda_print_jobs j CROSS JOIN params p WHERE j.institution_id=p.inst AND (j.created_at AT TIME ZONE 'America/Fortaleza')::date BETWEEN p.d1 AND p.d2)
SELECT
(SELECT COALESCE(jsonb_object_agg(status,n),'{}'::jsonb) FROM (SELECT status,count(*)::int AS n FROM daily GROUP BY status) x) AS daily,
(SELECT COALESCE(jsonb_object_agg(status,n),'{}'::jsonb) FROM (SELECT status,count(*)::int AS n FROM guides GROUP BY status) x) AS guides,
(SELECT COALESCE(jsonb_object_agg(status,n),'{}'::jsonb) FROM (SELECT status,count(*)::int AS n FROM comms GROUP BY status) x) AS communications,
(SELECT COALESCE(jsonb_object_agg(status,n),'{}'::jsonb) FROM (SELECT status,count(*)::int AS n FROM mail GROUP BY status) x) AS email,
(SELECT COALESCE(jsonb_object_agg(status,n),'{}'::jsonb) FROM (SELECT status,count(*)::int AS n FROM inbox GROUP BY status) x) AS inbox,
(SELECT jsonb_build_object('jobs',count(*),'completed',count(*) FILTER(WHERE done>=copies),'planned',COALESCE(sum(copies),0),'confirmed',COALESCE(sum(done),0),'remaining',COALESCE(sum(GREATEST(copies-done,0)),0)) FROM print_jobs) AS printing,
(SELECT count(*)::int FROM teachers) AS teacher_count,
(SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY t.name,t.author_id),'[]'::jsonb) FROM (SELECT t.*,COALESCE(NULLIF(u.display_name,''),'Docente') AS name FROM teachers t LEFT JOIN public.app_users u ON u.id=t.author_id ORDER BY name,t.author_id LIMIT 200) t) AS teachers`;
  return rows[0];
}
