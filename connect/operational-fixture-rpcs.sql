-- Snapshot of the three existing production RPC definitions, schema only, for offline homologation.
CREATE OR REPLACE FUNCTION public.connect_change_occurrence_v2(p_id bigint, p_status text, p_expected text, p_note text, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
END $function$
;
CREATE OR REPLACE FUNCTION public.connect_governance_change_v1(p_institution uuid, p_contract text, p_action text, p_expected integer, p_actor uuid, p_role text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v public.connect_governance_policies%ROWTYPE; v_exists boolean; v_allowed boolean:=false; v_request text:='none'; old_allowed boolean; old_request text; v_revision integer:=0;
BEGIN
 IF p_institution IS NULL OR p_actor IS NULL OR p_contract IS NULL OR p_contract NOT IN ('agenda-correspondence','agenda-display','classroom-display','reception-flow','reception-display','inventory-service-desk') OR p_expected IS NULL OR p_expected<0 OR p_role IS NULL OR p_role NOT IN ('master','institution_admin') OR p_action IS NULL THEN RAISE EXCEPTION 'invalid_governance' USING ERRCODE='P0001'; END IF;
 IF (p_role='master' AND p_action NOT IN ('grant','revoke','review')) OR (p_role='institution_admin' AND p_action NOT IN ('request_activation','request_pause','withdraw')) THEN RAISE EXCEPTION 'forbidden_action' USING ERRCODE='P0001'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_institution::text||':'||p_contract,0));
 SELECT * INTO v FROM public.connect_governance_policies WHERE institution_id=p_institution AND contract_code=p_contract FOR UPDATE;
 v_exists:=FOUND;
 IF v_exists THEN v_revision:=v.revision;v_allowed:=v.allowed;v_request:=v.request_state; END IF;
 IF p_role='institution_admin' AND NOT v_allowed THEN RAISE EXCEPTION 'grant_required' USING ERRCODE='P0001'; END IF;
 IF v_revision<>p_expected THEN RAISE EXCEPTION 'revision_conflict' USING ERRCODE='P0001'; END IF;
 old_allowed:=v_allowed;old_request:=v_request;
 CASE p_action
  WHEN 'grant' THEN v_allowed:=true;
  WHEN 'revoke' THEN v_allowed:=false;v_request:='none';
  WHEN 'review' THEN v_request:='none';
  WHEN 'request_activation' THEN v_request:='activation';
  WHEN 'request_pause' THEN v_request:='pause';
  WHEN 'withdraw' THEN v_request:='none';
 END CASE;
 IF old_allowed=v_allowed AND old_request=v_request THEN RETURN jsonb_build_object('revision',v_revision,'allowed',v_allowed,'request_state',v_request,'changed',false); END IF;
 v_revision:=v_revision+1;
 INSERT INTO public.connect_governance_policies(institution_id,contract_code,allowed,request_state,revision,changed_by)
 VALUES(p_institution,p_contract,v_allowed,v_request,v_revision,p_actor)
 ON CONFLICT(institution_id,contract_code) DO UPDATE SET allowed=EXCLUDED.allowed,request_state=EXCLUDED.request_state,revision=EXCLUDED.revision,changed_by=EXCLUDED.changed_by,changed_at=now();
 INSERT INTO public.connect_governance_history(institution_id,contract_code,revision,action,actor_role,actor_id,previous_allowed,allowed,previous_request,request_state)
 VALUES(p_institution,p_contract,v_revision,p_action,p_role,p_actor,old_allowed,v_allowed,old_request,v_request);
 RETURN jsonb_build_object('revision',v_revision,'allowed',v_allowed,'request_state',v_request,'changed',true);
END $function$
;
CREATE OR REPLACE FUNCTION public.connect_start_occurrence_v2(p_event_id bigint, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
END $function$
;
