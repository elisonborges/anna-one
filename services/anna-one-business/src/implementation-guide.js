// Read-only projection of actual registration evidence. No setup, grants, payments or fiscal actions.
export const GUIDE_SQL=`
WITH clock AS (SELECT (now() AT TIME ZONE 'America/Fortaleza')::date AS day),
scope AS (SELECT $1::uuid AS tenant_id WHERE business.hr_admin($1::uuid)),
companies AS (
 SELECT c.tenant_id,c.party_id AS id,COALESCE(p.display_name,p.legal_name) AS name
 FROM business.companies c JOIN scope s ON s.tenant_id=c.tenant_id
 JOIN core.parties p ON p.tenant_id=c.tenant_id AND p.id=c.party_id
 WHERE p.kind='PJ' AND p.status='active'
), selected AS (
 SELECT c.* FROM companies c WHERE c.id=COALESCE($2::uuid,(SELECT id FROM companies WHERE (SELECT count(*) FROM companies)=1))
), evidence AS (
 SELECT c.id,
 (SELECT count(*)::int FROM core.establishments e WHERE e.tenant_id=c.tenant_id AND e.party_id=c.id AND e.status='active') establishments,
 (SELECT count(*)::int FROM core.establishments e WHERE e.tenant_id=c.tenant_id AND e.party_id=c.id AND e.status='active' AND e.kind='matrix') matrices,
 (SELECT count(*)::int FROM core.institution_links l WHERE l.tenant_id=c.tenant_id AND l.party_id=c.id AND l.valid_from<=t.day AND (l.valid_until IS NULL OR l.valid_until>=t.day)) institutional_links,
 (SELECT count(*)::int FROM business.price_lists l WHERE l.tenant_id=c.tenant_id AND l.seller_id=c.id) price_lists,
 (SELECT count(DISTINCT e.item_id)::int FROM business.price_entries e JOIN business.price_lists l ON l.tenant_id=e.tenant_id AND l.id=e.list_id JOIN business.catalog_items i ON i.tenant_id=e.tenant_id AND i.id=e.item_id WHERE l.tenant_id=c.tenant_id AND l.seller_id=c.id AND i.status='active' AND i.unit=e.unit AND e.valid_from<=t.day AND (e.valid_until IS NULL OR e.valid_until>=t.day)) priced_items,
 (SELECT count(*)::int FROM business.proposals p WHERE p.tenant_id=c.tenant_id AND p.seller_id=c.id) proposals,
 (SELECT count(*)::int FROM business.commercial_orders o JOIN business.proposals p ON p.tenant_id=o.tenant_id AND p.id=o.proposal_id WHERE p.tenant_id=c.tenant_id AND p.seller_id=c.id) orders,
 (SELECT count(*)::int FROM business.contracts k WHERE k.tenant_id=c.tenant_id AND k.seller_id=c.id AND k.status IN ('signed','active') AND k.valid_from<=t.day AND (k.valid_until IS NULL OR k.valid_until>=t.day) AND (k.ended_on IS NULL OR k.ended_on>t.day)) current_contracts,
 (SELECT count(*)::int FROM business.financial_obligations f JOIN business.contracts k ON k.tenant_id=f.tenant_id AND k.id=f.contract_id WHERE f.tenant_id=c.tenant_id AND f.company_id=c.id AND k.seller_id=c.id AND f.direction='receivable') contract_receivables,
 (SELECT count(*)::int FROM business.license_rights r JOIN business.contracts k ON k.tenant_id=r.tenant_id AND k.id=r.contract_id WHERE r.tenant_id=c.tenant_id AND k.seller_id=c.id AND r.status='registered' AND r.valid_from<=t.day AND (r.valid_until IS NULL OR r.valid_until>=t.day) AND k.status IN ('active','signed') AND k.valid_from<=t.day AND (k.valid_until IS NULL OR k.valid_until>=t.day) AND (k.ended_on IS NULL OR k.ended_on>t.day)) current_rights,
 (SELECT count(*)::int FROM business.infinitepay_reconciliations r JOIN business.infinitepay_confirmations v ON v.tenant_id=r.tenant_id AND v.id=r.confirmation_id JOIN business.infinitepay_checkouts h ON h.tenant_id=v.tenant_id AND h.id=v.checkout_id WHERE h.tenant_id=c.tenant_id AND h.seller_id=c.id AND NOT EXISTS(SELECT 1 FROM business.financial_reversals z WHERE z.tenant_id=r.tenant_id AND z.settlement_id=r.settlement_id)) reconciliations,
 (SELECT count(DISTINCT f.establishment_id)::int FROM business.fiscal_profiles f JOIN core.establishments e ON e.tenant_id=f.tenant_id AND e.id=f.establishment_id AND e.party_id=f.company_id WHERE f.tenant_id=c.tenant_id AND f.company_id=c.id AND e.status='active' AND f.effective_on<=t.day) fiscal_profiles,
 (SELECT count(*)::int FROM business.portal_grants g WHERE g.tenant_id=c.tenant_id AND g.company_id=c.id AND g.portal_role='accountant' AND g.revoked_at IS NULL AND t.day BETWEEN g.valid_from AND g.valid_until) accounting_grants
 FROM selected c CROSS JOIN clock t
), shared AS (
 SELECT (SELECT count(*)::int FROM business.catalog_items i WHERE i.tenant_id=s.tenant_id AND i.status='active') catalog_items,
 (SELECT count(*)::int FROM business.party_roles r JOIN core.parties p ON p.tenant_id=r.tenant_id AND p.id=r.party_id WHERE r.tenant_id=s.tenant_id AND r.role='customer' AND r.active AND p.status='active'
 AND NOT EXISTS(SELECT 1 FROM business.companies c WHERE c.tenant_id=p.tenant_id AND c.party_id=p.id)) customers
 FROM scope s
)
SELECT jsonb_build_object('schema_version',1,'read_only',true,'automatic_actions',false,
 'as_of',(SELECT day::text FROM clock),
 'authorized_scope',EXISTS(SELECT 1 FROM scope),
 'companies',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY name,id) FROM companies),'[]'::jsonb),
 'selected_id',(SELECT id FROM selected),
 'evidence',(SELECT to_jsonb(e)-'id' FROM evidence e),
 'shared',(SELECT to_jsonb(s) FROM shared s),
 'scope_valid',($2::uuid IS NULL OR EXISTS(SELECT 1 FROM companies WHERE id=$2::uuid))
) AS data`;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function implementationGuideRoute({request,sql,tenant,user,execute,fail,send}){
 if(request.method!=='GET')return send({error:'Assistente de implantação é somente leitura.'},405);
 const params=new URL(request.url).searchParams,company=params.get('company');
 if((company!==null&&!UUID.test(company))||params.getAll('company').length>1||[...params.keys()].some(k=>k!=='company'))fail(400,'Empresa inválida.');
 const r=await execute(sql,tenant,user,GUIDE_SQL,[tenant,company]);
 if(r.role!=='owner')fail(403,'Assistente restrito ao proprietário.');
 const d=r.rows[0]?.data;
 if(d?.schema_version!==1||d.read_only!==true||d.automatic_actions!==false||d.authorized_scope!==true||!Array.isArray(d.companies)||!d.shared)fail(503,'Assistente de implantação indisponível.');
 if(!d.scope_valid)fail(404,'Empresa não disponível.');
 return send(d);
}
