BEGIN;
GRANT EXECUTE ON FUNCTION public.organization_invite_manage(uuid,uuid,uuid,text,text),
 public.organization_invite_accept(uuid,text), public.organization_profile_from_invite(),
 public.organization_membership_edit(uuid,uuid,uuid,text,integer,text,text,text,text),
 public.organization_permission_catalog(uuid), public.organization_permission_batch(uuid,uuid,uuid[],uuid[],boolean,boolean,jsonb,text),
 public.organization_lifecycle_guard(), public.organization_inactive_grant_guard(),
 public.organization_lifecycle_batch(uuid,uuid,uuid[],text,boolean,jsonb,text),
 public.agenda_assignment_import(uuid,uuid,jsonb,boolean,jsonb),
 public.agenda_diary_year_lock(uuid,integer),
 public.anna_storage_allowed(uuid,uuid), public.anna_storage_config(uuid,uuid,bigint,boolean),
 public.anna_storage_reserve(uuid,uuid,text,text,integer), public.anna_storage_ready(uuid,uuid,uuid),
 public.anna_storage_charge_ops(uuid,uuid,integer,integer) TO anna_master_worker;
COMMIT;
