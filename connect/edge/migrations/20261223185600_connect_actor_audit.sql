BEGIN;
-- Aditivo: histórico anterior permanece íntegro e sem autoria fabricada.
ALTER TABLE public.connect_events ADD COLUMN IF NOT EXISTS actor_id uuid;
ALTER TABLE public.connect_institution_links ADD COLUMN IF NOT EXISTS created_by uuid;
ALTER TABLE public.connect_integration_runs ADD COLUMN IF NOT EXISTS checked_by uuid;
ALTER TABLE public.connect_occurrence_actions ADD COLUMN IF NOT EXISTS actor_id uuid;

CREATE OR REPLACE FUNCTION public.connect_link_institution_v2(p_core uuid,p_agenda uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO pg_catalog, public AS $$
DECLARE v_id uuid;
BEGIN
 IF p_actor IS NULL OR p_core IS NULL OR p_agenda IS NULL THEN RAISE EXCEPTION 'invalid_mapping' USING ERRCODE='P0001'; END IF;
 INSERT INTO public.connect_institution_links(core_institution_id,agenda_institution_id,created_by)
 VALUES(p_core,p_agenda,p_actor) RETURNING id INTO v_id;
 INSERT INTO public.connect_events(source,event_type,severity,summary,context,actor_id)
 VALUES('connect','mapping_created','info','Correspondência institucional registrada pelo Master',jsonb_build_object('mapping_type','core_agenda'),p_actor);
 RETURN jsonb_build_object('id',v_id,'event_recorded',true);
END $$;
CREATE OR REPLACE FUNCTION public.connect_start_occurrence_v2(p_event_id bigint,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO pg_catalog, public AS $$
DECLARE v_event record; v_id bigint; v_created boolean:=false;
BEGIN
 IF p_actor IS NULL THEN RAISE EXCEPTION 'actor_required' USING ERRCODE='P0001'; END IF;
 SELECT id,severity,source INTO v_event FROM public.connect_events WHERE id=p_event_id;
 IF NOT FOUND OR v_event.source<>'connect' OR v_event.severity NOT IN ('warning','error') THEN RAISE EXCEPTION 'event_not_eligible' USING ERRCODE='P0001'; END IF;
 INSERT INTO public.connect_occurrences(event_id,status) VALUES(p_event_id,'open') ON CONFLICT(event_id) DO NOTHING RETURNING id INTO v_id;
 IF v_id IS NOT NULL THEN
   v_created:=true;
   INSERT INTO public.connect_occurrence_actions(occurrence_id,old_status,new_status,note,actor_id) VALUES(v_id,NULL,'open','Ocorrência aberta a partir de evento do Connect',p_actor);
 ELSE SELECT id INTO v_id FROM public.connect_occurrences WHERE event_id=p_event_id; END IF;
 RETURN jsonb_build_object('id',v_id,'created',v_created);
END $$;
CREATE OR REPLACE FUNCTION public.connect_change_occurrence_v2(p_id bigint,p_status text,p_expected text,p_note text,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO pg_catalog, public AS $$
DECLARE v_old text;
BEGIN
 IF p_actor IS NULL THEN RAISE EXCEPTION 'actor_required' USING ERRCODE='P0001'; END IF;
 IF p_status IS NULL OR p_status NOT IN ('in_progress','resolved','reopened') OR p_expected IS NULL OR p_note IS NULL OR char_length(p_note)>240 THEN RAISE EXCEPTION 'invalid_transition' USING ERRCODE='P0001'; END IF;
 SELECT status INTO v_old FROM public.connect_occurrences WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'occurrence_not_found' USING ERRCODE='P0001'; END IF;
 IF v_old IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'status_conflict' USING ERRCODE='P0001'; END IF;
 IF NOT ((v_old='open' AND p_status IN ('in_progress','resolved')) OR (v_old='in_progress' AND p_status='resolved') OR (v_old='resolved' AND p_status='reopened') OR (v_old='reopened' AND p_status IN ('in_progress','resolved'))) THEN RAISE EXCEPTION 'invalid_transition' USING ERRCODE='P0001'; END IF;
 UPDATE public.connect_occurrences SET status=p_status,updated_at=now() WHERE id=p_id;
 INSERT INTO public.connect_occurrence_actions(occurrence_id,old_status,new_status,note,actor_id) VALUES(p_id,v_old,p_status,p_note,p_actor);
 RETURN jsonb_build_object('id',p_id,'old_status',v_old,'new_status',p_status);
END $$;
REVOKE ALL ON FUNCTION public.connect_link_institution_v2(uuid,uuid,uuid),public.connect_start_occurrence_v2(bigint,uuid),public.connect_change_occurrence_v2(bigint,text,text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.connect_link_institution_v2(uuid,uuid,uuid),public.connect_start_occurrence_v2(bigint,uuid),public.connect_change_occurrence_v2(bigint,text,text,text,uuid) TO service_role;
COMMIT;
