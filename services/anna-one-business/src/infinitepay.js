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
export async function createCheckoutLink(row,key,fetcher=fetch){
 const r=await fetcher('https://api.checkout.infinitepay.io/links',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','X-Api-Key':key},body:JSON.stringify(checkoutPayload(row)),signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error('Resposta não confirmada.');
 const d=await r.json(),url=safeCheckoutUrl(d.url);if(!url)throw Error('Link inválido.');return url;
}
export async function checkoutRoute({path,request,env,sql,tenant,user,execute,body,fail,send}){
 const exec=(q,p=[],serial=false)=>execute(sql,tenant,user,q,p,serial);
 const owner=await exec('SELECT 1');if(owner.role!=='owner')fail(403,'Checkout restrito ao proprietário.');
 const seller=env.INFINITEPAY_SELLER_ID,configured=uuid(seller)&&typeof env.INFINITEPAY_API_KEY==='string'&&env.INFINITEPAY_API_KEY.length>0;
 if(path==='/v1/infinitepay-checkouts'&&request.method==='GET'){
  if(!configured)return send({configured:false,items:[]});
  const r=await exec(`SELECT o.id,o.code::text,p.title,o.total::text,c.id AS checkout_id,c.expires_at,c.checkout_url FROM business.commercial_orders o JOIN business.proposals p ON p.tenant_id=o.tenant_id AND p.id=o.proposal_id JOIN business.offer_proposal_links l ON l.tenant_id=p.tenant_id AND l.proposal_id=p.id LEFT JOIN business.infinitepay_checkouts c ON c.tenant_id=o.tenant_id AND c.order_id=o.id WHERE o.tenant_id=$1::uuid AND p.seller_id=$2::uuid AND p.status='converted' AND o.status='pending_contract' AND o.total>=1 AND business.hr_admin(o.tenant_id) ORDER BY o.created_at DESC LIMIT 200`,[tenant,seller]);
  if(r.role!=='owner')fail(403,'Checkout restrito.');return send({configured:true,items:r.rows});
 }
 const m=path.match(/^\/v1\/infinitepay-checkouts\/([^/]+)$/);
 if(m&&uuid(m[1])&&request.method==='POST'){
  const b=await body(request);if(b.confirmed!==true||!uuid(b.request_id))fail(400,'Confirme a criação do link.');
  if(!configured)fail(503,'InfinitePay não configurada no servidor.');
  const r=await exec('SELECT * FROM business.reserve_infinitepay_checkout($1::uuid,$2::uuid,$3::uuid)',[m[1],seller,b.request_id],true);
  if(r.role!=='owner')fail(403,'Checkout restrito.');const x=r.rows[0];if(!x)fail(409,'Pedido indisponível.');
  if(!x.claimed){if(x.checkout_url&&safeCheckoutUrl(x.checkout_url))return send({item:x});fail(409,'Tentativa anterior não confirmada. Não gere outro link; concilie manualmente.');}
  let url;try{url=await createCheckoutLink(x,env.INFINITEPAY_API_KEY);}catch{fail(503,'Resultado externo incerto. Tentativa reservada; não reenvie.');}
  const done=await exec('SELECT * FROM business.complete_infinitepay_checkout($1::uuid,$2,$3::uuid)',[x.checkout_id,url,b.request_id],true);
  if(!done.rows.length)fail(503,'Link não registrado; conciliação manual necessária.');
  return send({item:{...x,checkout_url:url}},201);
 }
 return send({error:'Rota não encontrada.'},404);
}
