CREATE OR REPLACE FUNCTION public.connect_start_occurrence_v2(p_event_id bigint,p_actor uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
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
