-- P5: fechamentos versionados e barreiras transacionais. Sem alteração de registros anteriores.
BEGIN;
CREATE TABLE IF NOT EXISTS public.agenda_diary_closures (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 assignment_id uuid NOT NULL REFERENCES public.agenda_teaching_assignments(id),
 period_start date NOT NULL, period_end date NOT NULL,
 status text NOT NULL CHECK(status IN ('submitted','closed','returned','reopened')),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 snapshot jsonb NOT NULL,
 submitted_by uuid NOT NULL REFERENCES public.app_users(id),
 updated_by uuid NOT NULL REFERENCES public.app_users(id),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(assignment_id,period_start,period_end),
 CHECK(period_start<=period_end AND EXTRACT(YEAR FROM period_start)>=2027 AND EXTRACT(YEAR FROM period_start)=EXTRACT(YEAR FROM period_end))
);
CREATE TABLE IF NOT EXISTS public.agenda_diary_closure_history (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 closure_id uuid NOT NULL REFERENCES public.agenda_diary_closures(id),
 actor_id uuid NOT NULL REFERENCES public.app_users(id),
 action text NOT NULL CHECK(action IN ('submit','close','return','reopen')),
 note text NOT NULL DEFAULT '',
 version jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agenda_diary_closure_history_idx ON public.agenda_diary_closure_history(closure_id,created_at);
ALTER TABLE public.agenda_diary_closures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agenda_diary_closure_history ENABLE ROW LEVEL SECURITY;

-- Serializa alterações relevantes e fechamento por instituição/ano.
CREATE OR REPLACE FUNCTION public.agenda_diary_year_lock(i uuid,y integer) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF y>=2027 THEN PERFORM pg_advisory_xact_lock(hashtextextended('agenda-diary:'||i::text||':'||y::text,0)); END IF;
END $$;
CREATE OR REPLACE FUNCTION public.agenda_diary_assert_open(a uuid,d date) RETURNS void LANGUAGE plpgsql AS $$
DECLARE i uuid; y integer;
BEGIN
 SELECT institution_id,academic_year INTO i,y FROM public.agenda_teaching_assignments WHERE id=a;
 IF i IS NULL OR y<2027 THEN RETURN; END IF;
 PERFORM public.agenda_diary_year_lock(i,y);
 IF EXISTS(SELECT 1 FROM public.agenda_diary_closures c WHERE c.assignment_id=a AND c.status IN ('submitted','closed') AND d BETWEEN c.period_start AND c.period_end) THEN
  RAISE EXCEPTION 'DIARY_PERIOD_LOCKED' USING ERRCODE='P7501';
 END IF;
END $$;
CREATE OR REPLACE FUNCTION public.agenda_diary_daily_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN PERFORM public.agenda_diary_assert_open(OLD.assignment_id,OLD.agenda_date); END IF;
 IF TG_OP<>'DELETE' THEN PERFORM public.agenda_diary_assert_open(NEW.assignment_id,NEW.agenda_date); RETURN NEW; END IF;
 RETURN OLD;
END $$;
CREATE OR REPLACE FUNCTION public.agenda_diary_record_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a uuid; d date;
BEGIN
 IF TG_OP<>'INSERT' THEN SELECT assignment_id,agenda_date INTO a,d FROM public.agenda_daily_entries WHERE id=OLD.entry_id; PERFORM public.agenda_diary_assert_open(a,d); END IF;
 IF TG_OP<>'DELETE' THEN SELECT assignment_id,agenda_date INTO a,d FROM public.agenda_daily_entries WHERE id=NEW.entry_id; PERFORM public.agenda_diary_assert_open(a,d); RETURN NEW; END IF;
 RETURN OLD;
END $$;
CREATE TRIGGER agenda_diary_daily_guard BEFORE INSERT OR UPDATE OR DELETE ON public.agenda_daily_entries FOR EACH ROW EXECUTE FUNCTION public.agenda_diary_daily_guard();
CREATE TRIGGER agenda_diary_record_guard BEFORE INSERT OR UPDATE OR DELETE ON public.agenda_class_diary FOR EACH ROW EXECUTE FUNCTION public.agenda_diary_record_guard();

-- A previsão usa a mesma precedência do P2: fechamento institucional, exceção individual, grade.
CREATE OR REPLACE FUNCTION public.agenda_diary_day_slots(cal jsonb,sch jsonb,d date) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE g jsonb; s jsonb; wd integer;
BEGIN
 IF cal IS NULL OR sch IS NULL OR d<(cal->>'start')::date OR d>(cal->>'end')::date THEN RETURN '[]'::jsonb; END IF;
 SELECT x INTO g FROM jsonb_array_elements(cal->'exceptions') x WHERE x->>'date'=d::text;
 IF g->>'kind'='closed' THEN RETURN '[]'::jsonb; END IF;
 SELECT x INTO s FROM jsonb_array_elements(sch->'exceptions') x WHERE x->>'date'=d::text;
 IF s IS NOT NULL THEN RETURN COALESCE(s->'slots','[]'::jsonb); END IF;
 wd=CASE WHEN g->>'kind'='replacement' THEN (g->>'weekday')::integer ELSE EXTRACT(ISODOW FROM d)::integer END;
 SELECT x INTO s FROM jsonb_array_elements(sch->'weekly') x WHERE (x->>'weekday')::integer=wd;
 RETURN COALESCE(s->'slots','[]'::jsonb);
END $$;
-- Permite ajustar calendário/grade para datas abertas, mas não alterar horários de datas protegidas.
CREATE OR REPLACE FUNCTION public.agenda_diary_config_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE i uuid; y integer; a uuid; oldcal jsonb; newcal jsonb; oldsch jsonb; newsch jsonb; r record; d date;
BEGIN
 IF TG_TABLE_NAME='agenda_school_calendars' THEN
  IF TG_OP='DELETE' THEN i=OLD.institution_id;y=OLD.academic_year;oldcal=OLD.config;newcal=NULL;
  ELSIF TG_OP='INSERT' THEN i=NEW.institution_id;y=NEW.academic_year;newcal=NEW.config; SELECT config INTO oldcal FROM public.agenda_school_calendars WHERE institution_id=i AND academic_year=y;
  ELSE i=NEW.institution_id;y=NEW.academic_year;oldcal=OLD.config;newcal=NEW.config; END IF;
 ELSE
  IF TG_OP='DELETE' THEN a=OLD.assignment_id;oldsch=OLD.config;newsch=NULL;
  ELSIF TG_OP='INSERT' THEN a=NEW.assignment_id;newsch=NEW.config; SELECT config INTO oldsch FROM public.agenda_class_schedules WHERE assignment_id=a;
  ELSE a=NEW.assignment_id;oldsch=OLD.config;newsch=NEW.config; END IF;
  SELECT institution_id,academic_year INTO i,y FROM public.agenda_teaching_assignments WHERE id=a;
 END IF;
 PERFORM public.agenda_diary_year_lock(i,y);
 IF TG_OP='INSERT' THEN
  IF TG_TABLE_NAME='agenda_school_calendars' THEN SELECT config INTO oldcal FROM public.agenda_school_calendars WHERE institution_id=i AND academic_year=y;
  ELSE SELECT config INTO oldsch FROM public.agenda_class_schedules WHERE assignment_id=a; END IF;
 END IF;
 FOR r IN SELECT c.period_start,c.period_end,cs.config AS sch,sc.config AS cal
  FROM public.agenda_diary_closures c JOIN public.agenda_teaching_assignments ta ON ta.id=c.assignment_id
  LEFT JOIN public.agenda_class_schedules cs ON cs.assignment_id=ta.id
  LEFT JOIN public.agenda_school_calendars sc ON sc.institution_id=ta.institution_id AND sc.academic_year=ta.academic_year
  WHERE ta.institution_id=i AND ta.academic_year=y AND (a IS NULL OR ta.id=a) AND c.status IN ('submitted','closed')
 LOOP
  IF TG_TABLE_NAME='agenda_school_calendars' THEN oldsch=r.sch;newsch=r.sch; ELSE oldcal=r.cal;newcal=r.cal; END IF;
  FOR d IN SELECT g::date FROM generate_series(r.period_start::timestamp,r.period_end::timestamp,interval '1 day') g LOOP
   IF public.agenda_diary_day_slots(oldcal,oldsch,d) IS DISTINCT FROM public.agenda_diary_day_slots(newcal,newsch,d) THEN
    RAISE EXCEPTION 'DIARY_PERIOD_LOCKED' USING ERRCODE='P7501';
   END IF;
  END LOOP;
 END LOOP;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER agenda_diary_calendar_guard BEFORE INSERT OR UPDATE OR DELETE ON public.agenda_school_calendars FOR EACH ROW EXECUTE FUNCTION public.agenda_diary_config_guard();
CREATE TRIGGER agenda_diary_schedule_guard BEFORE INSERT OR UPDATE OR DELETE ON public.agenda_class_schedules FOR EACH ROW EXECUTE FUNCTION public.agenda_diary_config_guard();

-- Protege identidade da atribuição; ativação/inativação não altera o snapshot histórico.
CREATE OR REPLACE FUNCTION public.agenda_diary_assignment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM public.agenda_diary_year_lock(OLD.institution_id,OLD.academic_year);
 IF EXISTS(SELECT 1 FROM public.agenda_diary_closures WHERE assignment_id=OLD.id AND status IN ('submitted','closed')) THEN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'DIARY_PERIOD_LOCKED' USING ERRCODE='P7501'; END IF;
  IF (OLD.institution_id,OLD.academic_year,OLD.teacher_user_id,OLD.grade,OLD.classroom,OLD.subject) IS DISTINCT FROM (NEW.institution_id,NEW.academic_year,NEW.teacher_user_id,NEW.grade,NEW.classroom,NEW.subject) THEN RAISE EXCEPTION 'DIARY_PERIOD_LOCKED' USING ERRCODE='P7501'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER agenda_diary_assignment_guard BEFORE UPDATE OR DELETE ON public.agenda_teaching_assignments FOR EACH ROW EXECUTE FUNCTION public.agenda_diary_assignment_guard();

-- Snapshot: somente conteúdo confirmado, pendências explícitas e previsão por dia.
CREATE OR REPLACE FUNCTION public.agenda_diary_snapshot(a uuid,lo date,hi date,today date) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE cal jsonb; sch jsonb; meta jsonb; rec jsonb; pending jsonb; totals jsonb; configured boolean;
BEGIN
 SELECT jsonb_build_object('institution',i.name,'year',t.academic_year,'teacher',COALESCE(NULLIF(u.display_name,''),'Docente'),'grade',t.grade,'classroom',t.classroom,'subject',t.subject,'start',lo,'end',hi,'generated_on',today)
 INTO meta FROM public.agenda_teaching_assignments t JOIN public.institutions i ON i.id=t.institution_id JOIN public.app_users u ON u.id=t.teacher_user_id WHERE t.id=a;
 SELECT c.config,s.config INTO cal,sch FROM public.agenda_teaching_assignments t LEFT JOIN public.agenda_school_calendars c ON c.institution_id=t.institution_id AND c.academic_year=t.academic_year LEFT JOIN public.agenda_class_schedules s ON s.assignment_id=t.id WHERE t.id=a;
 configured=cal IS NOT NULL AND sch IS NOT NULL;
 WITH days AS (SELECT g::date AS day FROM generate_series(lo::timestamp,hi::timestamp,interval '1 day') g),
 planned AS (SELECT day,public.agenda_diary_day_slots(cal,sch,day) AS slots FROM days),
 records AS (SELECT e.id,e.agenda_date,d.lesson_count,d.taught_content,d.confirmed_at,d.confirmed_by,e.updated_at>d.source_updated_at AS changed FROM public.agenda_daily_entries e LEFT JOIN public.agenda_class_diary d ON d.entry_id=e.id WHERE e.assignment_id=a AND e.agenda_date BETWEEN lo AND hi),
 joined AS (SELECT p.day,p.slots,jsonb_array_length(p.slots) AS planned,r.*,COALESCE(r.lesson_count,0) AS actual FROM planned p LEFT JOIN records r ON r.agenda_date=p.day),
 flags AS (SELECT *,CASE WHEN day>today THEN NULL WHEN id IS NOT NULL AND confirmed_at IS NULL THEN 'Sem confirmação' WHEN confirmed_at IS NOT NULL AND changed THEN 'Agenda alterada após confirmação' WHEN configured AND planned>0 AND id IS NULL THEN 'Sem registro' WHEN configured AND actual<planned THEN 'Quantidade inferior à prevista' WHEN configured AND actual>planned THEN 'Quantidade superior à prevista' ELSE NULL END AS issue FROM joined)
 SELECT
 COALESCE(jsonb_agg(jsonb_build_object('date',day,'lessons',actual,'content',taught_content,'changed',COALESCE(changed,false),'confirmed_at',confirmed_at,'confirmed_by',confirmed_by) ORDER BY day) FILTER(WHERE confirmed_at IS NOT NULL),'[]'::jsonb),
 COALESCE(jsonb_agg(jsonb_build_object('date',day,'status',issue,'planned',CASE WHEN configured THEN planned ELSE NULL END,'confirmed',actual,'reason','') ORDER BY day) FILTER(WHERE issue IS NOT NULL),'[]'::jsonb),
 jsonb_build_object('confirmed_lessons',COALESCE(sum(actual),0),'confirmed_dates',count(*) FILTER(WHERE confirmed_at IS NOT NULL),'expected_lessons',CASE WHEN configured THEN COALESCE(sum(planned),0) ELSE NULL END,'expected_minutes',CASE WHEN configured THEN COALESCE(sum((SELECT COALESCE(sum(EXTRACT(EPOCH FROM ((x->>'end')::time-(x->>'start')::time))/60),0) FROM jsonb_array_elements(slots) x)),0) ELSE NULL END)
 INTO rec,pending,totals FROM flags;
 RETURN jsonb_build_object('metadata',meta,'configured',configured,'entries',rec,'pending',pending,'totals',totals,'ready',configured AND hi<=today AND jsonb_array_length(pending)=0);
END $$;

CREATE OR REPLACE FUNCTION public.agenda_diary_transition(i uuid,a uuid,actor uuid,is_manager boolean,lo date,hi date,today date,act text,note text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE ta record; c public.agenda_diary_closures%ROWTYPE; snap jsonb; previous text; next_status text;
BEGIN
 SELECT * INTO ta FROM public.agenda_teaching_assignments WHERE id=a AND institution_id=i;
 IF NOT FOUND OR ta.academic_year<2027 OR EXTRACT(YEAR FROM lo)<>ta.academic_year OR EXTRACT(YEAR FROM hi)<>ta.academic_year OR lo>hi THEN RETURN jsonb_build_object('error','Atribuição ou período inválido','status',403); END IF;
 PERFORM public.agenda_diary_year_lock(i,ta.academic_year);
 SELECT * INTO c FROM public.agenda_diary_closures WHERE assignment_id=a AND period_start=lo AND period_end=hi;
 previous=c.status;
 IF act='submit' THEN
  IF actor<>ta.teacher_user_id THEN RETURN jsonb_build_object('error','Somente o professor responsável pode encaminhar','status',403); END IF;
  IF previous IN ('submitted','closed') THEN RETURN jsonb_build_object('error','Período já encaminhado ou fechado','status',409); END IF;
  IF EXISTS(SELECT 1 FROM public.agenda_diary_closures x WHERE x.assignment_id=a AND x.status IN ('submitted','closed') AND x.period_start<=hi AND x.period_end>=lo AND NOT (x.status='closed' AND x.period_start>=lo AND x.period_end<=hi AND (x.period_start<>lo OR x.period_end<>hi))) THEN RETURN jsonb_build_object('error','Existe período sobreposto protegido','status',409); END IF;
  snap=public.agenda_diary_snapshot(a,lo,hi,today);
  IF NOT (snap->>'ready')::boolean THEN RETURN jsonb_build_object('error','Período não encerrado, calendário/grade ausente ou pendências de conferência','status',409,'preview',snap); END IF;
  next_status='submitted';
  INSERT INTO public.agenda_diary_closures(assignment_id,period_start,period_end,status,snapshot,submitted_by,updated_by) VALUES(a,lo,hi,next_status,snap,actor,actor)
  ON CONFLICT(assignment_id,period_start,period_end) DO UPDATE SET status=EXCLUDED.status,snapshot=EXCLUDED.snapshot,revision=agenda_diary_closures.revision+1,submitted_by=actor,updated_by=actor,updated_at=now() RETURNING * INTO c;
 ELSIF act IN ('close','return','reopen') THEN
  IF NOT is_manager THEN RETURN jsonb_build_object('error','Acesso restrito à gestão','status',403); END IF;
  IF act IN ('close','return') AND previous IS DISTINCT FROM 'submitted' OR act='reopen' AND previous IS DISTINCT FROM 'closed' THEN RETURN jsonb_build_object('error','Transição indisponível','status',409); END IF;
  IF act IN ('return','reopen') AND length(btrim(COALESCE(note,'')))=0 THEN RETURN jsonb_build_object('error','Informe justificativa','status',400); END IF;
  IF act='reopen' AND EXISTS(SELECT 1 FROM public.agenda_diary_closures x WHERE x.assignment_id=a AND x.id<>c.id AND x.status IN ('submitted','closed') AND x.period_start<=lo AND x.period_end>=hi) THEN RETURN jsonb_build_object('error','Reabra primeiro o período maior que protege estas datas','status',409); END IF;
  next_status=CASE act WHEN 'close' THEN 'closed' WHEN 'return' THEN 'returned' ELSE 'reopened' END;
  UPDATE public.agenda_diary_closures SET status=next_status,updated_by=actor,updated_at=now() WHERE id=c.id RETURNING * INTO c;
 ELSE RETURN jsonb_build_object('error','Ação inválida','status',400); END IF;
 INSERT INTO public.agenda_diary_closure_history(closure_id,actor_id,action,note,version) VALUES(c.id,actor,act,COALESCE(note,''),to_jsonb(c));
 RETURN jsonb_build_object('saved',true,'closure',to_jsonb(c));
END $$;
REVOKE EXECUTE ON FUNCTION public.agenda_diary_year_lock(uuid,integer),public.agenda_diary_assert_open(uuid,date),public.agenda_diary_daily_guard(),public.agenda_diary_record_guard(),public.agenda_diary_day_slots(jsonb,jsonb,date),public.agenda_diary_config_guard(),public.agenda_diary_assignment_guard(),public.agenda_diary_snapshot(uuid,date,date,date),public.agenda_diary_transition(uuid,uuid,uuid,boolean,date,date,date,text,text) FROM PUBLIC;
COMMIT;
