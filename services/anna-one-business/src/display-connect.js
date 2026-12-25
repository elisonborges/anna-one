// AnnA Connect / Display v1, Business is the commercial source of truth.
// This owner-scoped export never creates orders, payments or access rights.
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export async function displayConnectRoute({request,env,sql,tenant,user,execute,fail,send,masterInstitutions}){
 if(request.method!=='GET')return send({error:'Método não permitido.'},405);
 const check=await execute(sql,tenant,user,'SELECT 1');if(check.role!=='owner')fail(403,'Integração restrita ao proprietário.');
 const u=new URL(request.url),seller=u.searchParams.get('seller'),institution=u.searchParams.get('institution');
 if(!uuid(seller)||!uuid(institution))fail(400,'Informe empresa e instituição.');
 if(!(await masterInstitutions(request,env)).has(institution.toLowerCase()))fail(403,'Instituição fora do escopo Master.');
 const result=await execute(sql,tenant,user,`WITH eligible_customer AS (
 SELECT DISTINCT l.party_id FROM core.institution_links l WHERE l.tenant_id=$1::uuid AND l.institution_id=$3::uuid AND l.valid_from<=(now() AT TIME ZONE 'America/Fortaleza')::date AND (l.valid_until IS NULL OR l.valid_until>(now() AT TIME ZONE 'America/Fortaleza')::date)
 ), offers AS (
 SELECT o.id,o.code,o.name,o.kind,o.scope_unit,o.min_quantity,o.max_quantity,o.valid_from,o.valid_until FROM business.commercial_offers o WHERE o.tenant_id=$1::uuid AND o.seller_id=$2::uuid AND EXISTS(SELECT 1 FROM business.commercial_offer_items i WHERE i.tenant_id=o.tenant_id AND i.offer_id=o.id AND i.module_code='anna-display') AND NOT EXISTS(SELECT 1 FROM business.commercial_offer_revocations z WHERE z.tenant_id=o.tenant_id AND z.offer_id=o.id) ORDER BY o.created_at DESC LIMIT 100
 ), orders AS (
 SELECT o.id,o.code::text AS code,o.status,c.id AS contract_id,c.status AS contract_status,c.valid_from,c.valid_until,c.ended_on,l.offer_id
 FROM business.commercial_orders o JOIN business.proposals p ON p.tenant_id=o.tenant_id AND p.id=o.proposal_id JOIN business.offer_proposal_links l ON l.tenant_id=p.tenant_id AND l.proposal_id=p.id LEFT JOIN business.contracts c ON c.tenant_id=o.tenant_id AND c.order_id=o.id
 WHERE o.tenant_id=$1::uuid AND p.seller_id=$2::uuid AND p.customer_id IN(SELECT party_id FROM eligible_customer) AND EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(l.offer_snapshot->'items')='array' THEN l.offer_snapshot->'items' ELSE '[]'::jsonb END) x WHERE x->>'module_code'='anna-display') ORDER BY o.created_at DESC LIMIT 100
 ), rights AS (
 SELECT a.id AS allocation_id,r.id AS right_id,c.id AS contract_id,r.module_code,r.status AS right_status,a.status AS allocation_status,r.valid_from,LEAST(r.valid_until,c.valid_until,c.ended_on) AS valid_until,a.quantity,r.capacity,CASE WHEN s.allocation_id IS NULL THEN 'institution' ELSE 'screen' END AS scope_kind,s.channel_id,s.screen_id
 FROM business.license_allocations a JOIN business.license_rights r ON r.tenant_id=a.tenant_id AND r.id=a.right_id JOIN business.contracts c ON c.tenant_id=r.tenant_id AND c.id=r.contract_id LEFT JOIN business.display_screen_allocations s ON s.tenant_id=a.tenant_id AND s.allocation_id=a.id
 WHERE a.tenant_id=$1::uuid AND c.seller_id=$2::uuid AND COALESCE(a.institution_id,s.institution_id)=$3::uuid AND r.module_code='anna-display' ORDER BY a.created_at DESC,a.id LIMIT 100
 ), events AS (
 SELECT e.id,e.event_type,e.event_key,e.entity_id AS allocation_id,e.reference,e.status,e.attempt,e.created_at,e.updated_at FROM business.connect_events e JOIN rights r ON r.allocation_id=e.entity_id WHERE e.tenant_id=$1::uuid AND e.event_type IN ('commercial-entitlement.review.v1','commercial-entitlement.decision.v1') ORDER BY e.created_at DESC,e.id LIMIT 200
 ) SELECT jsonb_build_object('catalog',COALESCE((SELECT jsonb_agg(to_jsonb(o)) FROM offers o),'[]'::jsonb),'orders',COALESCE((SELECT jsonb_agg(to_jsonb(o)) FROM orders o),'[]'::jsonb),'rights',COALESCE((SELECT jsonb_agg(to_jsonb(r)) FROM rights r),'[]'::jsonb),'events',COALESCE((SELECT jsonb_agg(to_jsonb(e)) FROM events e),'[]'::jsonb)) AS data WHERE business.hr_admin($1::uuid) AND EXISTS(SELECT 1 FROM business.companies c WHERE c.tenant_id=$1::uuid AND c.party_id=$2::uuid)`,[tenant,seller,institution]);
 if(result.role!=='owner'||!result.rows.length)fail(403,'Empresa não autorizada.');
 return send({version:1,seller_id:seller,institution_id:institution,...result.rows[0].data,limits:{catalog:100,orders:100,rights:100,events:200},authoritative_access:'master',pilot_exclusive:institution.toLowerCase()==='2a17b944-5d32-426a-b73d-8ae2a870db86',commercial_module:'anna-display',automatic_external_delivery:false});
}
