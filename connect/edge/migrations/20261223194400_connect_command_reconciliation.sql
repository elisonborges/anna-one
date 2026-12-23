BEGIN;
CREATE UNIQUE INDEX IF NOT EXISTS connect_native_commands_op_institution ON public.connect_native_commands(operation_id,institution_id);
CREATE TABLE IF NOT EXISTS public.connect_native_command_reviews(
 review_id uuid PRIMARY KEY,
 operation_id uuid NOT NULL,
 institution_id uuid NOT NULL,
 FOREIGN KEY(operation_id,institution_id) REFERENCES public.connect_native_commands(operation_id,institution_id) ON DELETE RESTRICT,
 actor_id uuid NOT NULL,
 observed_enabled boolean,
 outcome text NOT NULL CHECK(outcome IN ('matches_requested','differs_from_requested','source_unavailable')),
 event_id bigint REFERENCES public.connect_events(id) ON DELETE RESTRICT,
 reviewed_at timestamptz NOT NULL DEFAULT now(),
 CHECK((outcome='source_unavailable' AND observed_enabled IS NULL) OR (outcome<>'source_unavailable' AND observed_enabled IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS connect_native_review_operation_time ON public.connect_native_command_reviews(operation_id,reviewed_at DESC,review_id);
CREATE INDEX IF NOT EXISTS connect_native_review_org_time ON public.connect_native_command_reviews(institution_id,reviewed_at DESC);
ALTER TABLE public.connect_native_command_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.connect_native_command_reviews FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT ON public.connect_native_command_reviews TO service_role;

CREATE OR REPLACE FUNCTION public.connect_native_reconcile_v1(
 p_operation uuid,p_review uuid,p_institution uuid,p_actor uuid,p_observed boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO pg_catalog, public AS $$
DECLARE c public.connect_native_commands%ROWTYPE; prior public.connect_native_command_reviews%ROWTYPE; v_outcome text; v_event bigint; v_event_created boolean:=false;
BEGIN
 IF p_operation IS NULL OR p_review IS NULL OR p_institution IS NULL OR p_actor IS NULL THEN RAISE EXCEPTION 'invalid_review' USING ERRCODE='P0001'; END IF;
 SELECT * INTO c FROM public.connect_native_commands WHERE operation_id=p_operation AND institution_id=p_institution FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'command_not_found' USING ERRCODE='P0001'; END IF;
 SELECT * INTO prior FROM public.connect_native_command_reviews WHERE review_id=p_review;
 IF FOUND THEN
  IF prior.operation_id<>p_operation OR prior.institution_id<>p_institution OR prior.actor_id<>p_actor THEN RAISE EXCEPTION 'review_conflict' USING ERRCODE='P0001'; END IF;
  RETURN jsonb_build_object('review_id',prior.review_id,'outcome',prior.outcome,'observed_enabled',prior.observed_enabled,'event_id',prior.event_id,'replayed',true);
 END IF;
 IF c.status NOT IN ('uncertain','rejected','pending') OR (c.status='pending' AND c.created_at>clock_timestamp()-interval '3 minutes') THEN RAISE EXCEPTION 'command_not_reviewable' USING ERRCODE='P0001'; END IF;
 v_outcome:=CASE WHEN p_observed IS NULL THEN 'source_unavailable' WHEN p_observed=c.requested_enabled THEN 'matches_requested' ELSE 'differs_from_requested' END;
 -- An existing event remains related to the command even if a later reading matches.
 SELECT event_id INTO v_event FROM public.connect_native_command_reviews WHERE operation_id=p_operation AND event_id IS NOT NULL ORDER BY reviewed_at,review_id LIMIT 1;
 IF v_outcome<>'matches_requested' AND v_event IS NULL THEN
  INSERT INTO public.connect_events(source,event_type,severity,summary,context,actor_id)
  VALUES('connect','integration_error','warning','Comando de integração requer conferência',
   jsonb_build_object('native_operation_id',p_operation,'contract_code',c.contract_code,'review_outcome',v_outcome,'original_status',c.status),p_actor)
  RETURNING id INTO v_event;
  v_event_created:=true;
 END IF;
 INSERT INTO public.connect_native_command_reviews(review_id,operation_id,institution_id,actor_id,observed_enabled,outcome,event_id)
 VALUES(p_review,p_operation,p_institution,p_actor,p_observed,v_outcome,v_event);
 RETURN jsonb_build_object('review_id',p_review,'outcome',v_outcome,'observed_enabled',p_observed,'event_id',v_event,'event_created',v_event_created,'replayed',false);
END $$;
REVOKE ALL ON FUNCTION public.connect_native_reconcile_v1(uuid,uuid,uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.connect_native_reconcile_v1(uuid,uuid,uuid,uuid,boolean) TO service_role;
COMMIT;
