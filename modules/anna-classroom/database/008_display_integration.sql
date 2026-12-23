-- Classroom v0.3.5: public-safe institutional notices through the existing private Connect/Display feed.
-- No automatic activation, credentials, student data or free text. Agenda notices retain priority.
CREATE TABLE IF NOT EXISTS anna_classroom.display_policies (
 institution_id uuid PRIMARY KEY REFERENCES public.institutions(id),
 enabled boolean NOT NULL DEFAULT false,
 generation uuid NOT NULL DEFAULT gen_random_uuid(),
 changed_by uuid NOT NULL, changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS anna_classroom.display_notices (
 id uuid PRIMARY KEY, institution_id uuid NOT NULL REFERENCES public.institutions(id),
 generation uuid NOT NULL, class_id uuid, assignment_id uuid, assignment_publication timestamptz,
 channel_id uuid NOT NULL, screen_id uuid NOT NULL,
 template text NOT NULL CHECK(template IN ('avaliacoes','evento_escolar','reuniao')),
 event_date date NOT NULL CHECK(event_date BETWEEN DATE '2020-01-01' AND DATE '2099-12-31'),
 event_time time, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
 created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz, revoked_by uuid,
 FOREIGN KEY(class_id,institution_id) REFERENCES anna_classroom.classes(id,institution_id) ON DELETE RESTRICT,
 FOREIGN KEY(assignment_id,institution_id) REFERENCES anna_classroom.assignments(id,institution_id) ON DELETE RESTRICT,
 CHECK(ends_at>starts_at AND ends_at<=starts_at+interval '31 days'),
 CHECK((assignment_id IS NULL AND assignment_publication IS NULL AND template IN ('evento_escolar','reuniao'))
 OR (assignment_id IS NOT NULL AND assignment_publication IS NOT NULL AND class_id IS NOT NULL AND template IN ('evento_escolar','avaliacoes')))
);
CREATE INDEX IF NOT EXISTS classroom_notice_screen ON anna_classroom.display_notices(institution_id,channel_id,screen_id,starts_at,ends_at) WHERE revoked_at IS NULL;
CREATE TABLE IF NOT EXISTS anna_classroom.display_notice_history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 institution_id uuid NOT NULL REFERENCES public.institutions(id), notice_id uuid REFERENCES anna_classroom.display_notices(id) ON DELETE RESTRICT,
 actor_id uuid NOT NULL, action text NOT NULL CHECK(action IN ('enabled','disabled','published','revoked')),
 occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION anna_classroom.display_module_enabled(p_inst uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT EXISTS(SELECT 1 FROM public.institutions i
 JOIN public.modules m ON m.code='turmas-e-alunos' AND m.status='available'
 JOIN business.master_effective_institution_modules e ON e.institution_id=i.id AND e.module_id=m.id AND e.enabled
 WHERE i.id=p_inst AND i.status='active' AND (i.parent_institution_id IS NULL OR EXISTS(
 SELECT 1 FROM public.institutions p JOIN business.master_effective_institution_modules pe ON pe.institution_id=p.id AND pe.module_id=m.id AND pe.enabled
 WHERE p.id=i.parent_institution_id AND p.status='active')))
$$;
CREATE OR REPLACE FUNCTION anna_classroom.display_notice_valid(p_inst uuid,p_class uuid,p_assignment uuid,p_published timestamptz)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT p_assignment IS NULL OR EXISTS(SELECT 1 FROM anna_classroom.assignments a JOIN anna_classroom.lessons l ON l.id=a.lesson_id AND l.institution_id=a.institution_id
 WHERE a.id=p_assignment AND a.institution_id=p_inst AND l.class_id=p_class AND a.student_visible AND a.published_at=p_published)
$$;
CREATE OR REPLACE FUNCTION anna_classroom.set_display_policy(p_actor uuid,p_inst uuid,p_enabled boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE prior boolean;
BEGIN
 IF p_enabled IS NULL OR anna_classroom.central_module_role(p_actor,p_inst,'turmas-e-alunos') IS DISTINCT FROM 'master'
 OR (p_enabled AND NOT anna_classroom.display_module_enabled(p_inst)) THEN RETURN false; END IF;
 SELECT enabled INTO prior FROM anna_classroom.display_policies WHERE institution_id=p_inst FOR UPDATE;
 IF FOUND AND prior=p_enabled THEN RETURN true; END IF;
 INSERT INTO anna_classroom.display_policies(institution_id,enabled,changed_by) VALUES(p_inst,p_enabled,p_actor)
 ON CONFLICT(institution_id) DO UPDATE SET enabled=excluded.enabled,
 generation=CASE WHEN anna_classroom.display_policies.enabled IS DISTINCT FROM excluded.enabled THEN gen_random_uuid() ELSE anna_classroom.display_policies.generation END,changed_by=p_actor,changed_at=clock_timestamp();
 INSERT INTO anna_classroom.display_notice_history(institution_id,actor_id,action) VALUES(p_inst,p_actor,CASE WHEN p_enabled THEN 'enabled' ELSE 'disabled' END);
 RETURN true;
END $$;
CREATE OR REPLACE FUNCTION anna_classroom.publish_display_notice(p_actor uuid,p_inst uuid,p_id uuid,p_class uuid,p_assignment uuid,p_channel uuid,p_screen uuid,p_template text,p_date date,p_time time,p_starts timestamptz,p_ends timestamptz)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE policy anna_classroom.display_policies%ROWTYPE; pub timestamptz; result uuid;
BEGIN
 IF NOT anna_classroom.can_manage_institution(p_actor,p_inst) OR NOT anna_classroom.display_module_enabled(p_inst)
 OR p_id IS NULL OR p_channel IS NULL OR p_screen IS NULL OR p_date IS NULL OR p_date NOT BETWEEN DATE '2020-01-01' AND DATE '2099-12-31'
 OR p_starts IS NULL OR p_ends IS NULL OR p_ends<=now() OR p_ends<=p_starts OR p_ends>p_starts+interval '31 days'
 OR p_template IS NULL OR p_template NOT IN ('avaliacoes','evento_escolar','reuniao') OR NOT business.master_display_screen_allowed(p_inst,p_channel,p_screen)
 OR (p_class IS NOT NULL AND NOT EXISTS(SELECT 1 FROM anna_classroom.classes c WHERE c.id=p_class AND c.institution_id=p_inst)) THEN RETURN NULL; END IF;
 SELECT * INTO policy FROM anna_classroom.display_policies WHERE institution_id=p_inst AND enabled FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF p_assignment IS NOT NULL THEN
  IF p_class IS NULL OR p_template='reuniao' THEN RETURN NULL; END IF;
  SELECT a.published_at INTO pub FROM anna_classroom.assignments a JOIN anna_classroom.lessons l ON l.id=a.lesson_id AND l.institution_id=a.institution_id
  WHERE a.id=p_assignment AND a.institution_id=p_inst AND l.class_id=p_class AND a.student_visible FOR SHARE OF a;
  IF NOT FOUND OR pub IS NULL THEN RETURN NULL; END IF;
 ELSIF p_template='avaliacoes' THEN RETURN NULL; END IF;
 INSERT INTO anna_classroom.display_notices(id,institution_id,generation,class_id,assignment_id,assignment_publication,channel_id,screen_id,template,event_date,event_time,starts_at,ends_at,created_by)
 VALUES(p_id,p_inst,policy.generation,p_class,p_assignment,pub,p_channel,p_screen,p_template,p_date,p_time,p_starts,p_ends,p_actor)
 ON CONFLICT(id) DO NOTHING RETURNING id INTO result;
 IF result IS NOT NULL THEN INSERT INTO anna_classroom.display_notice_history(institution_id,notice_id,actor_id,action) VALUES(p_inst,result,p_actor,'published'); END IF;
 RETURN result;
END $$;
CREATE OR REPLACE FUNCTION anna_classroom.revoke_display_notice(p_actor uuid,p_inst uuid,p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
 IF NOT anna_classroom.can_manage_institution(p_actor,p_inst) THEN RETURN false; END IF;
 UPDATE anna_classroom.display_notices SET revoked_at=clock_timestamp(),revoked_by=p_actor WHERE id=p_id AND institution_id=p_inst AND revoked_at IS NULL;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO anna_classroom.display_notice_history(institution_id,notice_id,actor_id,action) VALUES(p_inst,p_id,p_actor,'revoked');
 RETURN true;
END $$;
CREATE OR REPLACE FUNCTION anna_classroom.display_management(p_actor uuid,p_inst uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
BEGIN
 IF NOT anna_classroom.can_manage_institution(p_actor,p_inst) THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('master',anna_classroom.central_module_role(p_actor,p_inst,'turmas-e-alunos')='master',
 'module_enabled',anna_classroom.display_module_enabled(p_inst),
 'enabled',COALESCE((SELECT enabled FROM anna_classroom.display_policies WHERE institution_id=p_inst),false),
 'classes',COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM (SELECT id,name,school_year FROM anna_classroom.classes WHERE institution_id=p_inst ORDER BY school_year DESC,name LIMIT 200) x),'[]'::jsonb),
 'activities',COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM (SELECT a.id,a.title,l.class_id,c.name AS class_name FROM anna_classroom.assignments a JOIN anna_classroom.lessons l ON l.id=a.lesson_id AND l.institution_id=a.institution_id JOIN anna_classroom.classes c ON c.id=l.class_id AND c.institution_id=l.institution_id WHERE a.institution_id=p_inst AND a.student_visible ORDER BY a.published_at DESC LIMIT 200) x),'[]'::jsonb),
 'notices',COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM (SELECT n.id,n.template,n.class_id,c.name AS class_name,n.assignment_id,n.channel_id,n.screen_id,n.event_date,n.event_time,n.starts_at,n.ends_at,n.revoked_at,
 CASE WHEN n.revoked_at IS NOT NULL THEN 'revoked' WHEN n.ends_at<=now() THEN 'expired'
 WHEN NOT COALESCE(p.enabled,false) OR p.generation IS DISTINCT FROM n.generation OR NOT anna_classroom.display_module_enabled(p_inst)
 OR NOT anna_classroom.display_notice_valid(p_inst,n.class_id,n.assignment_id,n.assignment_publication)
 OR NOT business.master_display_screen_allowed(p_inst,n.channel_id,n.screen_id) THEN 'disabled'
 WHEN n.starts_at>now() THEN 'scheduled' ELSE 'active' END AS status
 FROM anna_classroom.display_notices n LEFT JOIN anna_classroom.display_policies p ON p.institution_id=n.institution_id
 LEFT JOIN anna_classroom.classes c ON c.id=n.class_id AND c.institution_id=n.institution_id WHERE n.institution_id=p_inst ORDER BY n.created_at DESC LIMIT 100) x),'[]'::jsonb));
