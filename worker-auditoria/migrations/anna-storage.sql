BEGIN;
CREATE TABLE public.anna_storage_policy (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 enabled boolean NOT NULL DEFAULT false,
 max_bytes bigint NOT NULL DEFAULT 8000000000 CHECK(max_bytes BETWEEN 0 AND 8000000000),
 updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.anna_storage_policy DEFAULT VALUES;
CREATE TABLE public.anna_storage_quotas (
 institution_id uuid PRIMARY KEY REFERENCES public.institutions(id),
 max_bytes bigint NOT NULL CHECK(max_bytes BETWEEN 0 AND 8000000000),
 updated_by uuid NOT NULL REFERENCES public.app_users(id),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.anna_storage_files (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 institution_id uuid NOT NULL REFERENCES public.institutions(id),
 module_code text NOT NULL CHECK(module_code='agenda'),
 filename text NOT NULL CHECK(length(filename) BETWEEN 1 AND 160),
 sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
 size_bytes integer NOT NULL CHECK(size_bytes BETWEEN 1 AND 5000000),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','ready')),
 created_by uuid NOT NULL REFERENCES public.app_users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 ready_at timestamptz,
 UNIQUE(institution_id,module_code,sha256)
);
CREATE INDEX anna_storage_files_scope ON public.anna_storage_files(institution_id,created_at DESC,id);
CREATE TABLE public.anna_storage_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 institution_id uuid REFERENCES public.institutions(id),
 actor_id uuid NOT NULL REFERENCES public.app_users(id),
 action text NOT NULL CHECK(action IN ('quota','policy','reserve','ready')),
 details jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.anna_storage_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.anna_storage_quotas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.anna_storage_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.anna_storage_events ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.anna_storage_allowed(p_inst uuid,p_actor uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.institutions i LEFT JOIN public.institutions p ON p.id=i.parent_institution_id
 WHERE i.id=p_inst AND i.status='active' AND (i.parent_institution_id IS NULL OR p.status='active')
 AND (EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=p_actor) OR EXISTS(SELECT 1 FROM public.memberships m WHERE m.institution_id=i.id AND m.user_id=p_actor AND m.active AND m.role='institution_admin')))
$$;
CREATE FUNCTION public.anna_storage_config(p_actor uuid,p_inst uuid,p_limit bigint,p_enabled boolean DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE used bigint; old_limit bigint;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=p_actor) THEN RETURN jsonb_build_object('error','forbidden'); END IF;
 IF p_limit IS NULL OR p_limit<0 OR p_limit>8000000000 THEN RETURN jsonb_build_object('error','invalid'); END IF;
 PERFORM 1 FROM public.anna_storage_policy WHERE singleton FOR UPDATE;
 IF p_inst IS NULL THEN
  IF p_enabled IS NULL THEN RETURN jsonb_build_object('error','invalid'); END IF;
  SELECT COALESCE(sum(size_bytes),0) INTO used FROM public.anna_storage_files;
  IF p_limit<used THEN RETURN jsonb_build_object('error','below_usage'); END IF;
  UPDATE public.anna_storage_policy SET max_bytes=p_limit,enabled=p_enabled,updated_at=now() WHERE singleton;
  INSERT INTO public.anna_storage_events(actor_id,action,details) VALUES(p_actor,'policy',jsonb_build_object('max_bytes',p_limit,'enabled',p_enabled));
 ELSE
  IF NOT public.anna_storage_allowed(p_inst,p_actor) THEN RETURN jsonb_build_object('error','forbidden'); END IF;
  SELECT COALESCE(sum(size_bytes),0) INTO used FROM public.anna_storage_files WHERE institution_id=p_inst;
  IF p_limit<used THEN RETURN jsonb_build_object('error','below_usage'); END IF;
  INSERT INTO public.anna_storage_quotas(institution_id,max_bytes,updated_by) VALUES(p_inst,p_limit,p_actor)
  ON CONFLICT(institution_id) DO UPDATE SET max_bytes=excluded.max_bytes,updated_by=excluded.updated_by,updated_at=now();
  INSERT INTO public.anna_storage_events(institution_id,actor_id,action,details) VALUES(p_inst,p_actor,'quota',jsonb_build_object('max_bytes',p_limit));
 END IF;
 RETURN jsonb_build_object('ok',true);
END $$;

-- Lock one global policy row, so concurrent reservations cannot exceed either quota.
-- Pending reservations count as used until a successful reconciliation; never release automatically.
CREATE FUNCTION public.anna_storage_reserve(p_inst uuid,p_actor uuid,p_name text,p_hash text,p_size integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE policy public.anna_storage_policy%ROWTYPE; existing public.anna_storage_files%ROWTYPE; lim bigint; total bigint; inst_total bigint;
BEGIN
 IF NOT public.anna_storage_allowed(p_inst,p_actor) THEN RETURN jsonb_build_object('error','forbidden'); END IF;
 IF p_name IS NULL OR length(p_name) NOT BETWEEN 1 AND 160 OR p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$' OR p_size IS NULL OR p_size NOT BETWEEN 1 AND 5000000 THEN RETURN jsonb_build_object('error','invalid'); END IF;
 SELECT * INTO policy FROM public.anna_storage_policy WHERE singleton FOR UPDATE;
 IF NOT policy.enabled THEN RETURN jsonb_build_object('error','disabled'); END IF;
 IF NOT public.anna_storage_allowed(p_inst,p_actor) OR NOT EXISTS(SELECT 1 FROM public.organization_permission_catalog(p_inst) WHERE code='agenda' AND can_grant) THEN RETURN jsonb_build_object('error','forbidden'); END IF;
 SELECT * INTO existing FROM public.anna_storage_files WHERE institution_id=p_inst AND module_code='agenda' AND sha256=p_hash;
 IF FOUND THEN
  IF existing.size_bytes<>p_size THEN RETURN jsonb_build_object('error','invalid'); END IF;
  RETURN jsonb_build_object('ok',true,'id',existing.id,'status',existing.status,'duplicate',true);
 END IF;
 SELECT max_bytes INTO lim FROM public.anna_storage_quotas WHERE institution_id=p_inst;
 IF lim IS NULL THEN RETURN jsonb_build_object('error','quota'); END IF;
 SELECT COALESCE(sum(size_bytes),0),COALESCE(sum(size_bytes) FILTER(WHERE institution_id=p_inst),0) INTO total,inst_total FROM public.anna_storage_files;
 IF total+p_size>policy.max_bytes OR inst_total+p_size>lim THEN RETURN jsonb_build_object('error','quota'); END IF;
 INSERT INTO public.anna_storage_files(institution_id,module_code,filename,sha256,size_bytes,created_by) VALUES(p_inst,'agenda',p_name,p_hash,p_size,p_actor) RETURNING * INTO existing;
 INSERT INTO public.anna_storage_events(institution_id,actor_id,action,details) VALUES(p_inst,p_actor,'reserve',jsonb_build_object('id',existing.id,'bytes',p_size));
 RETURN jsonb_build_object('ok',true,'id',existing.id,'status','pending','duplicate',false);
END $$;
CREATE FUNCTION public.anna_storage_ready(p_inst uuid,p_actor uuid,p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE changed uuid;
BEGIN
 IF NOT public.anna_storage_allowed(p_inst,p_actor) THEN RETURN jsonb_build_object('error','forbidden'); END IF;
 UPDATE public.anna_storage_files SET status='ready',ready_at=now() WHERE id=p_id AND institution_id=p_inst AND status='pending' RETURNING id INTO changed;
 IF changed IS NOT NULL THEN INSERT INTO public.anna_storage_events(institution_id,actor_id,action,details) VALUES(p_inst,p_actor,'ready',jsonb_build_object('id',p_id)); END IF;
 RETURN jsonb_build_object('ok',EXISTS(SELECT 1 FROM public.anna_storage_files WHERE id=p_id AND institution_id=p_inst AND status='ready'));
END $$;
-- Conservative operation allowances for this service, not the provider account.
CREATE TABLE public.anna_storage_operation_months (
 month date PRIMARY KEY,
 writes integer NOT NULL DEFAULT 0 CHECK(writes BETWEEN 0 AND 100000),
 reads integer NOT NULL DEFAULT 0 CHECK(reads BETWEEN 0 AND 1000000)
);
ALTER TABLE public.anna_storage_operation_months ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION public.anna_storage_charge_ops(p_inst uuid,p_actor uuid,p_write integer,p_read integer) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE m date:=date_trunc('month',now() AT TIME ZONE 'UTC')::date; changed date;
BEGIN
 IF p_write IS NULL OR p_read IS NULL OR p_write NOT BETWEEN 0 AND 1 OR p_read<>1 OR NOT public.anna_storage_allowed(p_inst,p_actor) THEN RETURN false; END IF;
 INSERT INTO public.anna_storage_operation_months(month,writes,reads) VALUES(m,p_write,p_read)
 ON CONFLICT(month) DO UPDATE SET writes=anna_storage_operation_months.writes+excluded.writes,reads=anna_storage_operation_months.reads+excluded.reads
 WHERE anna_storage_operation_months.writes+excluded.writes<=100000 AND anna_storage_operation_months.reads+excluded.reads<=1000000
 RETURNING month INTO changed;
 RETURN changed IS NOT NULL;
END $$;
REVOKE ALL ON FUNCTION public.anna_storage_charge_ops(uuid,uuid,integer,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.anna_storage_allowed(uuid,uuid),public.anna_storage_config(uuid,uuid,bigint,boolean),public.anna_storage_reserve(uuid,uuid,text,text,integer),public.anna_storage_ready(uuid,uuid,uuid) FROM PUBLIC;
COMMIT;
