DO $$
DECLARE a uuid:='10000000-0000-4000-8000-000000000001'; b uuid:='10000000-0000-4000-8000-000000000002'; unit uuid:='10000000-0000-4000-8000-000000000003'; inactive uuid:='10000000-0000-4000-8000-000000000004';
 master uuid:='00000000-0000-4000-8000-000000000001'; admin uuid:='00000000-0000-4000-8000-000000000002'; teacher uuid:='00000000-0000-4000-8000-000000000003'; unverified uuid:='00000000-0000-4000-8000-000000000004'; banned uuid:='00000000-0000-4000-8000-000000000005'; module uuid:='20000000-0000-4000-8000-000000000001';
BEGIN
 IF NOT anna_classroom.can_manage_institution(master,a) OR (SELECT count(*) FROM anna_classroom.authorized_institution(master))<>3 THEN RAISE EXCEPTION 'master'; END IF;
 IF anna_classroom.can_manage_institution(master,inactive) OR anna_classroom.can_manage_institution(unverified,a) OR anna_classroom.can_manage_institution(banned,a) THEN RAISE EXCEPTION 'identity'; END IF;
 IF (SELECT count(*) FROM anna_classroom.authorized_institution(admin))<>2 OR anna_classroom.can_manage_institution(admin,unit) THEN RAISE EXCEPTION 'admin isolated'; END IF;
 IF NOT anna_classroom.can_author_eduplay(teacher,a) OR anna_classroom.can_manage_institution(teacher,a) OR anna_classroom.can_author_eduplay(teacher,b) THEN RAISE EXCEPTION 'teacher scoped'; END IF;
 IF anna_classroom.can_link_source(teacher,a,'labpc') OR anna_classroom.can_link_source(admin,a,'unrecognized') OR NOT anna_classroom.can_link_source(admin,a,'labpc') THEN RAISE EXCEPTION 'origin permissions'; END IF;
 INSERT INTO public.user_module_permissions VALUES(a,admin,module,false);
 IF anna_classroom.can_manage_institution(admin,a) OR NOT anna_classroom.can_manage_institution(admin,b) THEN RAISE EXCEPTION 'individual denial'; END IF;
 UPDATE public.test_effective SET enabled=false WHERE institution_id=a AND module_id=module;
 IF anna_classroom.can_author_eduplay(teacher,a) OR anna_classroom.can_author_eduplay(teacher,unit) OR NOT anna_classroom.can_manage_institution(master,a) THEN RAISE EXCEPTION 'organization and master'; END IF;
 UPDATE public.test_effective SET enabled=true WHERE institution_id=a AND module_id=module;
 UPDATE public.memberships SET active=false WHERE institution_id=unit AND user_id=teacher;
 IF anna_classroom.can_author_eduplay(teacher,unit) THEN RAISE EXCEPTION 'revoked membership'; END IF;
 IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a WHERE p.oid='anna_classroom.can_author_eduplay(uuid,uuid)'::regprocedure AND a.grantee=0 AND a.privilege_type='EXECUTE') THEN RAISE EXCEPTION 'PUBLIC execute'; END IF;
END $$;
