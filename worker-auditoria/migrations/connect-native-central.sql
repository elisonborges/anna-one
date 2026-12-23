-- Additive bridge, existing policies remain sole source; no copied state.
CREATE OR REPLACE FUNCTION agenda_display.connect_native_policy(
 p_actor uuid,p_inst uuid,p_contract text,p_enabled boolean,p_expected boolean,p_revision text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE role_name text; prior boolean; rev text; permitted boolean; v_kind text; applied boolean; current_generation uuid;
BEGIN
 IF p_actor IS NULL OR p_inst IS NULL OR p_contract IS NULL OR p_contract NOT IN ('classroom-display','reception-flow','reception-display') THEN RETURN NULL; END IF;
 IF p_contract='classroom-display' THEN
  role_name:=anna_classroom.central_module_role(p_actor,p_inst,'turmas-e-alunos');
  IF role_name IS NULL OR role_name NOT IN ('master','institution_admin') THEN RETURN NULL; END IF;
  permitted:=anna_classroom.display_module_enabled(p_inst);
  IF p_enabled IS NOT NULL THEN
    IF role_name<>'master' OR p_expected IS NULL OR p_revision IS NOT NULL THEN RETURN NULL; END IF;
    -- Match the native setter's row lock; institution lock serializes bridge operations on initially absent rows.
    PERFORM 1 FROM public.institutions WHERE id=p_inst AND status='active' FOR UPDATE;
    SELECT enabled INTO prior FROM anna_classroom.display_policies WHERE institution_id=p_inst FOR UPDATE;
    prior:=COALESCE(prior,false);
    IF prior IS DISTINCT FROM p_expected THEN RETURN jsonb_build_object('error','state_conflict'); END IF;
    IF p_enabled AND NOT permitted THEN RETURN jsonb_build_object('error','prerequisite_required'); END IF;
    applied:=anna_classroom.set_display_policy(p_actor,p_inst,p_enabled);
    IF applied IS DISTINCT FROM true THEN RETURN jsonb_build_object('error','state_conflict'); END IF;
  END IF;
  SELECT enabled INTO prior FROM anna_classroom.display_policies WHERE institution_id=p_inst;
  prior:=COALESCE(prior,false);
  RETURN jsonb_build_object('contract_code',p_contract,'state','observed','enabled',prior,'available',prior AND permitted,'revision',NULL,'can_change',role_name='master','can_enable',role_name='master' AND permitted);
 END IF;
 v_kind:=CASE p_contract WHEN 'reception-flow' THEN 'flow' ELSE 'display' END;
 role_name:=reception_bridge.actor_role(p_actor,p_inst,'anna-recepcao');
 IF role_name IS NULL OR role_name NOT IN ('master','institution_admin') THEN RETURN NULL; END IF;
 permitted:=reception_bridge.module_enabled(p_inst,'anna-recepcao') AND reception_bridge.module_enabled(p_inst,CASE v_kind WHEN 'flow' THEN 'anna-flow' ELSE 'anna-display' END);
 IF p_enabled IS NOT NULL THEN
  IF role_name<>'master' OR p_expected IS NULL OR p_revision IS NULL OR p_revision !~ '^[0-9]{1,16}$' THEN RETURN NULL; END IF;
  IF p_enabled AND NOT permitted THEN RETURN jsonb_build_object('error','prerequisite_required'); END IF;
  -- The native setter checks revision under institution and row locks.
  PERFORM 1 FROM public.institutions WHERE id=p_inst AND status='active' FOR UPDATE;
  SELECT enabled,revision::text INTO prior,rev FROM reception_bridge.policies p WHERE p.institution_id=p_inst AND p.kind=v_kind FOR UPDATE;
  prior:=COALESCE(prior,false);rev:=COALESCE(rev,'0');
  IF prior IS DISTINCT FROM p_expected OR rev<>p_revision THEN RETURN jsonb_build_object('error','state_conflict'); END IF;
  IF prior IS DISTINCT FROM p_enabled THEN
   applied:=reception_bridge.set_policy(p_actor,p_inst,v_kind,p_enabled,p_revision::bigint);
   IF applied IS DISTINCT FROM true THEN RETURN jsonb_build_object('error','state_conflict'); END IF;
  END IF;
 END IF;
 SELECT enabled,revision::text,generation INTO prior,rev,current_generation FROM reception_bridge.policies p WHERE p.institution_id=p_inst AND p.kind=v_kind;
 prior:=COALESCE(prior,false);rev:=COALESCE(rev,'0');
 RETURN jsonb_build_object('contract_code',p_contract,'state','observed','enabled',prior,'available',prior AND permitted,'revision',rev,'can_change',role_name='master','can_enable',role_name='master' AND permitted);
END $$;
REVOKE ALL ON FUNCTION agenda_display.connect_native_policy(uuid,uuid,text,boolean,boolean,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION agenda_display.connect_native_policy(uuid,uuid,text,boolean,boolean,text) TO anna_central_runtime;
