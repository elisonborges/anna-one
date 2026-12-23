BEGIN;
CREATE TABLE public.health_incident_institution_policy(
 institution_id uuid PRIMARY KEY,enabled boolean NOT NULL,revision integer NOT NULL CHECK(revision>0),changed_by uuid NOT NULL,changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.health_incident_policy_audit(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,institution_id uuid NOT NULL REFERENCES public.health_incident_institution_policy(institution_id),revision integer NOT NULL,enabled boolean NOT NULL,actor_id uuid NOT NULL,changed_at timestamptz NOT NULL DEFAULT now(),UNIQUE(institution_id,revision)
);
CREATE TABLE public.health_incident_bridge(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,institution_id uuid NOT NULL,service_code text NOT NULL REFERENCES public.health_institution_watch_catalog(service_code),
 observed_at timestamptz NOT NULL,connect_event_id bigint NOT NULL UNIQUE REFERENCES public.connect_events(id),connect_occurrence_id bigint NOT NULL UNIQUE REFERENCES public.connect_occurrences(id),
 opened_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),ticket_id uuid, ticket_number text,linked_by uuid,linked_at timestamptz,
 UNIQUE(institution_id,service_code,observed_at),UNIQUE(institution_id,ticket_id),
 CHECK((ticket_id IS NULL AND ticket_number IS NULL AND linked_by IS NULL AND linked_at IS NULL) OR (ticket_id IS NOT NULL AND ticket_number IS NOT NULL AND char_length(ticket_number) BETWEEN 1 AND 100 AND linked_by IS NOT NULL AND linked_at IS NOT NULL))
);
ALTER TABLE public.health_incident_institution_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.health_incident_policy_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.health_incident_bridge ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.health_incident_institution_policy,public.health_incident_policy_audit,public.health_incident_bridge FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON public.health_incident_institution_policy,public.health_incident_bridge TO service_role;
GRANT SELECT,INSERT ON public.health_incident_policy_audit TO service_role;
GRANT USAGE ON SEQUENCE public.health_incident_bridge_id_seq,public.health_incident_policy_audit_id_seq TO service_role;
CREATE FUNCTION public.health_incident_policy_v1(p_org uuid,p_revision integer,p_enabled boolean,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE oldrow public.health_incident_institution_policy%ROWTYPE; newrow public.health_incident_institution_policy%ROWTYPE;
BEGIN
 IF p_org IS NULL OR p_actor IS NULL OR p_revision IS NULL OR p_revision<0 OR p_enabled IS NULL THEN RETURN jsonb_build_object('status','invalid'); END IF;
 SELECT * INTO oldrow FROM public.health_incident_institution_policy WHERE institution_id=p_org FOR UPDATE;
 IF NOT FOUND THEN
  IF p_revision<>0 THEN RETURN jsonb_build_object('status','conflict');END IF;
  IF NOT p_enabled THEN RETURN jsonb_build_object('status','unchanged','revision',0);END IF;
  INSERT INTO public.health_incident_institution_policy(institution_id,enabled,revision,changed_by) VALUES(p_org,true,1,p_actor) ON CONFLICT DO NOTHING RETURNING * INTO newrow;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','conflict'); END IF;
 ELSE
  IF oldrow.revision<>p_revision THEN RETURN jsonb_build_object('status','conflict'); END IF;
  IF oldrow.enabled=p_enabled THEN RETURN jsonb_build_object('status','unchanged','revision',oldrow.revision); END IF;
  UPDATE public.health_incident_institution_policy SET enabled=p_enabled,revision=revision+1,changed_by=p_actor,changed_at=now() WHERE institution_id=p_org RETURNING * INTO newrow;
 END IF;
 INSERT INTO public.health_incident_policy_audit(institution_id,revision,enabled,actor_id) VALUES(p_org,newrow.revision,p_enabled,p_actor);
 RETURN jsonb_build_object('status','updated','revision',newrow.revision);
END $$;
CREATE FUNCTION public.health_incident_open_v1(p_org uuid,p_code text,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE allowed boolean; latest record; prior record; event_id bigint; occ jsonb; new_id bigint;
BEGIN
 IF p_org IS NULL OR p_actor IS NULL THEN RETURN jsonb_build_object('status','invalid'); END IF;
 SELECT enabled INTO allowed FROM public.health_incident_institution_policy WHERE institution_id=p_org FOR UPDATE;
 IF allowed IS DISTINCT FROM true THEN RETURN jsonb_build_object('status','denied'); END IF;
 -- No caller-provided URL, log, timestamp, organization or failure content can become an incident.
 PERFORM 1 FROM public.health_institution_watch WHERE institution_id=p_org AND service_code=p_code AND released AND enabled FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','denied'); END IF;
 SELECT * INTO latest FROM public.health_institution_watch_state_v1(p_org,false) WHERE service_code=p_code AND state='recurring_failure';
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_confirmed'); END IF;
 SELECT b.id,b.observed_at,b.connect_occurrence_id,o.status INTO prior FROM public.health_incident_bridge b JOIN public.connect_occurrences o ON o.id=b.connect_occurrence_id
 WHERE b.institution_id=p_org AND b.service_code=p_code ORDER BY b.id DESC LIMIT 1;
 IF FOUND AND (prior.status<>'resolved' OR NOT EXISTS(SELECT 1 FROM public.health_monitor_checks h WHERE h.service_code=p_code AND h.healthy AND h.checked_at>prior.observed_at AND h.checked_at<latest.last_checked)) THEN
  RETURN jsonb_build_object('status','existing','id',prior.id,'occurrence_id',prior.connect_occurrence_id);
 END IF;
 INSERT INTO public.connect_events(source,event_type,severity,summary,context,actor_id)
 VALUES('connect','integration_error','error','Health Monitor: falha recorrente de acesso público — '||latest.label,
 jsonb_build_object('origin','health-monitor','institution_id',p_org,'service_code',p_code,'observed_at',latest.last_checked),p_actor) RETURNING id INTO event_id;
 occ:=public.connect_start_occurrence_v2(event_id,p_actor);
 INSERT INTO public.health_incident_bridge(institution_id,service_code,observed_at,connect_event_id,connect_occurrence_id,opened_by) VALUES(p_org,p_code,latest.last_checked,event_id,(occ->>'id')::bigint,p_actor) RETURNING id INTO new_id;
 RETURN jsonb_build_object('status','created','id',new_id,'occurrence_id',(occ->>'id')::bigint);
END $$;
CREATE FUNCTION public.health_incident_link_v1(p_org uuid,p_id bigint,p_ticket uuid,p_number text,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE allowed boolean; rowdata public.health_incident_bridge%ROWTYPE;
BEGIN
 IF p_org IS NULL OR p_ticket IS NULL OR p_actor IS NULL OR p_id IS NULL OR p_id<1 OR p_number IS NULL OR char_length(p_number) NOT BETWEEN 1 AND 100 THEN RETURN jsonb_build_object('status','invalid'); END IF;
 SELECT enabled INTO allowed FROM public.health_incident_institution_policy WHERE institution_id=p_org FOR UPDATE;
 IF allowed IS DISTINCT FROM true THEN RETURN jsonb_build_object('status','denied'); END IF;
 SELECT * INTO rowdata FROM public.health_incident_bridge WHERE institution_id=p_org AND id=p_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_found'); END IF;
 IF rowdata.ticket_id=p_ticket THEN RETURN jsonb_build_object('status','existing'); END IF;
 IF rowdata.ticket_id IS NOT NULL OR EXISTS(SELECT 1 FROM public.health_incident_bridge WHERE institution_id=p_org AND ticket_id=p_ticket) THEN RETURN jsonb_build_object('status','conflict'); END IF;
 UPDATE public.health_incident_bridge SET ticket_id=p_ticket,ticket_number=p_number,linked_by=p_actor,linked_at=now() WHERE id=p_id;
 RETURN jsonb_build_object('status','linked');
END $$;
CREATE FUNCTION public.health_incident_list_v1(p_org uuid)
RETURNS TABLE(id bigint,service_code text,observed_at timestamptz,occurrence_id bigint,occurrence_status text,ticket_id uuid,ticket_number text,created_at timestamptz,linked_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public AS $$
 SELECT b.id,b.service_code,b.observed_at,b.connect_occurrence_id,o.status,b.ticket_id,b.ticket_number,b.created_at,b.linked_at FROM public.health_incident_bridge b JOIN public.connect_occurrences o ON o.id=b.connect_occurrence_id WHERE b.institution_id=p_org ORDER BY b.id DESC LIMIT 100;
$$;
REVOKE ALL ON FUNCTION public.health_incident_policy_v1(uuid,integer,boolean,uuid),public.health_incident_open_v1(uuid,text,uuid),public.health_incident_link_v1(uuid,bigint,uuid,text,uuid),public.health_incident_list_v1(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.health_incident_policy_v1(uuid,integer,boolean,uuid),public.health_incident_open_v1(uuid,text,uuid),public.health_incident_link_v1(uuid,bigint,uuid,text,uuid),public.health_incident_list_v1(uuid) TO service_role;
COMMIT;
