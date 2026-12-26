// Derived, read-only queue. The Central never creates tasks, reminders, charges, grants or fiscal documents.
export const PENDING_CATEGORIES=['finance','contracts','licenses','documents','fiscal','accounting','purchases','integrations','portal'];
export const PENDING_PRIORITIES=['overdue','today','upcoming','review'];
export const PENDING_LIMIT=50;
export const PENDING_SQL=`
WITH clock AS (SELECT (now() AT TIME ZONE 'America/Fortaleza')::date AS day),
scope AS (SELECT $1::uuid AS tenant_id WHERE business.hr_admin($1::uuid)),
raw AS (
 SELECT 'finance'::text category,'installment'::text kind,i.id AS entry_id,i.id AS target_id,NULL::uuid company_id,
  'FIN-'||lpad(o.code::text,GREATEST(8,length(o.code::text)),'0')||' · parcela '||i.installment_no::text AS reference,
  o.title AS title,CASE WHEN o.direction='receivable' THEN 'Recebível em aberto' ELSE 'Pagável em aberto' END AS reason,
  i.due_on,i.remaining::text amount
 FROM business.financial_installments i JOIN business.financial_obligations o ON o.tenant_id=i.tenant_id AND o.id=i.obligation_id
 JOIN scope s ON s.tenant_id=i.tenant_id CROSS JOIN clock c WHERE i.remaining>0 AND i.status IN ('open','partial') AND i.due_on<=c.day+30
 UNION ALL
 SELECT 'contracts','contract_expiry',c.id,c.id,NULL::uuid,'CTR-'||lpad(c.code::text,GREATEST(8,length(c.code::text)),'0'),c.title,'Revisar vigência contratual',c.valid_until,NULL::text
 FROM business.contracts c JOIN scope s ON s.tenant_id=c.tenant_id CROSS JOIN clock t WHERE c.status IN ('active','signed','suspended') AND c.valid_until<=t.day+30
 UNION ALL
 SELECT 'contracts','order_without_contract',o.id,o.id,NULL::uuid,'PED-'||lpad(o.code::text,GREATEST(8,length(o.code::text)),'0'),p.title,'Conferir pedido ainda sem contrato',NULL::date,NULL::text
 FROM business.commercial_orders o JOIN scope s ON s.tenant_id=o.tenant_id JOIN business.proposals p ON p.tenant_id=o.tenant_id AND p.id=o.proposal_id
 WHERE o.status='pending_contract' AND NOT EXISTS(SELECT 1 FROM business.contracts c WHERE c.tenant_id=o.tenant_id AND c.order_id=o.id)
 UNION ALL
 SELECT 'licenses','license_expiry',r.id,r.id,NULL::uuid,'LIC-'||lpad(r.code::text,GREATEST(8,length(r.code::text)),'0'),r.item_name,'Conferir vigência comercial; não libera acesso',
  LEAST(r.valid_until,c.valid_until,c.ended_on),NULL::text
 FROM business.license_rights r JOIN scope s ON s.tenant_id=r.tenant_id JOIN business.contracts c ON c.tenant_id=r.tenant_id AND c.id=r.contract_id CROSS JOIN clock t
 WHERE r.status='registered' AND c.status IN ('active','signed','suspended') AND LEAST(r.valid_until,c.valid_until,c.ended_on)<=t.day+30
 UNION ALL
 SELECT 'licenses','license_contract_closed',r.id,r.id,NULL::uuid,'LIC-'||lpad(r.code::text,GREATEST(8,length(r.code::text)),'0'),r.item_name,'Direito registrado com contrato encerrado; conferir histórico',NULL::date,NULL::text
 FROM business.license_rights r JOIN scope s ON s.tenant_id=r.tenant_id JOIN business.contracts c ON c.tenant_id=r.tenant_id AND c.id=r.contract_id WHERE r.status='registered' AND c.status IN ('terminated','expired')
 UNION ALL
 SELECT 'documents','document_expiry',d.id,d.id,NULL::uuid,'DOC-'||lpad(d.code::text,GREATEST(8,length(d.code::text)),'0'),d.title,'Conferir validade do documento',d.expires_on,NULL::text
 FROM business.documents d JOIN scope s ON s.tenant_id=d.tenant_id CROSS JOIN clock c WHERE d.expires_on<=c.day+30
 UNION ALL
 SELECT 'documents','document_without_pdf',d.id,d.id,NULL::uuid,'DOC-'||lpad(d.code::text,GREATEST(8,length(d.code::text)),'0'),d.title,'Sem versão PDF; conferir se é necessária',NULL::date,NULL::text
 FROM business.documents d JOIN scope s ON s.tenant_id=d.tenant_id CROSS JOIN clock c
 WHERE (d.expires_on IS NULL OR d.expires_on>c.day+30) AND NOT EXISTS(SELECT 1 FROM business.document_versions v WHERE v.tenant_id=d.tenant_id AND v.document_id=d.id)
 UNION ALL
 SELECT 'fiscal','fiscal_deadline',f.id,f.id,NULL::uuid,f.period,f.title,'Obrigação fiscal declarada ainda pendente',f.due_on,NULL::text
 FROM business.fiscal_obligations f JOIN scope s ON s.tenant_id=f.tenant_id CROSS JOIN clock c WHERE f.status='pending' AND f.due_on<=c.day+30
 UNION ALL
 SELECT 'fiscal','fiscal_preparation',p.id,p.id,NULL::uuid,p.internal_reference,'Preparação interna de NFS-e','Aguardando revisão documental; não emitir',NULL::date,NULL::text
 FROM business.nfse_preparations p JOIN scope s ON s.tenant_id=p.tenant_id
 WHERE NOT EXISTS(SELECT 1 FROM business.nfse_preparation_events e WHERE e.tenant_id=p.tenant_id AND e.preparation_id=p.id)
 UNION ALL
 SELECT 'accounting','accounting_pendency',p.id,p.id,NULL::uuid,to_char(p.competence,'MM/YYYY'),p.title,'Pendência da Central Contábil aberta',p.due_on,NULL::text
 FROM business.accounting_pendencies p JOIN scope s ON s.tenant_id=p.tenant_id CROSS JOIN clock c WHERE p.closed_at IS NULL AND (p.due_on IS NULL OR p.due_on<=c.day+30)
 UNION ALL
 SELECT 'purchases','purchase_receipt',r.id,q.id,NULL::uuid,'REC-'||lpad(r.code::text,GREATEST(8,length(r.code::text)),'0')||' / REQ-'||lpad(q.code::text,GREATEST(8,length(q.code::text)),'0'),q.title,
  CASE WHEN r.status='divergent' THEN 'Recebimento divergente; conferir documento' ELSE 'Recebimento conferido, sem obrigação vinculada' END,NULL::date,NULL::text
 FROM business.purchase_receipts_effective r JOIN scope s ON s.tenant_id=r.tenant_id JOIN business.purchase_orders o ON o.tenant_id=r.tenant_id AND o.id=r.order_id
 JOIN business.purchase_requests q ON q.tenant_id=o.tenant_id AND q.id=o.request_id
 WHERE o.status='approved' AND (r.status='divergent' OR (r.status='matched' AND r.expected_total>0 AND NOT EXISTS(SELECT 1 FROM business.financial_obligations f WHERE f.tenant_id=r.tenant_id AND f.purchase_receipt_id=r.id)))
 UNION ALL
 SELECT 'integrations','checkout_review',k.id,o.id,k.seller_id,'PED-'||lpad(o.code::text,GREATEST(8,length(o.code::text)),'0'),'Checkout InfinitePay',
 CASE WHEN k.checkout_url IS NULL THEN 'Tentativa reservada sem resultado; não repetir'
      WHEN r.id IS NOT NULL THEN 'Conciliação histórica estornada; revisar'
      WHEN v.id IS NOT NULL THEN 'Pagamento confirmado sem conciliação'
      ELSE 'Link expirado sem confirmação; conferir no provedor' END,NULL::date,NULL::text
 FROM business.infinitepay_checkouts k JOIN scope s ON s.tenant_id=k.tenant_id JOIN business.commercial_orders o ON o.tenant_id=k.tenant_id AND o.id=k.order_id
 LEFT JOIN business.infinitepay_confirmations v ON v.tenant_id=k.tenant_id AND v.checkout_id=k.id
 LEFT JOIN business.infinitepay_reconciliations r ON r.tenant_id=v.tenant_id AND r.confirmation_id=v.id
 WHERE k.checkout_url IS NULL OR (v.id IS NOT NULL AND r.id IS NULL) OR (v.id IS NULL AND k.expires_at<=now()) OR EXISTS(SELECT 1 FROM business.financial_reversals z WHERE z.tenant_id=r.tenant_id AND z.settlement_id=r.settlement_id)
 UNION ALL
 SELECT 'integrations','connect_review',e.id,e.id,NULL::uuid,e.event_key,e.event_type,
 CASE WHEN e.status='failed' THEN 'Evento com falha; consultar histórico' ELSE 'Revisão comercial aguardando decisão Master' END,NULL::date,NULL::text
 FROM business.connect_events e JOIN scope s ON s.tenant_id=e.tenant_id
 WHERE e.status='failed' OR (e.event_type='commercial-entitlement.review.v1' AND e.status='queued')
 UNION ALL
 SELECT 'portal','portal_expiry',g.id,g.id,NULL::uuid,(CASE WHEN g.portal_role='accountant' THEN 'Central Contábil' ELSE 'Portal cliente' END)||' · '||left(g.id::text,8),
 'Concessão de acesso','Vigência próxima do término; sem renovação automática',g.valid_until,NULL::text
 FROM business.portal_grants g JOIN scope s ON s.tenant_id=g.tenant_id CROSS JOIN clock c WHERE g.revoked_at IS NULL AND g.valid_from<=c.day AND g.valid_until BETWEEN c.day AND c.day+30
), queue AS (
 SELECT r.*,CASE WHEN r.due_on<c.day THEN 'overdue' WHEN r.due_on=c.day THEN 'today' WHEN r.due_on IS NOT NULL THEN 'upcoming' ELSE 'review' END priority,
 CASE WHEN r.due_on<c.day THEN 1 WHEN r.due_on=c.day THEN 2 WHEN r.due_on IS NOT NULL THEN 3 ELSE 4 END rank
 FROM raw r CROSS JOIN clock c
), filtered AS (
 SELECT * FROM queue WHERE ($2::text='' OR category=$2) AND ($3::text='' OR priority=$3)
 AND ($4::text='' OR strpos(lower(reference||' '||title||' '||reason),lower($4))>0)
), page AS (
 SELECT category,kind,entry_id::text,target_id::text,company_id::text,reference,title,reason,due_on::text,amount,priority,rank
 FROM filtered ORDER BY rank,due_on NULLS LAST,category,kind,entry_id LIMIT 50 OFFSET $5::integer
)
SELECT jsonb_build_object(
 'schema_version',1,'as_of',(SELECT day::text FROM clock),'horizon_days',30,'limit',50,
 'total',(SELECT count(*)::int FROM queue),'filtered_total',(SELECT count(*)::int FROM filtered),
 'counts',(SELECT jsonb_build_object('overdue',count(*) FILTER(WHERE priority='overdue')::int,'today',count(*) FILTER(WHERE priority='today')::int,'upcoming',count(*) FILTER(WHERE priority='upcoming')::int,'review',count(*) FILTER(WHERE priority='review')::int) FROM queue),
 'category_counts',COALESCE((SELECT jsonb_object_agg(category,n) FROM (SELECT category,count(*)::int n FROM queue GROUP BY category) a),'{}'::jsonb),
 'items',COALESCE((SELECT jsonb_agg(to_jsonb(p)-'rank' ORDER BY p.rank,p.due_on NULLS LAST,p.category,p.kind,p.entry_id) FROM page p),'[]'::jsonb),
 'read_only',true,'automatic_actions',false
) AS data`;
export function pendingFilters(url){
 const q=url.searchParams,category=q.get('category')||'',priority=q.get('priority')||'',search=(q.get('q')||'').trim(),rawPage=q.get('page')||'1';
 if(category&&!PENDING_CATEGORIES.includes(category)||priority&&!PENDING_PRIORITIES.includes(priority)||search.length>100||!/^[1-9]\d{0,4}$/.test(rawPage)||Number(rawPage)>10000)return null;
 return {category,priority,search,page:Number(rawPage)};
}
export async function pendingCenterRoute({request,sql,tenant,user,execute,fail,send}){
 if(request.method!=='GET')return send({error:'Central de pendências é somente leitura.'},405);
 const filters=pendingFilters(new URL(request.url));if(!filters)fail(400,'Filtros inválidos.');
 const r=await execute(sql,tenant,user,PENDING_SQL,[tenant,filters.category,filters.priority,filters.search,(filters.page-1)*PENDING_LIMIT]);
 if(r.role!=='owner')fail(403,'Central de pendências restrita ao proprietário.');
 const data=r.rows[0]?.data;if(data?.schema_version!==1||data.read_only!==true||data.automatic_actions!==false||!Array.isArray(data.items))fail(503,'Central de pendências indisponível.');
 return send({...data,page:filters.page});
}
