BEGIN;
-- Policies affect the internal Master panel only. No collector, email or existing outbox changes.
CREATE TABLE public.health_monitor_alert_policy (
 service_code text PRIMARY KEY,
 enabled boolean NOT NULL DEFAULT true,
 consecutive_required integer NOT NULL DEFAULT 2 CHECK(consecutive_required BETWEEN 2 AND 5),
 stale_minutes integer NOT NULL DEFAULT 180 CHECK(stale_minutes BETWEEN 60 AND 720),
 latency_limit_ms integer NOT NULL DEFAULT 5000 CHECK(latency_limit_ms BETWEEN 500 AND 60000),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 changed_at timestamptz NOT NULL DEFAULT now(),
 changed_by uuid
);
INSERT INTO public.health_monitor_alert_policy(service_code) VALUES
('anna_one'),
('projetos_escolares'),
('agenda_educacional'),
('neon_agenda'),
('central_labpc'),
('supabase_auth_labpc'),
('anna_one_master_page'),
('anna_virtual_widget'),
('labpc_portal'),
('anna_flow_public'),
('health_monitor_page'),
('service_desk_portal'),
('agenda_portal'),
('eduplay_portal'),
('eduplay_quiz_arena'),
('eduplay_gamelab'),
('anna_home_page'),
('anna_login_page'),
('anna_health_widget'),
('nexus_portal'),
('classroom_portal'),
('reception_portal'),
('inventory_portal'),
('connect_portal'),
('display_portal'),
('flow_api_health'),
('classroom_api_health'),
('reception_api_health');
CREATE TABLE public.health_monitor_alert_policy_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 service_code text NOT NULL REFERENCES public.health_monitor_alert_policy(service_code),
 revision integer NOT NULL,
 actor_id uuid NOT NULL,
 changed_at timestamptz NOT NULL DEFAULT now(),
 prior jsonb NOT NULL,
 current jsonb NOT NULL,
 UNIQUE(service_code,revision)
);
ALTER TABLE public.health_monitor_alert_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.health_monitor_alert_policy_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.health_monitor_alert_policy, public.health_monitor_alert_policy_audit FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,UPDATE ON public.health_monitor_alert_policy TO service_role;
GRANT SELECT,INSERT ON public.health_monitor_alert_policy_audit TO service_role;
GRANT USAGE ON SEQUENCE public.health_monitor_alert_policy_audit_id_seq TO service_role;

CREATE FUNCTION public.health_monitor_alert_state_v1()
RETURNS TABLE(service_code text,enabled boolean,consecutive_required integer,stale_minutes integer,latency_limit_ms integer,revision integer,changed_at timestamptz,checked_at timestamptz,healthy boolean,latency_ms integer,consecutive integer,state text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public AS $$
 SELECT p.service_code,p.enabled,p.consecutive_required,p.stale_minutes,p.latency_limit_ms,p.revision,p.changed_at,
 s.checked_at,s.healthy,s.latency_ms,coalesce(s.run,0)::integer,
 CASE WHEN NOT p.enabled THEN 'disabled'
 WHEN s.checked_at IS NULL THEN 'no_sample'
 WHEN s.checked_at<now()-make_interval(mins=>p.stale_minutes) THEN 'stale'
 WHEN s.healthy=false AND s.run>=p.consecutive_required THEN 'confirmed_failure'
 WHEN s.healthy=false THEN 'single_failure'
 WHEN s.latency_ms>=p.latency_limit_ms AND s.run>=p.consecutive_required THEN 'latency_warning'
 WHEN s.latency_ms>=p.latency_limit_ms THEN 'single_latency'
 ELSE 'healthy' END
 FROM public.health_monitor_alert_policy p
 LEFT JOIN LATERAL (
 WITH latest AS (
  SELECT h.checked_at,h.healthy,h.latency_ms,
   CASE WHEN NOT h.healthy THEN 1 WHEN h.latency_ms>=p.latency_limit_ms THEN 2 ELSE 0 END kind
  FROM public.health_monitor_checks h WHERE h.service_code=p.service_code AND h.checked_at<=now()
  ORDER BY h.checked_at DESC,h.id DESC LIMIT 5
 ), steps AS (
  SELECT *,lag(checked_at) OVER w newer,lag(kind) OVER w newer_kind
  FROM latest WINDOW w AS (ORDER BY checked_at DESC)
 ), runs AS (
  SELECT *,sum(CASE WHEN newer IS NOT NULL AND (newer-checked_at>make_interval(mins=>p.stale_minutes) OR kind<>newer_kind) THEN 1 ELSE 0 END)
   OVER(ORDER BY checked_at DESC) AS boundary
  FROM steps
 )
 SELECT r.checked_at,r.healthy,r.latency_ms,(SELECT count(*) FROM runs WHERE boundary=0) AS run FROM runs r ORDER BY r.checked_at DESC LIMIT 1
 ) s ON true
 ORDER BY p.service_code;
$$;
CREATE FUNCTION public.health_monitor_alert_policy_update_v1(p_code text,p_revision integer,p_enabled boolean,p_required integer,p_stale integer,p_latency integer,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE oldrow public.health_monitor_alert_policy%ROWTYPE; newrow public.health_monitor_alert_policy%ROWTYPE;
BEGIN
 IF p_actor IS NULL OR p_revision IS NULL OR p_enabled IS NULL OR p_required IS NULL OR p_stale IS NULL OR p_latency IS NULL
  OR p_required NOT BETWEEN 2 AND 5 OR p_stale NOT BETWEEN 60 AND 720 OR p_latency NOT BETWEEN 500 AND 60000
 THEN RETURN jsonb_build_object('status','invalid'); END IF;
 SELECT * INTO oldrow FROM public.health_monitor_alert_policy WHERE service_code=p_code FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_found'); END IF;
 IF oldrow.revision<>p_revision THEN RETURN jsonb_build_object('status','conflict'); END IF;
 IF (oldrow.enabled,oldrow.consecutive_required,oldrow.stale_minutes,oldrow.latency_limit_ms) IS NOT DISTINCT FROM (p_enabled,p_required,p_stale,p_latency)
 THEN RETURN jsonb_build_object('status','unchanged','revision',oldrow.revision); END IF;
 UPDATE public.health_monitor_alert_policy SET enabled=p_enabled,consecutive_required=p_required,stale_minutes=p_stale,latency_limit_ms=p_latency,
 revision=revision+1,changed_at=now(),changed_by=p_actor WHERE service_code=p_code RETURNING * INTO newrow;
 INSERT INTO public.health_monitor_alert_policy_audit(service_code,revision,actor_id,prior,current)
 VALUES(p_code,newrow.revision,p_actor,to_jsonb(oldrow),to_jsonb(newrow));
 RETURN jsonb_build_object('status','updated','revision',newrow.revision);
END $$;
REVOKE ALL ON FUNCTION public.health_monitor_alert_state_v1(),public.health_monitor_alert_policy_update_v1(text,integer,boolean,integer,integer,integer,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.health_monitor_alert_state_v1(),public.health_monitor_alert_policy_update_v1(text,integer,boolean,integer,integer,integer,uuid) TO service_role;
COMMIT;