END $$;
-- Existing private RPC: only fixed template, calendar date, time and short lease are exported.
CREATE OR REPLACE FUNCTION agenda_display.classroom_screen_feed(p_id uuid,p_channel uuid,p_screen uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.event_date,x.template),'[]'::jsonb)
 FROM (SELECT n.template,n.event_date,to_char(n.event_time,'HH24:MI') AS event_time,
 greatest(0,least(20,floor(extract(epoch FROM (n.ends_at-now())))::int)) AS ttl_seconds
 FROM anna_classroom.display_notices n JOIN anna_classroom.display_policies p ON p.institution_id=n.institution_id AND p.enabled AND p.generation=n.generation
 WHERE n.institution_id=p_id AND n.channel_id=p_channel AND n.screen_id=p_screen AND n.revoked_at IS NULL
 AND n.starts_at<=now() AND n.ends_at>now()+interval '1 second' AND anna_classroom.display_module_enabled(p_id)
 AND anna_classroom.display_notice_valid(p_id,n.class_id,n.assignment_id,n.assignment_publication)
 AND business.master_display_screen_allowed(p_id,p_channel,p_screen) ORDER BY n.event_date,n.template,n.id LIMIT 12) x
$$;
-- Preserve the exact Agenda query; isolate Classroom failures and append only remaining capacity.
CREATE OR REPLACE FUNCTION agenda_display.screen_feed(p_id uuid,p_channel uuid,p_screen uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,business
AS $$
DECLARE agenda_items jsonb; classroom_items jsonb;
BEGIN
 SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.event_date,x.template),'[]'::jsonb) INTO agenda_items
 FROM (
 SELECT a.template,a.event_date,to_char(a.event_time,'HH24:MI') AS event_time,
 greatest(0,least(20,floor(extract(epoch FROM (a.ends_at-now())))::int)) AS ttl_seconds
 FROM agenda_display.publications a JOIN agenda_display.policies p ON p.institution_id=a.institution_id AND p.enabled AND p.generation=a.generation
 WHERE a.institution_id=p_id AND a.channel_id=p_channel AND a.screen_id=p_screen
 AND a.revoked_at IS NULL AND a.starts_at<=now() AND a.ends_at>now()+interval '1 second'
 AND agenda_display.agenda_enabled(p_id)
 AND agenda_display.calendar_matches(p_id,a.template,a.event_date)
 AND business.master_display_screen_allowed(p_id,p_channel,p_screen)
 ORDER BY a.event_date,a.template,a.id LIMIT 12
 ) x;
 IF jsonb_array_length(agenda_items)>=12 THEN RETURN agenda_items; END IF;
 BEGIN
  classroom_items=agenda_display.classroom_screen_feed(p_id,p_channel,p_screen);
  RETURN (SELECT COALESCE(jsonb_agg(item ORDER BY ord),'[]'::jsonb) FROM (SELECT item,ord FROM jsonb_array_elements(agenda_items||classroom_items) WITH ORDINALITY AS x(item,ord) ORDER BY ord LIMIT 12) y);
 EXCEPTION WHEN OTHERS THEN RETURN agenda_items;
 END;
END $$;
REVOKE ALL ON TABLE anna_classroom.display_policies,anna_classroom.display_notices,anna_classroom.display_notice_history FROM PUBLIC,classroom_api_service;
REVOKE ALL ON FUNCTION anna_classroom.display_module_enabled(uuid),anna_classroom.display_notice_valid(uuid,uuid,uuid,timestamptz),anna_classroom.set_display_policy(uuid,uuid,boolean),anna_classroom.publish_display_notice(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,date,time,timestamptz,timestamptz),anna_classroom.revoke_display_notice(uuid,uuid,uuid),anna_classroom.display_management(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION anna_classroom.set_display_policy(uuid,uuid,boolean),anna_classroom.publish_display_notice(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,date,time,timestamptz,timestamptz),anna_classroom.revoke_display_notice(uuid,uuid,uuid),anna_classroom.display_management(uuid,uuid) TO classroom_api_service;
REVOKE ALL ON FUNCTION agenda_display.classroom_screen_feed(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION agenda_display.classroom_screen_feed(uuid,uuid,uuid) TO anna_master_worker;
