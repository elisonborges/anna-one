BEGIN;
-- Read-only projections of fixed public probes. No additional outbound requests or arbitrary target URLs.
CREATE TABLE public.health_institution_watch_catalog (
 service_code text PRIMARY KEY,
 label text NOT NULL
);
INSERT INTO public.health_institution_watch_catalog VALUES
('anna_home_page','Portal AnnA One'),('anna_login_page','Login AnnA One'),
('labpc_portal','LabPC'),('anna_flow_public','AnnA Flow'),('service_desk_portal','AnnA Service Desk'),
('agenda_portal','AnnA Agenda'),('eduplay_portal','AnnA EduPlay'),('eduplay_quiz_arena','EduPlay Quiz Arena'),
('eduplay_gamelab','AnnA GameLab'),('nexus_portal','AnnA Nexus'),('classroom_portal','AnnA Classroom'),
('reception_portal','AnnA Recepção'),('inventory_portal','AnnA Inventory'),('connect_portal','AnnA Connect'),
('display_portal','AnnA Display');
CREATE TABLE public.health_institution_watch (
 institution_id uuid NOT NULL,
 service_code text NOT NULL REFERENCES public.health_institution_watch_catalog(service_code),
 released boolean NOT NULL DEFAULT false,
 enabled boolean NOT NULL DEFAULT false,
 revision integer NOT NULL CHECK(revision>0),
 changed_by uuid NOT NULL,
 changed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(institution_id,service_code),
 CHECK(released OR NOT enabled)
);
CREATE TABLE public.health_institution_watch_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 institution_id uuid NOT NULL,
 service_code text NOT NULL,
 revision integer NOT NULL CHECK(revision>0),
 action text NOT NULL CHECK(action IN ('release','revoke','pause','resume')),
 actor_id uuid NOT NULL,
 actor_role text NOT NULL CHECK(actor_role IN ('master','institution_admin','manager')),
 changed_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(institution_id,service_code,revision),
 FOREIGN KEY(institution_id,service_code) REFERENCES public.health_institution_watch(institution_id,service_code)
);
ALTER TABLE public.health_institution_watch_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.health_institution_watch ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.health_institution_watch_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.health_institution_watch_catalog,public.health_institution_watch,public.health_institution_watch_audit FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.health_institution_watch_catalog TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.health_institution_watch TO service_role;
GRANT SELECT,INSERT ON public.health_institution_watch_audit TO service_role;
GRANT USAGE ON SEQUENCE public.health_institution_watch_audit_id_seq TO service_role;
CREATE FUNCTION public.health_institution_watch_state_v1(p_org uuid,p_include_unreleased boolean)
RETURNS TABLE(service_code text,label text,released boolean,enabled boolean,revision integer,changed_at timestamptz,last_checked timestamptz,state text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public AS $$
 SELECT c.service_code,c.label,coalesce(w.released,false),coalesce(w.enabled,false),coalesce(w.revision,0),w.changed_at,
 CASE WHEN w.released AND w.enabled THEN s.checked_at ELSE NULL END,
 CASE WHEN NOT coalesce(w.released,false) THEN 'not_released'
 WHEN NOT w.enabled THEN 'paused'
 WHEN s.checked_at IS NULL THEN 'no_sample'
 WHEN s.checked_at<now()-interval '180 minutes' THEN 'stale'
 WHEN s.healthy THEN 'accessible'
 WHEN s.previous_healthy=false AND s.checked_at-s.previous_at<=interval '180 minutes' THEN 'recurring_failure'
 ELSE 'unconfirmed_failure' END
 FROM public.health_institution_watch_catalog c
 LEFT JOIN public.health_institution_watch w ON w.service_code=c.service_code AND w.institution_id=p_org
 LEFT JOIN LATERAL (
  SELECT h.checked_at,h.healthy,lead(h.checked_at) OVER z previous_at,lead(h.healthy) OVER z previous_healthy
  FROM (SELECT checked_at,healthy,id FROM public.health_monitor_checks h
  WHERE w.released AND w.enabled AND h.service_code=c.service_code AND h.checked_at<=now() ORDER BY h.checked_at DESC,h.id DESC LIMIT 2) h
  WINDOW z AS (ORDER BY h.checked_at DESC,h.id DESC)
  ORDER BY h.checked_at DESC,h.id DESC LIMIT 1
 ) s ON true
 WHERE p_org IS NOT NULL AND (p_include_unreleased IS TRUE OR w.released IS TRUE)
 ORDER BY c.label;
$$;
CREATE FUNCTION public.health_institution_watch_update_v1(p_org uuid,p_code text,p_revision integer,p_action text,p_actor uuid,p_role text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE oldrow public.health_institution_watch%ROWTYPE; newrow public.health_institution_watch%ROWTYPE;
 next_released boolean; next_enabled boolean;
BEGIN
 IF p_org IS NULL OR p_actor IS NULL OR p_revision IS NULL OR p_revision<0 OR p_action IS NULL OR p_role IS NULL
 OR p_action NOT IN ('release','revoke','pause','resume') OR p_role NOT IN ('master','institution_admin','manager')
 THEN RETURN jsonb_build_object('status','invalid'); END IF;
 IF p_action IN ('release','revoke') AND p_role<>'master' THEN RETURN jsonb_build_object('status','denied'); END IF;
 IF NOT EXISTS (SELECT 1 FROM public.health_institution_watch_catalog WHERE service_code=p_code) THEN RETURN jsonb_build_object('status','not_found'); END IF;
 SELECT * INTO oldrow FROM public.health_institution_watch WHERE institution_id=p_org AND service_code=p_code FOR UPDATE;
 IF NOT FOUND THEN
  IF p_action<>'release' THEN RETURN jsonb_build_object('status','denied'); END IF;
  IF p_revision<>0 THEN RETURN jsonb_build_object('status','conflict'); END IF;
  INSERT INTO public.health_institution_watch(institution_id,service_code,released,enabled,revision,changed_by)
  VALUES(p_org,p_code,true,false,1,p_actor) ON CONFLICT DO NOTHING RETURNING * INTO newrow;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','conflict'); END IF;
 ELSE
  IF oldrow.revision<>p_revision THEN RETURN jsonb_build_object('status','conflict'); END IF;
  IF p_action IN ('pause','resume') AND NOT oldrow.released THEN RETURN jsonb_build_object('status','denied'); END IF;
  next_released:=CASE p_action WHEN 'release' THEN true WHEN 'revoke' THEN false ELSE oldrow.released END;
  next_enabled:=CASE p_action WHEN 'resume' THEN true WHEN 'pause' THEN false WHEN 'revoke' THEN false ELSE oldrow.enabled END;
  IF (next_released,next_enabled) IS NOT DISTINCT FROM (oldrow.released,oldrow.enabled) THEN RETURN jsonb_build_object('status','unchanged','revision',oldrow.revision); END IF;
  UPDATE public.health_institution_watch SET released=next_released,enabled=next_enabled,revision=revision+1,changed_at=now(),changed_by=p_actor
  WHERE institution_id=p_org AND service_code=p_code RETURNING * INTO newrow;
 END IF;
 INSERT INTO public.health_institution_watch_audit(institution_id,service_code,revision,action,actor_id,actor_role)
 VALUES(p_org,p_code,newrow.revision,p_action,p_actor,p_role);
 RETURN jsonb_build_object('status','updated','revision',newrow.revision);
END $$;
REVOKE ALL ON FUNCTION public.health_institution_watch_state_v1(uuid,boolean),public.health_institution_watch_update_v1(uuid,text,integer,text,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.health_institution_watch_state_v1(uuid,boolean),public.health_institution_watch_update_v1(uuid,text,integer,text,uuid,text) TO service_role;
COMMIT;
