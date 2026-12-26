import {serviceDeskAdapter} from './service-desk.js';
// Read-only consolidation. No external call, credit, treasury posting or automatic release.
const receiptFamilies=['commercial','contract','financial','supply','fiscal','management','personnel','workops','advanced','portal','marketing','tax_preparation','partner_commercial'];
const receiptTables=receiptFamilies.map(k=>[k,k==='tax_preparation'||k==='partner_commercial'?k+'_receipts':k+'_command_receipts']);
const receipts=receiptTables.map(([label,table])=>`SELECT '${label}' AS family,count(*)::int AS total,count(*) FILTER(WHERE result IS NULL)::int AS incomplete FROM business.${table} WHERE tenant_id=$1::uuid AND actor_id=$2::uuid`).join(' UNION ALL ');
export const OPERATIONAL_AUDIT_SQL=`
WITH relations AS (
 SELECT c.oid,c.relrowsecurity AND c.relforcerowsecurity AS forced,
 n.nspname='business' AND c.relname='master_commercial_decisions' AS private_master,
 has_table_privilege('anna_business_runtime',c.oid,'DELETE,TRUNCATE') AS destructive,
 CASE WHEN n.nspname='business' AND c.relname='master_commercial_decisions' THEN
 NOT (has_table_privilege('anna_business_runtime',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
 OR has_any_column_privilege('anna_business_runtime',c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
 OR has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
 OR has_any_column_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
 OR has_table_privilege('public',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
 OR has_any_column_privilege('public',c.oid,'SELECT,INSERT,UPDATE,REFERENCES')) ELSE false END AS master_private
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('business','core') AND c.relkind IN('r','p')
), runtime_role AS (
 SELECT oid,rolsuper,rolbypassrls,rolcreatedb,rolcreaterole,rolreplication,rolinherit FROM pg_roles WHERE rolname='anna_business_runtime'
), protected_objects AS (
 SELECT c.oid,c.relowner FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('business','core') AND c.relkind IN ('r','p','v','m','S','f')
), protected_functions AS (
 SELECT p.oid,p.proowner,p.prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('business','core')
), continuity AS (
 SELECT jsonb_build_object(
 'schema_version',1,'role_restricted',NOT(rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication OR rolinherit),
 'role_memberships',(SELECT count(*)::int FROM pg_roles x WHERE x.oid<>r.oid AND pg_has_role(r.oid,x.oid,'MEMBER')),
 'owned_relations',(SELECT count(*)::int FROM protected_objects WHERE relowner=r.oid),
 'owned_functions',(SELECT count(*)::int FROM protected_functions WHERE proowner=r.oid),
 'owned_schemas',(SELECT count(*)::int FROM pg_namespace n WHERE n.nspname IN ('business','core') AND n.nspowner=r.oid),
 'public_tables',(SELECT count(*)::int FROM relations x WHERE has_table_privilege('public',x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege('public',x.oid,'SELECT,INSERT,UPDATE,REFERENCES')),
 'authenticated_tables',(SELECT count(*)::int FROM relations x WHERE has_table_privilege('authenticated',x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege('authenticated',x.oid,'SELECT,INSERT,UPDATE,REFERENCES')),
 'exposed_definers',(SELECT count(*)::int FROM protected_functions x WHERE x.prosecdef AND (has_function_privilege('public',x.oid,'EXECUTE') OR has_function_privilege('authenticated',x.oid,'EXECUTE'))),
 'production_restore_verified',false,'recovery_automatic',false
 ) AS data FROM runtime_role r
), receipt_counts AS (${receipts}),
 fiscal_states AS (
 SELECT COALESCE(e.status,'draft') AS status FROM business.nfse_preparations p
 LEFT JOIN LATERAL (SELECT e.status FROM business.nfse_preparation_events e WHERE e.tenant_id=p.tenant_id AND e.preparation_id=p.id ORDER BY e.revision DESC LIMIT 1) e ON true
 WHERE p.tenant_id=$1::uuid
), payment_states AS (
 SELECT k.id,k.checkout_url,k.expires_at,v.id AS confirmation,r.id AS reconciliation,
 EXISTS(SELECT 1 FROM business.financial_reversals z WHERE z.tenant_id=r.tenant_id AND z.settlement_id=r.settlement_id) AS reversed
 FROM business.infinitepay_checkouts k LEFT JOIN business.infinitepay_confirmations v ON v.tenant_id=k.tenant_id AND v.checkout_id=k.id
 LEFT JOIN business.infinitepay_reconciliations r ON r.tenant_id=v.tenant_id AND r.confirmation_id=v.id WHERE k.tenant_id=$1::uuid
)
SELECT jsonb_build_object(
 'schema_version',1,
 'security',jsonb_build_object(
  'tables',(SELECT count(*)::int FROM relations),
  'forced_rls',(SELECT count(*)::int FROM relations WHERE forced),
  'isolated_master_tables',(SELECT count(*)::int FROM relations WHERE private_master AND master_private),
  'unprotected_tables',(SELECT count(*)::int FROM relations WHERE NOT forced AND NOT(private_master AND master_private)),
  'runtime_destructive',(SELECT count(*)::int FROM relations WHERE destructive),
  'master_private',(SELECT count(*)=1 AND bool_and(master_private) FROM relations WHERE private_master)),
 'continuity',(SELECT data FROM continuity),
 'commercial',jsonb_build_object(
  'orders',(SELECT count(*)::int FROM business.commercial_orders WHERE tenant_id=$1::uuid),
  'active_contracts',(SELECT count(*)::int FROM business.contracts WHERE tenant_id=$1::uuid AND status='active'),
  'license_rights',(SELECT count(*)::int FROM business.license_rights WHERE tenant_id=$1::uuid),
  'active_allocations',(SELECT count(*)::int FROM business.license_allocations WHERE tenant_id=$1::uuid AND status='allocated'),
  'master_review_pending',(SELECT count(*)::int FROM business.connect_events WHERE tenant_id=$1::uuid AND event_type='commercial-entitlement.review.v1' AND status IN ('queued','failed')),
  'master_decision_events',(SELECT count(*)::int FROM business.connect_events WHERE tenant_id=$1::uuid AND event_type='commercial-entitlement.decision.v1')),
 'payments',jsonb_build_object(
  'checkouts',(SELECT count(*)::int FROM payment_states),
  'reserved_without_url',(SELECT count(*)::int FROM payment_states WHERE checkout_url IS NULL),
  'expired_without_confirmation',(SELECT count(*)::int FROM payment_states WHERE confirmation IS NULL AND expires_at<=now()),
  'confirmed_not_reconciled',(SELECT count(*)::int FROM payment_states WHERE confirmation IS NOT NULL AND reconciliation IS NULL),
  'reconciled_active',(SELECT count(*)::int FROM payment_states WHERE reconciliation IS NOT NULL AND NOT reversed),
  'reversed',(SELECT count(*)::int FROM payment_states WHERE reconciliation IS NOT NULL AND reversed)),
 'fiscal',jsonb_build_object(
  'preparations',(SELECT count(*)::int FROM fiscal_states),
  'pending_review',(SELECT count(*)::int FROM fiscal_states WHERE status='draft'),
  'reviewed',(SELECT count(*)::int FROM fiscal_states WHERE status='reviewed'),
  'rejected',(SELECT count(*)::int FROM fiscal_states WHERE status='rejected'),
  'withdrawn',(SELECT count(*)::int FROM fiscal_states WHERE status='withdrawn')),
 'partners',jsonb_build_object(
  'guia_references',(SELECT count(DISTINCT external_key)::int FROM business.partner_commercial_evidence WHERE tenant_id=$1::uuid AND source='guia'),
  'media_references',(SELECT count(DISTINCT external_key)::int FROM business.partner_commercial_evidence WHERE tenant_id=$1::uuid AND source='media'),
  'hypothetical_commissions',(SELECT count(*)::int FROM business.partner_commission_previews WHERE tenant_id=$1::uuid)),
 'receipts',COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.family) FROM receipt_counts r),'[]'::jsonb),
 'official_fiscal_emission',false,'automatic_external_delivery',false,'institutional_acceptance_confirmed',false
) AS data`;
export const BUSINESS_INTEGRITY_SQL=`WITH active_cost AS (
 SELECT tenant_id,company_id,id AS link_id,obligation_id,cost_id,'order' AS source FROM business.ops_finance_links WHERE tenant_id=$1::uuid AND revoked_at IS NULL
 UNION ALL SELECT tenant_id,company_id,id,obligation_id,cost_id,'project' FROM business.project_finance_links WHERE tenant_id=$1::uuid AND revoked_at IS NULL
 ), work_events AS (
 SELECT tenant_id,id,'operations.asset' AS type,revoked_at FROM business.ops_asset_links WHERE tenant_id=$1::uuid
 UNION ALL SELECT tenant_id,id,'project.finance',revoked_at FROM business.project_finance_links WHERE tenant_id=$1::uuid
 UNION ALL SELECT tenant_id,id,'operations.finance',revoked_at FROM business.ops_finance_links WHERE tenant_id=$1::uuid
 UNION ALL SELECT tenant_id,id,'rental.billing',revoked_at FROM business.rental_billing_links WHERE tenant_id=$1::uuid
 UNION ALL SELECT tenant_id,id,'operations.external',revoked_at FROM business.external_work_links WHERE tenant_id=$1::uuid
 ), ledger_check AS (
 SELECT e.id,COALESCE(sum((l->>'amount')::numeric) FILTER(WHERE l->>'side'='debit'),0) AS debit,COALESCE(sum((l->>'amount')::numeric) FILTER(WHERE l->>'side'='credit'),0) AS credit
 FROM business.ledger_entries e CROSS JOIN LATERAL jsonb_array_elements(e.lines) l WHERE e.tenant_id=$1::uuid GROUP BY e.id
 )
 SELECT jsonb_build_object('as_of',(now() AT TIME ZONE 'America/Fortaleza')::date::text,
 'orders_without_contract',(SELECT count(*) FROM business.commercial_orders o WHERE o.tenant_id=$1::uuid AND NOT EXISTS(SELECT 1 FROM business.contracts c WHERE c.tenant_id=o.tenant_id AND c.order_id=o.id)),
 'active_contracts_without_obligation',(SELECT count(*) FROM business.contracts c WHERE c.tenant_id=$1::uuid AND c.status='active' AND NOT EXISTS(SELECT 1 FROM business.financial_obligations f WHERE f.tenant_id=c.tenant_id AND f.contract_id=c.id)),
 'matched_receipts_without_obligation',(SELECT count(*) FROM business.purchase_receipts_effective r WHERE r.tenant_id=$1::uuid AND r.status='matched' AND NOT EXISTS(SELECT 1 FROM business.financial_obligations f WHERE f.tenant_id=r.tenant_id AND f.purchase_receipt_id=r.id)),
 'stale_contract_revision',(SELECT count(*) FROM business.financial_obligations f JOIN business.contracts c ON c.tenant_id=f.tenant_id AND c.id=f.contract_id WHERE f.tenant_id=$1::uuid AND f.contract_revision IS DISTINCT FROM c.revision),
 'publications_with_revoked_grant',(SELECT count(*) FROM business.portal_publications p JOIN business.portal_grants g ON g.tenant_id=p.tenant_id AND g.id=p.grant_id WHERE p.tenant_id=$1::uuid AND p.revoked_at IS NULL AND g.revoked_at IS NOT NULL),
 'connect_failed',(SELECT count(*) FROM business.connect_events WHERE tenant_id=$1::uuid AND status='failed'),
 'active_memberships',(SELECT count(*) FROM business.tenant_memberships WHERE tenant_id=$1::uuid AND active),
 'audit_events',(SELECT count(*) FROM business.audit_events WHERE tenant_id=$1::uuid),
 'cycle_97_105',jsonb_build_object(
 'asset_links',(SELECT count(*) FROM business.ops_asset_links WHERE tenant_id=$1::uuid AND revoked_at IS NULL),
 'asset_review',(SELECT count(*) FROM business.ops_asset_links l JOIN business.assets a ON a.tenant_id=l.tenant_id AND a.id=l.asset_id WHERE l.tenant_id=$1::uuid AND l.revoked_at IS NULL AND (a.ownership<>'owned' OR COALESCE((SELECT e.kind FROM business.asset_lifecycle_events e WHERE e.tenant_id=a.tenant_id AND e.asset_id=a.id AND e.kind<>'warranty' ORDER BY e.revision DESC LIMIT 1),'active') NOT IN ('active','maintenance_finish'))),
 'order_finance_links',(SELECT count(*) FROM active_cost WHERE source='order'),
 'project_finance_links',(SELECT count(*) FROM active_cost WHERE source='project'),
 'claim_missing',(SELECT count(*) FROM active_cost a WHERE NOT EXISTS(SELECT 1 FROM business.cost_obligation_claims c WHERE c.tenant_id=a.tenant_id AND c.company_id=a.company_id AND c.obligation_id=a.obligation_id AND c.source=a.source AND c.link_id=a.link_id)),
 'claim_orphan',(SELECT count(*) FROM business.cost_obligation_claims c WHERE c.tenant_id=$1::uuid AND NOT EXISTS(SELECT 1 FROM active_cost a WHERE a.tenant_id=c.tenant_id AND a.company_id=c.company_id AND a.obligation_id=c.obligation_id AND a.source=c.source AND a.link_id=c.link_id)),
 'voided_cost_links',(SELECT count(*) FROM active_cost a WHERE (a.source='order' AND EXISTS(SELECT 1 FROM business.ops_costs c WHERE c.tenant_id=a.tenant_id AND c.id=a.cost_id AND c.voided_at IS NOT NULL)) OR (a.source='project' AND EXISTS(SELECT 1 FROM business.project_costs c WHERE c.tenant_id=a.tenant_id AND c.id=a.cost_id AND c.voided_at IS NOT NULL))),
 'rental_links',(SELECT count(*) FROM business.rental_billing_links WHERE tenant_id=$1::uuid AND revoked_at IS NULL),
 'rental_review',(SELECT count(*) FROM business.rental_billing_links l JOIN business.contracts c ON c.tenant_id=l.tenant_id AND c.id=l.contract_id JOIN business.rentals r ON r.tenant_id=l.tenant_id AND r.id=l.rental_id WHERE l.tenant_id=$1::uuid AND l.revoked_at IS NULL AND (c.revision<>l.contract_revision OR c.status<>'active' OR c.total<>l.amount OR business.rental_status(r.id)='cancelled')),
 'external_links',(SELECT count(*) FROM business.external_work_links WHERE tenant_id=$1::uuid AND revoked_at IS NULL),
 'connect_queued',(SELECT count(*) FROM business.connect_events WHERE tenant_id=$1::uuid AND status='queued'),
 'links_without_event',(SELECT count(*) FROM work_events w WHERE NOT EXISTS(SELECT 1 FROM business.connect_events e WHERE e.tenant_id=w.tenant_id AND e.source='business' AND e.event_key=w.type||'.linked:'||w.id::text)),
 'revocations_without_event',(SELECT count(*) FROM work_events w WHERE w.revoked_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM business.connect_events e WHERE e.tenant_id=w.tenant_id AND e.source='business' AND e.event_key=w.type||'.revoked:'||w.id::text)),
 'tax_rules',(SELECT count(*) FROM business.tax_rule_versions WHERE tenant_id=$1::uuid),
 'tax_reviewed',(SELECT count(*) FROM business.tax_rule_reviews WHERE tenant_id=$1::uuid AND decision='reviewed'),
 'tax_overlap_pairs',(SELECT count(*) FROM business.tax_rule_versions a JOIN business.tax_rule_versions b ON b.tenant_id=a.tenant_id AND b.rule_code=a.rule_code AND a.id<b.id AND a.effective_on<=COALESCE(b.valid_until,'infinity'::date) AND b.effective_on<=COALESCE(a.valid_until,'infinity'::date) WHERE a.tenant_id=$1::uuid),
 'tax_simulations',(SELECT count(*) FROM business.tax_simulations WHERE tenant_id=$1::uuid),
 'ledger_accounts',(SELECT count(*) FROM business.ledger_accounts WHERE tenant_id=$1::uuid),
 'ledger_entries',(SELECT count(*) FROM ledger_check),
 'ledger_unbalanced',(SELECT count(*) FROM ledger_check WHERE debit<>credit OR debit<=0)),
 'integration_cycle_109_112',jsonb_build_object(
 'nexus_active',(SELECT count(*) FROM business.external_work_links WHERE tenant_id=$1::uuid AND provider='nexus' AND revoked_at IS NULL),
 'service_desk_active',(SELECT count(*) FROM business.external_work_links WHERE tenant_id=$1::uuid AND provider='service_desk' AND revoked_at IS NULL),
 'api_checked_active',(SELECT count(*) FROM business.external_work_links WHERE tenant_id=$1::uuid AND revoked_at IS NULL AND verification_method='api'),
 'manual_active',(SELECT count(*) FROM business.external_work_links WHERE tenant_id=$1::uuid AND revoked_at IS NULL AND verification_method='manual'),
 'legacy_active',(SELECT count(*) FROM business.external_work_links WHERE tenant_id=$1::uuid AND revoked_at IS NULL AND verification_method='legacy'),
 'revoked',(SELECT count(*) FROM business.external_work_links WHERE tenant_id=$1::uuid AND revoked_at IS NOT NULL),
 'local_receipts',(SELECT count(*) FROM business.connect_local_receipts WHERE tenant_id=$1::uuid),
 'queued_with_receipt',(SELECT count(*) FROM business.connect_events e WHERE e.tenant_id=$1::uuid AND e.status='queued' AND EXISTS(SELECT 1 FROM business.connect_local_receipts r WHERE r.tenant_id=e.tenant_id AND r.event_id=e.id AND r.attempt=e.attempt)),
 'queued_without_receipt',(SELECT count(*) FROM business.connect_events e WHERE e.tenant_id=$1::uuid AND e.status='queued' AND NOT EXISTS(SELECT 1 FROM business.connect_local_receipts r WHERE r.tenant_id=e.tenant_id AND r.event_id=e.id AND r.attempt=e.attempt)),
 'failed',(SELECT count(*) FROM business.connect_events WHERE tenant_id=$1::uuid AND status='failed'),
 'manual_reconciled',(SELECT count(*) FROM business.connect_events WHERE tenant_id=$1::uuid AND status='reconciled')),
 'recent_portal_audit',COALESCE((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.created_at DESC) FROM (SELECT entity_type,action,created_at FROM business.audit_events WHERE tenant_id=$1::uuid AND entity_type IN ('portal_grant','portal_publication','accounting_pendency') ORDER BY created_at DESC,id DESC LIMIT 30) a),'[]'::jsonb)) AS data`;
// Single read statement: prior indicators and new summary use the same database snapshot.
export const CONSOLIDATED_INTEGRITY_SQL=`WITH original AS (${BUSINESS_INTEGRITY_SQL}), consolidated AS (${OPERATIONAL_AUDIT_SQL})
 SELECT original.data||jsonb_build_object('operational_readiness',consolidated.data) AS data FROM original CROSS JOIN consolidated`;
export async function businessIntegrityRoute({env,sql,tenant,user,execute,fail,send}){
 const r=await execute(sql,tenant,user,CONSOLIDATED_INTEGRITY_SQL,[tenant,user]);
 if(r.role!=='owner')fail(403,'Integridade restrita ao proprietário.');
 if(!r.rows[0]?.data||r.rows[0].data.operational_readiness?.schema_version!==1||r.rows[0].data.operational_readiness?.continuity?.schema_version!==1)fail(503,'Diagnóstico de integridade indisponível.');
 return send({...r.rows[0].data,integration_capabilities:{nexus_adapter:true,service_desk_configured:Boolean(serviceDeskAdapter(env).origin),connect_local:true,external_delivery:false,external_homologation:'not_confirmed'}});
}
