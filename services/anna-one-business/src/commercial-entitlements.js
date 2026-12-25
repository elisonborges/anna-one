// 119: consulta comercial e autorização Master, sem alterar permissões.
export const COMMERCIAL_PILOT='2a17b944-5d32-426a-b73d-8ae2a870db86';
export function exactCommercialSource(row,master){
 if(!Array.isArray(master?.items))return null;
 const found=master.items.filter(x=>x.allocation_id===row.allocation_id&&x.institution_id===row.institution_id&&x.module_id===row.module_id&&x.module_code===row.module_code&&x.scope_kind===(row.scope_kind||'institution')&&(row.scope_kind!=='screen'||(x.channel_id===row.channel_id&&x.screen_id===row.screen_id)));
 return found.length===1?found[0]:null;
}
export function entitlementState(row,master){
 if(row.commercial_state!=='eligible')return row.commercial_state;
 const source=exactCommercialSource(row,master);
 if(!source)return 'master_unverified';
 if(source.last_action==='revoke')return 'master_revoked';
 if(source.eligible!==true)return 'master_blocked';
 if(source.active===true&&source.last_action==='approve')return 'source_active';
 if(source.active===false&&source.last_action!=='approve')return 'master_pending';
 return 'master_unverified';
}
export async function entitlementRoute({request,env,sql,tenant,user,execute,fail,send,masterInstitutions,masterLicenseModules,body}){
 if(!['GET','POST'].includes(request.method))return send({error:'Método não permitido.'},405);
 const owner=await execute(sql,tenant,user,'SELECT 1');if(owner.role!=='owner')fail(403,'Direitos restritos ao proprietário.');
 const scope=[...await masterInstitutions(request,env)];
 const target=new URL(request.url).searchParams.get('master_institution');
 if(target!==null){
  const id=target.toLowerCase();if(!scope.includes(id))fail(403,'Instituição fora do escopo Master.');
  const endpoint='https://anna-one-auditoria.elisonborg.workers.dev/v1/admin/institutions/'+id+'/commercial-sources';
  let payload;
  if(request.method==='POST'){
   const b=await body(request),uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
   if(!b||b.confirmed!==true||![b.allocation_id,b.request_id].every(x=>typeof x==='string'&&uuid.test(x))||!['approve','revoke'].includes(b.action)||typeof b.reason!=='string'||!b.reason.trim()||b.reason.trim().length>300)fail(400,'Confirme origem, ação e justificativa.');
   if(b.action==='approve'&&id!==COMMERCIAL_PILOT)fail(403,'Piloto exclusivo AnnA One.');
   const owned=await execute(sql,tenant,user,'SELECT a.id FROM business.license_allocations a LEFT JOIN business.display_screen_allocations s ON s.tenant_id=a.tenant_id AND s.allocation_id=a.id WHERE a.tenant_id=$1::uuid AND a.id=$2::uuid AND COALESCE(a.institution_id,s.institution_id)=$3::uuid AND business.hr_admin(a.tenant_id)',[tenant,b.allocation_id,id]);
   if(owned.role!=='owner'||owned.rows.length!==1)fail(403,'Origem fora do escopo Business.');
   payload=JSON.stringify({allocation_id:b.allocation_id,request_id:b.request_id,action:b.action,reason:b.reason.trim(),confirmed:true});
  }
  let response;try{response=await env.MASTER_AUTH.fetch(new Request(endpoint,{method:request.method,headers:{Authorization:request.headers.get('Authorization'),Origin:'https://annaone.com.br','Content-Type':'application/json'},body:payload,redirect:'manual'}));}catch{fail(503,'Decisão Master indisponível.');}
  if(!response.ok)fail([400,401,403,409].includes(response.status)?response.status:503,'Origem ou decisão não confirmada pelo Master.');
  let result;try{result=await response.json();}catch{fail(503,'Resposta Master inválida.');}
  if(request.method==='GET'){
   const owned=await execute(sql,tenant,user,'SELECT a.id FROM business.license_allocations a LEFT JOIN business.display_screen_allocations s ON s.tenant_id=a.tenant_id AND s.allocation_id=a.id WHERE a.tenant_id=$1::uuid AND COALESCE(a.institution_id,s.institution_id)=$2::uuid AND business.hr_admin(a.tenant_id)',[tenant,id]);
   if(owned.role!=='owner')fail(403,'Direitos restritos ao proprietário.');const allowed=new Set(owned.rows.map(x=>x.id));
   if(!Array.isArray(result.items))fail(503,'Resposta Master inválida.');return send({...result,items:result.items.filter(x=>allowed.has(x.allocation_id)&&x.institution_id===id)});
  }
  if(!result||typeof result.item?.decision_id!=='string'||typeof result.item?.reused!=='boolean'||result.manual_permissions_changed!==false||result.individual_access!==false)fail(503,'Decisão não confirmada. Consulte a origem antes de repetir.');
  return send(result,response.status);
 }

 if(request.method==='POST'){
 const b=await body(request),uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
 if(!b||b.confirmed!==true||![b.contract_id,b.line_id,b.institution_id,b.module_id,b.request_id].every(x=>typeof x==='string'&&uuid.test(x))||b.quantity!==1)fail(400,'Confirme contrato, item, módulo e beneficiário institucional.');
 const screen=b.scope==='screen';if((b.scope!==undefined&&!['screen','institution'].includes(b.scope))||(screen&&![b.channel_id,b.screen_id].every(x=>typeof x==='string'&&uuid.test(x))))fail(400,'Informe canal e tela válidos.');
 if(!scope.includes(b.institution_id.toLowerCase())||b.institution_id.toLowerCase()!==COMMERCIAL_PILOT)fail(403,'Instituição fora do piloto AnnA One ou do escopo Master.');
 const m=(await masterLicenseModules(request,env)).find(x=>x.id.toLowerCase()===b.module_id.toLowerCase());if(!m||m.code!=='anna-display')fail(409,'Integração comercial disponível apenas para AnnA Display nesta release.');
 let result;try{result=screen?await execute(sql,tenant,user,'SELECT * FROM business.register_commercial_display_screen($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::integer,$7::uuid,$8,$9::uuid[],$10::uuid)',[b.contract_id,b.line_id,b.institution_id,b.channel_id,b.screen_id,b.quantity,m.id,m.code,scope,b.request_id],true):await execute(sql,tenant,user,'SELECT * FROM business.register_commercial_institution_right($1::uuid,$2::uuid,$3::uuid,$4::integer,$5::uuid,$6,$7::uuid[],$8::uuid)',[b.contract_id,b.line_id,b.institution_id,b.quantity,m.id,m.code,scope,b.request_id],true);}catch(e){if(e?.code==='23514'||e?.code==='40001')fail(409,'Direito incompatível, capacidade indisponível ou operação concorrente.');throw e;}
 if(result.role!=='owner')fail(403,'Direitos restritos ao proprietário.');if(!result.rows.length)fail(409,'Condição comercial, vigência ou origem não confirmada.');
 return send({item:result.rows[0],writes_permissions:false,scope:screen?'screen':'institution'},result.rows[0].reused?200:201);
 }
 if(new URL(request.url).searchParams.get('candidates')==='1'){
 const seller=new URL(request.url).searchParams.get('seller'),uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
 if(!seller||!uuid.test(seller))fail(400,'Empresa inválida.');
 const screen=new URL(request.url).searchParams.get('scope')==='screen';
 const result=await execute(sql,tenant,user,`WITH clock AS (SELECT (now() AT TIME ZONE 'America/Fortaleza')::date AS today)
 SELECT c.id AS contract_id,c.code::text AS contract_code,c.customer_name,l.id AS line_id,l.item_name,li.institution_id,item->>'module_id' AS module_id,item->>'module_code' AS module_code
 FROM business.contracts c JOIN business.commercial_orders o ON o.tenant_id=c.tenant_id AND o.id=c.order_id
 JOIN business.proposal_lines l ON l.tenant_id=o.tenant_id AND l.proposal_id=o.proposal_id
 JOIN business.catalog_items ci ON ci.tenant_id=l.tenant_id AND ci.id=l.item_id AND ci.kind='license'
 JOIN business.offer_proposal_links ol ON ol.tenant_id=o.tenant_id AND ol.proposal_id=o.proposal_id AND ol.customer_id=c.customer_id
 JOIN core.institution_links li ON li.tenant_id=c.tenant_id AND li.party_id=c.customer_id
 CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(ol.offer_snapshot->'items')='array' THEN ol.offer_snapshot->'items' ELSE '[]'::jsonb END) item
 CROSS JOIN clock
 WHERE c.tenant_id=$1::uuid AND c.seller_id=$2::uuid AND li.institution_id=ANY($3::uuid[]) AND business.hr_admin(c.tenant_id)
 AND c.status='active' AND c.signed_on IS NOT NULL AND c.contract_kind IN ('license','mixed') AND c.valid_from<=clock.today AND (c.valid_until IS NULL OR c.valid_until>=clock.today) AND (c.ended_on IS NULL OR c.ended_on>=clock.today)
 AND l.unit=$4 AND l.quantity=trunc(l.quantity) AND l.quantity>=1 AND ol.offer_snapshot->>'scope_unit'=$5
 AND li.valid_from<=clock.today AND (li.valid_until IS NULL OR li.valid_until>clock.today)
 AND item->>'item_id'=l.item_id::text AND item->>'module_id' IS NOT NULL AND item->>'module_code'='anna-display' AND item->'quantity'=to_jsonb(l.quantity)
 AND ((o.total=0 AND EXISTS(SELECT 1 FROM business.commercial_offer_promotions p WHERE p.tenant_id=c.tenant_id AND p.id=ol.promotion_id AND p.offer_id=ol.offer_id AND p.kind='courtesy' AND p.discount_bp=10000))
 OR (o.total>0 AND EXISTS(SELECT 1 FROM business.infinitepay_checkouts k JOIN business.infinitepay_confirmations v ON v.tenant_id=k.tenant_id AND v.checkout_id=k.id WHERE k.tenant_id=c.tenant_id AND k.order_id=o.id AND k.proposal_id=o.proposal_id AND k.seller_id=c.seller_id AND k.amount_cents=o.total*100 AND v.amount_cents=k.amount_cents AND v.paid_cents>=v.amount_cents)))
 AND NOT EXISTS(SELECT 1 FROM business.license_rights r WHERE r.tenant_id=c.tenant_id AND r.contract_id=c.id AND r.proposal_line_id=l.id AND (r.status<>'registered' OR r.instrument_ref IS DISTINCT FROM 'commercial-offer:'||ol.offer_id::text||':line:'||l.id::text OR ($5='institution' AND EXISTS(SELECT 1 FROM business.license_allocations a WHERE a.tenant_id=r.tenant_id AND a.right_id=r.id AND a.institution_id=li.institution_id)) OR (SELECT COALESCE(sum(a.quantity),0) FROM business.license_allocations a WHERE a.tenant_id=r.tenant_id AND a.right_id=r.id AND a.status='allocated')>=r.capacity))
 ORDER BY c.code,l.id,li.institution_id LIMIT 100`,[tenant,seller,scope.filter(id=>id===COMMERCIAL_PILOT),screen?'device':'institution',screen?'screen':'institution']);
 if(result.role!=='owner')fail(403,'Direitos restritos ao proprietário.');return send({items:result.rows,limit:100,writes_permissions:false});
 }
 const q=await execute(sql,tenant,user,`WITH clock AS (SELECT (now() AT TIME ZONE 'America/Fortaleza')::date AS today)
 SELECT a.id AS allocation_id,r.id AS right_id,COALESCE(a.institution_id,s.institution_id) AS institution_id,s.channel_id,s.screen_id,CASE WHEN s.allocation_id IS NULL THEN 'institution' ELSE 'screen' END AS scope_kind,r.module_id,r.module_code,a.quantity,r.capacity,c.code::text AS contract_code,r.item_name,LEAST(r.valid_until,c.valid_until,c.ended_on)::text AS valid_until,
 CASE WHEN a.status<>'allocated' OR r.status<>'registered' THEN 'revoked'
 WHEN c.status<>'active' OR c.signed_on IS NULL THEN 'contract_blocked'
 WHEN r.valid_from>clock.today OR c.valid_from>clock.today THEN 'scheduled'
 WHEN LEAST(r.valid_until,c.valid_until,c.ended_on)<clock.today THEN 'expired'
 WHEN r.capacity IS NULL OR (SELECT COALESCE(sum(b.quantity),0) FROM business.license_allocations b WHERE b.tenant_id=r.tenant_id AND b.right_id=r.id AND b.status='allocated')>r.capacity THEN 'capacity_blocked'
 WHEN NOT EXISTS(SELECT 1 FROM core.institution_links z WHERE z.tenant_id=c.tenant_id AND z.party_id=c.customer_id AND z.institution_id=COALESCE(a.institution_id,s.institution_id) AND z.valid_from<=clock.today AND (z.valid_until IS NULL OR z.valid_until>clock.today)) THEN 'institution_unlinked'
 WHEN l.proposal_id IS NULL THEN 'legacy_review'
 WHEN NOT EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(l.offer_snapshot->'items')='array' THEN l.offer_snapshot->'items' ELSE '[]'::jsonb END) x WHERE x->>'item_id'=r.item_id::text AND x->>'module_id'=r.module_id::text AND x->>'module_code'=r.module_code AND x->'quantity'=to_jsonb(r.commercial_quantity)) THEN 'offer_mismatch'
 WHEN o.total=0 AND NOT EXISTS(SELECT 1 FROM business.commercial_offer_promotions p WHERE p.id=l.promotion_id AND p.tenant_id=l.tenant_id AND p.offer_id=l.offer_id AND p.kind='courtesy' AND p.discount_bp=10000) THEN 'courtesy_review'
 WHEN o.total>0 AND NOT EXISTS(SELECT 1 FROM business.infinitepay_checkouts k JOIN business.infinitepay_confirmations v ON v.tenant_id=k.tenant_id AND v.checkout_id=k.id WHERE k.tenant_id=o.tenant_id AND k.order_id=o.id AND k.proposal_id=o.proposal_id AND k.seller_id=c.seller_id AND k.amount_cents=o.total*100 AND v.amount_cents=k.amount_cents AND v.paid_cents>=v.amount_cents) THEN 'payment_pending'
 ELSE 'eligible' END AS commercial_state
 FROM business.license_allocations a LEFT JOIN business.display_screen_allocations s ON s.tenant_id=a.tenant_id AND s.allocation_id=a.id JOIN business.license_rights r ON r.tenant_id=a.tenant_id AND r.id=a.right_id JOIN business.contracts c ON c.tenant_id=r.tenant_id AND c.id=r.contract_id JOIN business.commercial_orders o ON o.tenant_id=c.tenant_id AND o.id=c.order_id LEFT JOIN business.offer_proposal_links l ON l.tenant_id=o.tenant_id AND l.proposal_id=o.proposal_id CROSS JOIN clock WHERE a.tenant_id=$1::uuid AND COALESCE(a.institution_id,s.institution_id)=ANY($2::uuid[]) AND r.module_id IS NOT NULL AND business.hr_admin(a.tenant_id) ORDER BY a.created_at DESC,a.id LIMIT 100`,[tenant,scope]);
 if(q.role!=='owner')fail(403,'Direitos restritos ao proprietário.');
 const cache=new Map(),items=[];
 for(const row of q.rows){let master=null;if(row.commercial_state==='eligible'){
 if(!cache.has(row.institution_id)&&cache.size<20){try{const res=await env.MASTER_AUTH.fetch(new Request('https://anna-one-auditoria.elisonborg.workers.dev/v1/admin/institutions/'+row.institution_id+'/commercial-sources',{headers:{Authorization:request.headers.get('Authorization'),Origin:'https://annaone.com.br'},redirect:'manual'}));cache.set(row.institution_id,res.ok?await res.json():null);}catch{cache.set(row.institution_id,null);}}
 master=cache.get(row.institution_id);}
 const source=exactCommercialSource(row,master);items.push({...row,state:entitlementState(row,master),manual_enabled:source?.manual_enabled===true,source_verified:!!source,source_last_action:source?.last_action??null,individual_access:false});}
 return send({items,limit:100,master_query_limit:20,scope:'institution',writes_permissions:false});
}
