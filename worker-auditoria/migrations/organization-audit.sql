BEGIN;
-- Read-only projection of the audit records already produced in P0–P7.
CREATE VIEW public.organization_audit_events WITH (security_invoker=true) AS
SELECT b.id,b.institution_id,b.actor_id,b.created_at,'intake'::text AS category,'import'::text AS action,
 b.row_count AS item_count,NULL::uuid AS subject_id,NULL::text AS subject_label,NULL::text AS reason,
 jsonb_build_object('requested',b.row_count,'requests_created',(SELECT count(*) FROM public.organization_user_requests r WHERE r.batch_id=b.id AND r.institution_id=b.institution_id)) AS detail
FROM public.organization_user_import_batches b
UNION ALL
SELECT e.id,r.institution_id,e.actor_id,e.created_at,'invitations',e.action,1,NULL::uuid,r.email,NULL::text,
 jsonb_build_object('request_id',r.id,'email',r.email,'requested_role',r.requested_role)
FROM public.organization_user_invite_events e JOIN public.organization_user_requests r ON r.id=e.request_id
UNION ALL
SELECT e.id,e.institution_id,e.actor_id,e.created_at,'memberships',e.action,1,e.user_id,NULL::text,e.reason,
 jsonb_build_object('before',e.before_state,'after',e.after_state)
FROM public.organization_membership_events e
UNION ALL
SELECT b.id,b.institution_id,b.actor_id,b.created_at,'permissions',CASE WHEN b.enabled THEN 'grant' ELSE 'revoke' END,b.changed_count,NULL::uuid,NULL::text,b.reason,
 jsonb_build_object('requested',b.requested_count,'changed',b.changed_count,'enabled_after',b.enabled,'before',b.changes)
FROM public.organization_permission_batches b
UNION ALL
SELECT b.id,b.institution_id,b.actor_id,b.created_at,'lifecycle',b.operation,b.changed_count,NULL::uuid,NULL::text,b.reason,
 jsonb_build_object('before',b.changes,'state_after',CASE b.operation WHEN 'suspend' THEN 'suspended' WHEN 'terminate' THEN 'terminated' ELSE 'active' END,'permissions_after',false)
FROM public.organization_lifecycle_batches b
UNION ALL
SELECT b.id,b.institution_id,b.actor_id,b.created_at,'assignments','import',b.created_count,NULL::uuid,NULL::text,NULL::text,
 jsonb_build_object('requested',b.requested_count,'created',b.created_count,'assignment_ids',to_jsonb(b.assignment_ids))
FROM public.agenda_assignment_import_batches b;

REVOKE ALL ON public.organization_audit_events FROM PUBLIC;
CREATE INDEX organization_intake_audit_scope ON public.organization_user_import_batches(institution_id,created_at DESC,id);
COMMIT;
