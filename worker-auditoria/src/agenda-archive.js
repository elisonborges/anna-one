// Canonical annual export scope matches tools/anna-storage/agenda-year-export.sql.
const MAX_ROWS=20000,MAX_BYTES=8*1024*1024;
export async function agendaArchiveYear(sql,institution,year,actor){
 const rows=await sql`WITH
 scope AS (
 SELECT i.id AS institution_id,${year}::int AS academic_year
 FROM public.institutions i
 WHERE i.id=${institution}::uuid AND i.status='active' AND (
  EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=${actor}::uuid)
  OR EXISTS(SELECT 1 FROM public.memberships m
   JOIN public.modules mo ON mo.code='agenda' AND mo.status='available'
   JOIN public.institution_modules im ON im.institution_id=m.institution_id AND im.module_id=mo.id AND im.enabled
   LEFT JOIN public.institutions parent ON parent.id=i.parent_institution_id
   LEFT JOIN business.master_effective_institution_modules pim ON pim.institution_id=parent.id AND pim.module_id=mo.id
   LEFT JOIN public.user_module_permissions up ON up.institution_id=i.id AND up.user_id=m.user_id AND up.module_id=mo.id
   WHERE m.institution_id=i.id AND m.user_id=${actor}::uuid AND m.active AND m.role='institution_admin'
   AND (parent.id IS NULL OR (parent.status='active' AND pim.enabled=true))
   AND (up.enabled=true OR NOT EXISTS(SELECT 1 FROM public.user_module_permissions p WHERE p.institution_id=i.id AND p.user_id=m.user_id)))
 )),
 inst AS (SELECT i.* FROM public.institutions i JOIN scope s ON i.id=s.institution_id),
 a AS (SELECT t.* FROM public.agenda_teaching_assignments t JOIN scope s USING(institution_id,academic_year)),
 d AS (SELECT e.* FROM public.agenda_daily_entries e JOIN a ON a.id=e.assignment_id),
 c AS (SELECT x.* FROM public.agenda_diary_closures x JOIN a ON a.id=x.assignment_id),
 cal AS (SELECT x.* FROM public.agenda_school_calendars x JOIN scope s USING(institution_id,academic_year)),
 g AS (SELECT x.* FROM public.agenda_study_guides x JOIN scope s USING(institution_id,academic_year)),
 docs AS (SELECT x.* FROM public.agenda_communications_central x JOIN scope s USING(institution_id) WHERE extract(year FROM x.created_at AT TIME ZONE 'America/Fortaleza')=s.academic_year),
 j AS (SELECT x.* FROM public.agenda_print_jobs x JOIN scope s USING(institution_id)
  WHERE CASE x.snapshot->>'kind'
   WHEN 'study_guide' THEN EXISTS(SELECT 1 FROM g WHERE g.id::text=x.snapshot->>'guide_id')
   WHEN 'communication' THEN EXISTS(SELECT 1 FROM docs WHERE docs.id::text=x.snapshot->>'document_id')
   ELSE extract(year FROM x.agenda_date)=s.academic_year END),
 ex AS (SELECT x.* FROM public.agenda_diary_export_events x JOIN a ON a.id=x.assignment_id JOIN scope s ON s.institution_id=x.institution_id),
 data AS (
 SELECT 0 AS rank,'_scope'::text AS name,jsonb_build_object(
 'institution_exists',EXISTS(SELECT 1 FROM inst),'institution_id',s.institution_id,'academic_year',s.academic_year,
 'captured_at',transaction_timestamp(),'assignment_count',(SELECT count(*) FROM a),
 'past_year',s.academic_year<extract(year FROM now() AT TIME ZONE 'America/Fortaleza'),
 'all_assignments_closed',EXISTS(SELECT 1 FROM cal) AND EXISTS(SELECT 1 FROM a) AND NOT EXISTS(
 SELECT 1 FROM a CROSS JOIN cal WHERE NOT COALESCE((
 SELECT range_agg(daterange(c.period_start,c.period_end,'[]')) @> daterange((cal.config->>'start')::date,(cal.config->>'end')::date,'[]')
 FROM c WHERE c.assignment_id=a.id AND c.status='closed'),false)),
 'export_version',2,
 'archive_only',true,'deletion_authorized',false) AS row FROM scope s
 UNION ALL SELECT 1,'institutions',jsonb_build_object('id',id,'name',name,'parent_institution_id',parent_institution_id) FROM inst
 UNION ALL SELECT 2,'agenda_teaching_assignments',to_jsonb(a) FROM a
 UNION ALL SELECT 3,'agenda_daily_entries',to_jsonb(d) FROM d
 UNION ALL SELECT 4,'agenda_daily_entry_history',to_jsonb(x) FROM public.agenda_daily_entry_history x JOIN d ON d.id=x.entry_id
 UNION ALL SELECT 5,'agenda_class_diary',to_jsonb(x) FROM public.agenda_class_diary x JOIN d ON d.id=x.entry_id
 UNION ALL SELECT 6,'agenda_class_diary_history',to_jsonb(x) FROM public.agenda_class_diary_history x JOIN d ON d.id=x.entry_id
 UNION ALL SELECT 7,'agenda_school_calendars',to_jsonb(cal) FROM cal
 UNION ALL SELECT 8,'agenda_class_schedules',to_jsonb(x) FROM public.agenda_class_schedules x JOIN a ON a.id=x.assignment_id
 UNION ALL SELECT 9,'agenda_calendar_history',to_jsonb(x) FROM public.agenda_calendar_history x JOIN scope s USING(institution_id,academic_year)
 UNION ALL SELECT 10,'agenda_diary_closures',to_jsonb(c) FROM c
 UNION ALL SELECT 11,'agenda_diary_closure_history',to_jsonb(x) FROM public.agenda_diary_closure_history x JOIN c ON c.id=x.closure_id
 UNION ALL SELECT 12,'agenda_curriculum_items',to_jsonb(x) FROM public.agenda_curriculum_items x JOIN a ON a.id=x.assignment_id
 UNION ALL SELECT 13,'agenda_curriculum_links',to_jsonb(x) FROM public.agenda_curriculum_links x JOIN d ON d.id=x.entry_id
 UNION ALL SELECT 14,'agenda_curriculum_history',to_jsonb(x) FROM public.agenda_curriculum_history x JOIN a ON a.id=x.assignment_id
 UNION ALL SELECT 15,'agenda_diary_export_events',to_jsonb(ex) FROM ex
 UNION ALL SELECT 16,'agenda_diary_export_receipts',to_jsonb(x) FROM public.agenda_diary_export_receipts x JOIN ex ON ex.id=x.export_id
 UNION ALL SELECT 17,'agenda_diary_export_templates',to_jsonb(x) FROM public.agenda_diary_export_templates x JOIN scope s USING(institution_id) WHERE x.id IN (SELECT template_id FROM ex)
 UNION ALL SELECT 18,'agenda_study_guides',to_jsonb(g) FROM g
 UNION ALL SELECT 19,'agenda_study_guide_subjects',to_jsonb(x) FROM public.agenda_study_guide_subjects x JOIN g ON g.id=x.guide_id
 UNION ALL SELECT 20,'agenda_notifications',to_jsonb(x) FROM public.agenda_notifications x JOIN g ON g.id=x.guide_id JOIN scope s ON s.institution_id=x.institution_id
 UNION ALL SELECT 21,'agenda_print_jobs',to_jsonb(j) FROM j
 UNION ALL SELECT 22,'agenda_print_events',to_jsonb(x) FROM public.agenda_print_events x JOIN j ON j.id=x.job_id
 UNION ALL SELECT 23,'agenda_editorial_delivery',to_jsonb(x) FROM public.agenda_editorial_delivery x JOIN j ON j.id=x.job_id JOIN scope s ON s.institution_id=x.institution_id
 UNION ALL SELECT 24,'agenda_communications_central',to_jsonb(docs) FROM docs
 UNION ALL SELECT 25,'agenda_distribution',to_jsonb(x) FROM public.agenda_distribution x JOIN docs ON docs.id=x.document_id JOIN scope s ON s.institution_id=x.institution_id
 UNION ALL SELECT 26,'agenda_assignment_import_batches',to_jsonb(x) FROM public.agenda_assignment_import_batches x JOIN scope s USING(institution_id) WHERE x.assignment_ids && ARRAY(SELECT id FROM a)
),
 bounded AS MATERIALIZED (SELECT * FROM data LIMIT ${MAX_ROWS+1}),
 stats AS (SELECT count(*)::int AS count,COALESCE(sum(octet_length(row::text)+octet_length(name)+32),0)::bigint AS bytes FROM bounded)
 SELECT count,bytes,CASE WHEN count<=${MAX_ROWS} AND bytes<=${MAX_BYTES} THEN
 (SELECT jsonb_agg(jsonb_build_object('table',name,'row',row) ORDER BY rank,row->>'id',row->>'entry_id',row->>'assignment_id') FROM bounded)
 ELSE NULL END AS records FROM stats`;
 const result=rows[0];
 if(!result?.count)return {error:"Instituição ou permissão indisponível",status:403};
 if(!result?.records)return {error:"Pacote excede o limite seguro da exportação no navegador. Use o utilitário local de backup integral ou anual.",status:413};
 const scoped=result.records[0];
 if(scoped?.table!=="_scope"||scoped.row?.institution_id!==institution||scoped.row?.academic_year!==year||!scoped.row?.institution_exists)return {error:"Instituição indisponível",status:403};
 return {records:result.records,count:result.count,bytes:Number(result.bytes),status:200};
}
