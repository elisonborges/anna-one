const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export function checkoutPayload(row,now=Date.now()){
 const cents=Number(row.amount_cents),expiry=new Date(row.expires_at);
 if(!uuid(row.checkout_id)||!Number.isSafeInteger(cents)||cents<100||!Number.isFinite(expiry.getTime())||expiry.getTime()<=now||expiry.getTime()>now+365*86400000)throw Error('Checkout inválido.');
 return {order_nsu:row.checkout_id,items:[{quantity:1,price:cents,description:'Pedido AnnA Business'}],options:{single_payment:true,valid_until:expiry.toISOString()}};
}
export function safeCheckoutUrl(v){
 if(typeof v!=='string'||v.length>2048)return null;
 try{const u=new URL(v);return u.protocol==='https:'&&u.hostname==='checkout.infinitepay.com.br'&&!u.username&&!u.password&&!u.port?u.href:null;}catch{return null;}
}
export async function createCheckoutLink(row,key,fetcher=fetch,handle=null){
 const r=await fetcher('https://api.checkout.infinitepay.io/links',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','X-Api-Key':key},body:JSON.stringify({...checkoutPayload(row),...(handle?{handle}:{})}),signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error('Resposta não confirmada.');
 const d=await r.json(),url=safeCheckoutUrl(d.url);if(!url)throw Error('Link inválido.');return url;
}
export async function checkoutRoute({path,request,env,sql,tenant,user,execute,body,fail,send,fetcher=fetch}){
 const exec=(q,p=[],serial=false)=>execute(sql,tenant,user,q,p,serial);
 const owner=await exec('SELECT 1');if(owner.role!=='owner')fail(403,'Checkout restrito ao proprietário.');
 const seller=env.INFINITEPAY_SELLER_ID,configured=uuid(seller)&&token(env.INFINITEPAY_HANDLE)&&typeof env.INFINITEPAY_API_KEY==='string'&&env.INFINITEPAY_API_KEY.length>0;
 const createEnabled=configured&&env.INFINITEPAY_LIVE_CREATE==='true';
 if(path==='/v1/infinitepay-checkouts'&&request.method==='GET'){
  const selected=new URL(request.url).searchParams.get('seller')||(uuid(seller)?seller:null);
  if(!selected)return send({configured:false,create_enabled:false,items:[]});
  if(!uuid(selected))fail(400,'Empresa inválida.');
  const r=await exec(`SELECT o.id,o.code::text,p.title,o.total::text,c.id AS checkout_id,c.expires_at,c.checkout_url,v.id AS confirmation_id,v.amount_cents::text AS confirmed_cents,v.paid_cents::text,v.method,v.installments,r.id AS reconciliation_id,r.fee_cents::text,r.net_cents::text,r.settled_on::text AS settled_on,rv.id IS NOT NULL AS reconciliation_reversed, candidate.installment_id,candidate.obligation_code,candidate.contract_code,candidate.title AS receivable_title,candidate.due_on::text AS receivable_due_on
 FROM business.commercial_orders o JOIN business.proposals p ON p.tenant_id=o.tenant_id AND p.id=o.proposal_id JOIN business.offer_proposal_links l ON l.tenant_id=p.tenant_id AND l.proposal_id=p.id
 LEFT JOIN business.infinitepay_checkouts c ON c.tenant_id=o.tenant_id AND c.order_id=o.id LEFT JOIN business.infinitepay_confirmations v ON v.tenant_id=c.tenant_id AND v.checkout_id=c.id
 LEFT JOIN business.infinitepay_reconciliations r ON r.tenant_id=v.tenant_id AND r.confirmation_id=v.id LEFT JOIN business.financial_reversals rv ON rv.tenant_id=r.tenant_id AND rv.settlement_id=r.settlement_id
 LEFT JOIN LATERAL business.infinitepay_receivable(o.tenant_id,v.id) candidate ON true
 WHERE o.tenant_id=$1::uuid AND p.seller_id=$2::uuid AND p.status='converted' AND (c.id IS NOT NULL OR (o.status='pending_contract' AND o.total>=1)) AND business.hr_admin(o.tenant_id) ORDER BY o.created_at DESC LIMIT 200`,[tenant,selected]);
  if(r.role!=='owner')fail(403,'Checkout restrito.');return send({configured:configured&&selected===seller,create_enabled:createEnabled&&selected===seller,items:r.rows});
 }
 const confirm=path.match(/^\/v1\/infinitepay-checkouts\/([^/]+)\/confirm$/);
 if(confirm&&uuid(confirm[1])&&request.method==='POST'){
  const b=await body(request);if(b.confirmed!==true||!uuid(b.request_id)||!token(b.transaction_nsu)||!token(b.slug))fail(400,'Informe NSU e slug.');
  const prior=await exec('SELECT v.id AS confirmation_id,v.transaction_nsu,v.slug FROM business.infinitepay_confirmations v WHERE v.tenant_id=$1::uuid AND v.checkout_id=$2::uuid',[tenant,confirm[1]]);
  if(prior.rows.length){const v=prior.rows[0];if(v.transaction_nsu!==b.transaction_nsu||v.slug!==b.slug)fail(409,'Pagamento já confirmado com outros identificadores.');return send({item:{confirmation_id:v.confirmation_id},reused:true},200);}
  if(!configured)fail(503,'InfinitePay não configurada.');
  const q=await exec('SELECT id,amount_cents FROM business.infinitepay_checkouts WHERE tenant_id=$1::uuid AND id=$2::uuid AND seller_id=$3::uuid AND checkout_url IS NOT NULL',[tenant,confirm[1],seller]);if(q.role!=='owner'||!q.rows.length)fail(404,'Checkout indisponível.');
  let d;try{d=await verifyPayment({handle:env.INFINITEPAY_HANDLE,key:env.INFINITEPAY_API_KEY,checkoutId:confirm[1],transaction:b.transaction_nsu,slug:b.slug,expected:Number(q.rows[0].amount_cents)},fetcher);}catch{fail(503,'Consulta externa não confirmada ou valor divergente.');}
  if(!d)fail(409,'Pagamento não confirmado.');
  const r=await exec('SELECT * FROM business.record_infinitepay_confirmation($1::uuid,$2,$3,$4::bigint,$5::bigint,$6::int,$7,$8::uuid)',[confirm[1],b.transaction_nsu,b.slug,d.amount,d.paid,d.installments,d.method,b.request_id],true);
  if(r.role!=='owner'||!r.rows.length)fail(409,'Confirmação conflitante.');return send({item:r.rows[0]},201);
 }
 const reconcile=path.match(/^\/v1\/infinitepay-checkouts\/([^/]+)\/reconcile$/);
 if(reconcile&&uuid(reconcile[1])&&request.method==='POST'){
  const b=await body(request);if(!validReconciliation(b))fail(400,'Confira recebível, extrato, taxas e data.');
  const r=await exec('SELECT * FROM business.reconcile_infinitepay($1::uuid,$2::uuid,$3::bigint,$4::bigint,$5::bigint,$6::date,$7,$8::uuid)',[reconcile[1],b.installment_id,b.gross_cents,b.fee_cents,b.net_cents,b.settled_on,b.reference,b.request_id],true);
  if(r.role!=='owner'||!r.rows.length)fail(409,'Recebível incompatível ou já conciliado.');return send({item:r.rows[0]},201);
 }
 const m=path.match(/^\/v1\/infinitepay-checkouts\/([^/]+)$/);
 if(m&&uuid(m[1])&&request.method==='POST'){
  const b=await body(request);if(b.confirmed!==true||!uuid(b.request_id))fail(400,'Confirme a criação do link.');
  if(!createEnabled)fail(503,'Criação real de links desabilitada até homologação do lojista.');
  const r=await exec('SELECT * FROM business.reserve_infinitepay_checkout($1::uuid,$2::uuid,$3::uuid)',[m[1],seller,b.request_id],true);
  if(r.role!=='owner')fail(403,'Checkout restrito.');const x=r.rows[0];if(!x)fail(409,'Pedido indisponível.');
  if(!x.claimed){if(x.checkout_url&&safeCheckoutUrl(x.checkout_url))return send({item:x});fail(409,'Tentativa anterior não confirmada. Não gere outro link; concilie manualmente.');}
  let url;try{url=await createCheckoutLink(x,env.INFINITEPAY_API_KEY,fetcher,env.INFINITEPAY_HANDLE);}catch{fail(503,'Resultado externo incerto. Tentativa reservada; não reenvie.');}
  const done=await exec('SELECT * FROM business.complete_infinitepay_checkout($1::uuid,$2,$3::uuid)',[x.checkout_id,url,b.request_id],true);
  if(!done.rows.length)fail(503,'Link não registrado; conciliação manual necessária.');
  return send({item:{...x,checkout_url:url}},201);
 }
 return send({error:'Rota não encontrada.'},404);
}

const token=v=>typeof v==='string'&&/^[A-Za-z0-9._-]{1,200}$/.test(v);
export async function verifyPayment({handle,key,checkoutId,transaction,slug,expected},fetcher=fetch){
 if(!token(handle)||!uuid(checkoutId)||!token(transaction)||!token(slug)||!Number.isSafeInteger(expected)||expected<100)throw Error('Identificadores inválidos.');
 const r=await fetcher('https://api.checkout.infinitepay.io/payment_check',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','X-Api-Key':key},body:JSON.stringify({handle,order_nsu:checkoutId,transaction_nsu:transaction,slug}),signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error('Consulta indisponível.');
 const d=await r.json();
 if(d.success!==true||d.paid!==true)return null;
 if(d.amount!==expected||!Number.isSafeInteger(d.paid_amount)||d.paid_amount<expected||!Number.isInteger(d.installments)||d.installments<1||d.installments>12||!['pix','credit_card'].includes(d.capture_method))throw Error('Resposta divergente.');
 return {amount:d.amount,paid:d.paid_amount,installments:d.installments,method:d.capture_method};
}
export function validReconciliation(b){
 return !!(b&&b.confirmed===true&&uuid(b.request_id)&&uuid(b.installment_id)&&[b.gross_cents,b.fee_cents,b.net_cents].every(Number.isSafeInteger)&&b.gross_cents>=100&&b.fee_cents>=0&&b.net_cents>0&&b.net_cents===b.gross_cents-b.fee_cents&&typeof b.reference==='string'&&b.reference.trim().length>0&&b.reference.trim().length<=200&&typeof b.settled_on==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(b.settled_on));
}
