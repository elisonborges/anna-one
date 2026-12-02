BEGIN;
CREATE TABLE public.agenda_curriculum_items (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 assignment_id uuid NOT NULL REFERENCES public.agenda_teaching_assignments(id),
 period_start date NOT NULL, period_end date NOT NULL,
 content jsonb NOT NULL CHECK(jsonb_typeof(content)='object'),
 updated_by uuid NOT NULL REFERENCES public.app_users(id),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(period_start<=period_end AND EXTRACT(YEAR FROM period_start)>=2027 AND EXTRACT(YEAR FROM period_start)=EXTRACT(YEAR FROM period_end))
);
CREATE INDEX agenda_curriculum_items_scope ON public.agenda_curriculum_items(assignment_id,period_start);
CREATE TABLE public.agenda_curriculum_links (
 entry_id uuid PRIMARY KEY REFERENCES public.agenda_class_diary(entry_id),
 items jsonb NOT NULL CHECK(jsonb_typeof(items)='array'),
 updated_by uuid NOT NULL REFERENCES public.app_users(id),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.agenda_curriculum_history (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 assignment_id uuid NOT NULL REFERENCES public.agenda_teaching_assignments(id),
 actor_id uuid NOT NULL REFERENCES public.app_users(id),
 kind text NOT NULL CHECK(kind IN ('plan','link')),
 snapshot jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.agenda_curriculum_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agenda_curriculum_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agenda_curriculum_history ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION public.agenda_curriculum_plan_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a uuid; i uuid; y integer; lo date; hi date;
BEGIN
 IF TG_OP='DELETE' THEN a=OLD.assignment_id;lo=OLD.period_start;hi=OLD.period_end;
 ELSE a=NEW.assignment_id;lo=NEW.period_start;hi=NEW.period_end; END IF;
 SELECT institution_id,academic_year INTO i,y FROM public.agenda_teaching_assignments WHERE id=a;
 PERFORM public.agenda_diary_year_lock(i,y);
 IF EXTRACT(YEAR FROM lo)<>y OR EXTRACT(YEAR FROM hi)<>y THEN RAISE EXCEPTION 'CURRICULUM_YEAR'; END IF;
 IF TG_OP='UPDATE' THEN
  IF NEW.assignment_id<>OLD.assignment_id THEN RAISE EXCEPTION 'CURRICULUM_ASSIGNMENT'; END IF;
  lo=LEAST(lo,OLD.period_start);hi=GREATEST(hi,OLD.period_end);
 END IF;
 IF EXISTS(SELECT 1 FROM public.agenda_diary_closures c WHERE c.assignment_id=a AND c.status IN ('submitted','closed') AND c.period_start<=hi AND c.period_end>=lo) THEN RAISE EXCEPTION 'DIARY_PERIOD_LOCKED' USING ERRCODE='P7501'; END IF;
 IF TG_OP<>'INSERT' THEN
  IF EXISTS(SELECT 1 FROM public.agenda_curriculum_links l JOIN public.agenda_daily_entries e ON e.id=l.entry_id WHERE e.assignment_id=a AND l.items @> jsonb_build_array(jsonb_build_object('id',OLD.id))) THEN RAISE EXCEPTION 'CURRICULUM_ITEM_LINKED' USING ERRCODE='P7502'; END IF;
 END IF;
 IF TG_OP='INSERT' AND (SELECT count(*) FROM public.agenda_curriculum_items WHERE assignment_id=a)>=200 THEN RAISE EXCEPTION 'CURRICULUM_LIMIT' USING ERRCODE='P7502'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER agenda_curriculum_plan_guard BEFORE INSERT OR UPDATE OR DELETE ON public.agenda_curriculum_items FOR EACH ROW EXECUTE FUNCTION public.agenda_curriculum_plan_guard();
CREATE OR REPLACE FUNCTION public.agenda_curriculum_link_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE eid uuid; a uuid; d date; actual jsonb;
BEGIN
 IF TG_OP='DELETE' THEN eid=OLD.entry_id; ELSE eid=NEW.entry_id; END IF;
 SELECT assignment_id,agenda_date INTO a,d FROM public.agenda_daily_entries WHERE id=eid;
 PERFORM public.agenda_diary_assert_open(a,d);
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 IF TG_OP='UPDATE' AND NEW.entry_id<>OLD.entry_id THEN RAISE EXCEPTION 'CURRICULUM_ASSIGNMENT'; END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',p.id,'period_start',p.period_start,'period_end',p.period_end,'content',p.content) ORDER BY p.period_start,p.id),'[]'::jsonb) INTO actual
 FROM public.agenda_curriculum_items p WHERE p.assignment_id=a AND p.id IN (SELECT (x->>'id')::uuid FROM jsonb_array_elements(NEW.items) x);
 IF jsonb_array_length(actual)<>jsonb_array_length(NEW.items) OR jsonb_array_length(actual)>20 THEN RAISE EXCEPTION 'CURRICULUM_ITEMS_INVALID' USING ERRCODE='P7502'; END IF;
 NEW.items=actual;
 RETURN NEW;
END $$;
CREATE TRIGGER agenda_curriculum_link_guard BEFORE INSERT OR UPDATE OR DELETE ON public.agenda_curriculum_links FOR EACH ROW EXECUTE FUNCTION public.agenda_curriculum_link_guard();
REVOKE EXECUTE ON FUNCTION public.agenda_curriculum_plan_guard(),public.agenda_curriculum_link_guard() FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.agenda_diary_snapshot(a uuid,lo date,hi date,today date) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE cal jsonb; sch jsonb; meta jsonb; rec jsonb; pending jsonb; totals jsonb; configured boolean; curriculum jsonb;
BEGIN
 SELECT jsonb_build_object('institution',i.name,'year',t.academic_year,'teacher',COALESCE(NULLIF(u.display_name,''),'Docente'),'grade',t.grade,'classroom',t.classroom,'subject',t.subject,'start',lo,'end',hi,'generated_on',today)
 INTO meta FROM public.agenda_teaching_assignments t JOIN public.institutions i ON i.id=t.institution_id JOIN public.app_users u ON u.id=t.teacher_user_id WHERE t.id=a;
 SELECT c.config,s.config INTO cal,sch FROM public.agenda_teaching_assignments t LEFT JOIN public.agenda_school_calendars c ON c.institution_id=t.institution_id AND c.academic_year=t.academic_year LEFT JOIN public.agenda_class_schedules s ON s.assignment_id=t.id WHERE t.id=a;
 configured=cal IS NOT NULL AND sch IS NOT NULL;
 WITH days AS (SELECT g::date AS day FROM generate_series(lo::timestamp,hi::timestamp,interval '1 day') g),
 planned AS (SELECT day,public.agenda_diary_day_slots(cal,sch,day) AS slots FROM days),
 records AS (SELECT e.id,e.agenda_date,d.lesson_count,d.taught_content,d.confirmed_at,d.confirmed_by,COALESCE((SELECT l.items FROM public.agenda_curriculum_links l WHERE l.entry_id=e.id),'[]'::jsonb) AS curriculum_items,e.updated_at>d.source_updated_at AS changed FROM public.agenda_daily_entries e LEFT JOIN public.agenda_class_diary d ON d.entry_id=e.id WHERE e.assignment_id=a AND e.agenda_date BETWEEN lo AND hi),
 joined AS (SELECT p.day,p.slots,jsonb_array_length(p.slots) AS planned,r.*,COALESCE(r.lesson_count,0) AS actual FROM planned p LEFT JOIN records r ON r.agenda_date=p.day),
 flags AS (SELECT *,CASE WHEN day>today THEN NULL WHEN id IS NOT NULL AND confirmed_at IS NULL THEN 'Sem confirmação' WHEN confirmed_at IS NOT NULL AND changed THEN 'Agenda alterada após confirmação' WHEN configured AND planned>0 AND id IS NULL THEN 'Sem registro' WHEN configured AND actual<planned THEN 'Quantidade inferior à prevista' WHEN configured AND actual>planned THEN 'Quantidade superior à prevista' ELSE NULL END AS issue FROM joined)
 SELECT
 COALESCE(jsonb_agg(jsonb_build_object('date',day,'lessons',actual,'content',taught_content,'changed',COALESCE(changed,false),'confirmed_at',confirmed_at,'confirmed_by',confirmed_by,'curriculum_items',curriculum_items) ORDER BY day) FILTER(WHERE confirmed_at IS NOT NULL),'[]'::jsonb),
 COALESCE(jsonb_agg(jsonb_build_object('date',day,'status',issue,'planned',CASE WHEN configured THEN planned ELSE NULL END,'confirmed',actual,'reason','') ORDER BY day) FILTER(WHERE issue IS NOT NULL),'[]'::jsonb),
 jsonb_build_object('confirmed_lessons',COALESCE(sum(actual),0),'confirmed_dates',count(*) FILTER(WHERE confirmed_at IS NOT NULL),'expected_lessons',CASE WHEN configured THEN COALESCE(sum(planned),0) ELSE NULL END,'expected_minutes',CASE WHEN configured THEN COALESCE(sum((SELECT COALESCE(sum(EXTRACT(EPOCH FROM ((x->>'end')::time-(x->>'start')::time))/60),0) FROM jsonb_array_elements(slots) x)),0) ELSE NULL END)
 INTO rec,pending,totals FROM flags;
 SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY p.period_start,p.id),'[]'::jsonb) INTO curriculum FROM public.agenda_curriculum_items p WHERE p.assignment_id=a AND p.period_start<=hi AND p.period_end>=lo;
 RETURN jsonb_build_object('curriculum_plan',curriculum,'metadata',meta,'configured',configured,'entries',rec,'pending',pending,'totals',totals,'ready',configured AND hi<=today AND jsonb_array_length(pending)=0);
END $$;

COMMIT;
