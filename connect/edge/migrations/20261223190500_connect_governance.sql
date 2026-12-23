BEGIN;
CREATE TABLE IF NOT EXISTS public.connect_governance_policies(
 institution_id uuid NOT NULL, contract_code text NOT NULL CHECK(contract_code IN ('agenda-correspondence','agenda-display','classroom-display','reception-flow','reception-display','inventory-service-desk')),
 allowed boolean NOT NULL DEFAULT false,
 request_state text NOT NULL DEFAULT 'none' CHECK(request_state IN ('none','activation','pause')),
 revision integer NOT NULL CHECK(revision>0),
 changed_by uuid NOT NULL, changed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(institution_id,contract_code)
);
CREATE TABLE IF NOT EXISTS public.connect_governance_history(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 institution_id uuid NOT NULL, contract_code text NOT NULL,
 revision integer NOT NULL, action text NOT NULL CHECK(action IN ('grant','revoke','request_activation','request_pause','withdraw','review')),
 actor_role text NOT NULL CHECK(actor_role IN ('master','institution_admin')), actor_id uuid NOT NULL,
 previous_allowed boolean NOT NULL, allowed boolean NOT NULL,
 previous_request text NOT NULL, request_state text NOT NULL, changed_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(institution_id,contract_code,revision),
 FOREIGN KEY(institution_id,contract_code) REFERENCES public.connect_governance_policies(institution_id,contract_code) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS connect_governance_history_org_time ON public.connect_governance_history(institution_id,changed_at DESC,id DESC);
ALTER TABLE public.connect_governance_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connect_governance_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.connect_governance_policies,public.connect_governance_history FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.connect_governance_policies TO service_role;
GRANT SELECT,INSERT ON public.connect_governance_history TO service_role;
REVOKE ALL ON SEQUENCE public.connect_governance_history_id_seq FROM PUBLIC,anon,authenticated;
GRANT USAGE,SELECT ON SEQUENCE public.connect_governance_history_id_seq TO service_role;
-- Default Supabase privileges can include UPDATE/DELETE; immutable history can only be appended by service role.
REVOKE UPDATE,DELETE,TRUNCATE ON public.connect_governance_history FROM service_role;
REVOKE DELETE,TRUNCATE ON public.connect_governance_policies FROM service_role;

CREATE OR REPLACE FUNCTION public.connect_governance_change_v1(
 p_institution uuid,p_contract text,p_action text,p_expected integer,p_actor uuid,p_role text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO pg_catalog,public AS $$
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
END $$;
REVOKE ALL ON FUNCTION public.connect_governance_change_v1(uuid,text,text,integer,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.connect_governance_change_v1(uuid,text,text,integer,uuid,text) TO service_role;
COMMIT;
