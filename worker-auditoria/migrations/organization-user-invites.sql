BEGIN;
CREATE TABLE public.organization_user_invites (
 request_id uuid PRIMARY KEY REFERENCES public.organization_user_requests(id),
 token_hash text NOT NULL UNIQUE CHECK(token_hash ~ '^[a-f0-9]{64}$'),
 issued_by uuid NOT NULL REFERENCES public.app_users(id),
 issued_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 accepted_at timestamptz,
 accepted_by uuid REFERENCES public.app_users(id)
);
CREATE TABLE public.organization_user_invite_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 request_id uuid NOT NULL REFERENCES public.organization_user_requests(id),
 actor_id uuid NOT NULL REFERENCES public.app_users(id),
 action text NOT NULL CHECK(action IN ('issued','renewed','revoked','accepted')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX organization_user_invite_events_request ON public.organization_user_invite_events(request_id,created_at DESC);
ALTER TABLE public.organization_user_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_user_invite_events ENABLE ROW LEVEL SECURITY;

-- Serializa emissão, revogação e aceite da mesma solicitação.
CREATE FUNCTION public.organization_invite_manage(p_institution uuid,p_actor uuid,p_request uuid,p_action text,p_hash text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE r public.organization_user_requests%ROWTYPE; inv public.organization_user_invites%ROWTYPE; had_invite boolean; expiry timestamptz;
BEGIN
 IF p_action NOT IN ('issue','revoke') OR NOT EXISTS(
  SELECT 1 FROM public.institutions i LEFT JOIN public.institutions p ON p.id=i.parent_institution_id
  WHERE i.id=p_institution AND i.status='active' AND (p.id IS NULL OR p.status='active')
  AND (EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=p_actor) OR EXISTS(SELECT 1 FROM public.memberships m WHERE m.institution_id=i.id AND m.user_id=p_actor AND m.role='institution_admin' AND m.active))
 ) THEN RETURN jsonb_build_object('error','forbidden'); END IF;
 SELECT * INTO r FROM public.organization_user_requests WHERE id=p_request AND institution_id=p_institution AND status='pending' FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','unavailable'); END IF;
 SELECT * INTO inv FROM public.organization_user_invites WHERE request_id=r.id FOR UPDATE;
 had_invite:=FOUND;
 IF p_action='revoke' THEN
  IF NOT had_invite OR inv.revoked_at IS NOT NULL OR inv.accepted_at IS NOT NULL THEN RETURN jsonb_build_object('error','unavailable'); END IF;
  UPDATE public.organization_user_invites SET revoked_at=now() WHERE request_id=r.id;
  INSERT INTO public.organization_user_invite_events(request_id,actor_id,action) VALUES(r.id,p_actor,'revoked');
  RETURN jsonb_build_object('ok',true);
 END IF;
 IF p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$' THEN RETURN jsonb_build_object('error','invalid'); END IF;
 -- Se já existe vínculo, não emitir para tentar alterar o perfil ou reativá-lo.
 IF EXISTS(SELECT 1 FROM public.memberships m JOIN public.app_users u ON u.id=m.user_id WHERE m.institution_id=r.institution_id AND lower(trim(u.email))=r.email) THEN RETURN jsonb_build_object('error','conflict'); END IF;
 expiry:=now()+interval '7 days';
 INSERT INTO public.organization_user_invites(request_id,token_hash,issued_by,issued_at,expires_at)
 VALUES(r.id,p_hash,p_actor,now(),expiry)
 ON CONFLICT(request_id) DO UPDATE SET token_hash=excluded.token_hash,issued_by=excluded.issued_by,issued_at=excluded.issued_at,expires_at=excluded.expires_at,revoked_at=NULL,accepted_at=NULL,accepted_by=NULL;
 INSERT INTO public.organization_user_invite_events(request_id,actor_id,action) VALUES(r.id,p_actor,CASE WHEN had_invite THEN 'renewed' ELSE 'issued' END);
 RETURN jsonb_build_object('ok',true,'expires_at',expiry);
END $$;

CREATE FUNCTION public.organization_invite_accept(p_actor uuid,p_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE rid uuid; r public.organization_user_requests%ROWTYPE; inv public.organization_user_invites%ROWTYPE; verified_email text; current_email text; role_now text; active_now boolean; member_exists boolean;
BEGIN
 SELECT request_id INTO rid FROM public.organization_user_invites WHERE token_hash=p_hash;
 IF NOT FOUND THEN RETURN jsonb_build_object('error','unavailable'); END IF;
 SELECT * INTO r FROM public.organization_user_requests WHERE id=rid FOR UPDATE;
 SELECT * INTO inv FROM public.organization_user_invites WHERE request_id=rid AND token_hash=p_hash FOR UPDATE;
 IF NOT FOUND OR r.status<>'pending' OR inv.revoked_at IS NOT NULL OR inv.accepted_at IS NOT NULL OR inv.expires_at<=now() THEN RETURN jsonb_build_object('error','unavailable'); END IF;
 IF NOT EXISTS(SELECT 1 FROM public.institutions i LEFT JOIN public.institutions p ON p.id=i.parent_institution_id WHERE i.id=r.institution_id AND i.status='active' AND (p.id IS NULL OR p.status='active')) THEN RETURN jsonb_build_object('error','unavailable'); END IF;
 -- Titularidade obtida do Neon Auth, não do corpo do pedido ou do e-mail da planilha.
 SELECT lower(trim(au.email)) INTO verified_email FROM neon_auth."user" au WHERE au.id=p_actor AND au."emailVerified"=true;
 IF verified_email IS NULL OR verified_email<>r.email THEN RETURN jsonb_build_object('error','identity'); END IF;
 IF EXISTS(SELECT 1 FROM public.app_users u WHERE u.id<>p_actor AND lower(trim(u.email))=r.email) THEN RETURN jsonb_build_object('error','conflict'); END IF;
 SELECT u.email INTO current_email FROM public.app_users u WHERE u.id=p_actor FOR UPDATE;
 IF FOUND AND current_email IS NOT NULL AND lower(trim(current_email))<>r.email THEN RETURN jsonb_build_object('error','conflict'); END IF;
 SELECT m.role,m.active INTO role_now,active_now FROM public.memberships m WHERE m.institution_id=r.institution_id AND m.user_id=p_actor FOR UPDATE;
 member_exists:=FOUND;
 IF member_exists AND (role_now<>r.requested_role OR NOT active_now) THEN RETURN jsonb_build_object('error','conflict'); END IF;
 INSERT INTO public.app_users(id,email,display_name) VALUES(p_actor,r.email,r.display_name) ON CONFLICT(id) DO NOTHING;
 -- Preserva identidade, nome e vínculos existentes; nunca eleva perfil, nem reativa.
 IF NOT EXISTS(SELECT 1 FROM public.app_users u WHERE u.id=p_actor AND lower(trim(u.email))=r.email) THEN RETURN jsonb_build_object('error','conflict'); END IF;
 INSERT INTO public.memberships(institution_id,user_id,role,active) VALUES(r.institution_id,p_actor,r.requested_role,true) ON CONFLICT(institution_id,user_id) DO NOTHING;
 IF NOT EXISTS(SELECT 1 FROM public.memberships m WHERE m.institution_id=r.institution_id AND m.user_id=p_actor AND m.role=r.requested_role AND m.active) THEN RAISE EXCEPTION 'Membership conflict' USING ERRCODE='P7510'; END IF;
 UPDATE public.organization_user_requests SET status='accepted' WHERE id=rid;
 UPDATE public.organization_user_invites SET accepted_at=now(),accepted_by=p_actor WHERE request_id=rid;
 INSERT INTO public.organization_user_invite_events(request_id,actor_id,action) VALUES(rid,p_actor,'accepted');
 RETURN jsonb_build_object('ok',true,'institution_id',r.institution_id,'role',r.requested_role);
END $$;
REVOKE ALL ON FUNCTION public.organization_invite_manage(uuid,uuid,uuid,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.organization_invite_accept(uuid,text) FROM PUBLIC;
COMMIT;
