const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const code=v=>typeof v==='string'&&/^[A-Z0-9][A-Z0-9._-]{0,39}$/.test(v);
const text=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=max;
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&v.slice(0,4)!=='0000'&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const period=b=>date(b.valid_from)&&date(b.valid_until)&&b.valid_from<=b.valid_until;
const base=b=>b&&b.confirmed===true&&uuid.test(b.request_id||'');
export function validOffer(b){
 if(!base(b)||!uuid.test(b.seller_id||'')||!uuid.test(b.list_id||'')||!code(b.code)||!text(b.name,150)||!['plan','bundle'].includes(b.kind)||!['unit','seat','device','institution','screen'].includes(b.scope_unit)||!int(b.min_quantity,1,1000000)||!int(b.max_quantity,b.min_quantity,1000000)||!period(b)||!int(b.discount_bp,0,10000)||!Array.isArray(b.items)||b.items.length<1||b.items.length>20||(b.kind==='plan'?b.items.length!==1:b.items.length<2))return false;
 return b.items.every(x=>x&&typeof x.item_id==='string'&&uuid.test(x.item_id)&&date(x.price_from)&&int(x.quantity,1,1000000)&&(!x.module_id||(typeof x.module_id==='string'&&uuid.test(x.module_id))))&&new Set(b.items.map(x=>x.item_id.toLowerCase())).size===b.items.length;
}
export function validPromotion(b){return !!(base(b)&&code(b.code)&&['coupon','courtesy'].includes(b.kind)&&int(b.discount_bp,1,10000)&&(b.kind!=='courtesy'||b.discount_bp===10000)&&period(b)&&text(b.reason,300));}
export function validRevocation(b){return !!(base(b)&&text(b.reason,300));}
export function validContract(b){return !!(base(b)&&typeof b.customer_id==='string'&&uuid.test(b.customer_id)&&int(b.quantity,1,1000000)&&(b.coupon===undefined||b.coupon===''||code(b.coupon)));}
export async function offerRoute({path,request,env,sql,tenant,user,execute,body,fail,send,masterLicenseModules}){
 if(!path.startsWith('/v1/commercial-offers'))return null;
 const exec=(q,p=[],serial=false)=>execute(sql,tenant,user,q,p,serial);
 const owner=await exec('SELECT 1');if(owner.role!=='owner')fail(403,'Ofertas restritas ao proprietário.');
 if(path==='/v1/commercial-offers/modules'&&request.method==='GET')return send({items:await masterLicenseModules(request,env)});
 if(path==='/v1/commercial-offers'&&request.method==='GET'){
  const seller=new URL(request.url).searchParams.get('seller');if(seller&&!uuid.test(seller))fail(400,'Empresa inválida.');
  const r=await exec(`SELECT jsonb_build_object(
 'companies',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',c.party_id,'name',p.legal_name) ORDER BY p.legal_name) FROM business.companies c JOIN core.parties p ON p.tenant_id=c.tenant_id AND p.id=c.party_id WHERE c.tenant_id=$1::uuid AND p.status='active' AND business.hr_admin(c.tenant_id)),'[]'::jsonb),
 'allowed',EXISTS(SELECT 1 FROM business.companies c JOIN core.parties p ON p.tenant_id=c.tenant_id AND p.id=c.party_id WHERE c.tenant_id=$1::uuid AND c.party_id=$2::uuid AND p.status='active' AND business.hr_admin(c.tenant_id)),
 'lists',COALESCE((SELECT jsonb_agg(to_jsonb(l)) FROM (SELECT id,name FROM business.price_lists WHERE tenant_id=$1::uuid AND seller_id=$2::uuid ORDER BY name LIMIT 200)l),'[]'::jsonb),
 'prices',COALESCE((SELECT jsonb_agg(to_jsonb(e)) FROM (SELECT e.list_id,e.item_id,i.name,i.kind,e.valid_from::text AS price_from,e.valid_until::text AS valid_until,e.unit_price::text FROM business.price_entries e JOIN business.price_lists l ON l.tenant_id=e.tenant_id AND l.id=e.list_id JOIN business.catalog_items i ON i.tenant_id=e.tenant_id AND i.id=e.item_id WHERE e.tenant_id=$1::uuid AND l.seller_id=$2::uuid AND i.status='active' AND e.unit=i.unit ORDER BY i.name,e.valid_from DESC LIMIT 1000)e),'[]'::jsonb),
 'offers',COALESCE((SELECT jsonb_agg(to_jsonb(o)||jsonb_build_object('items',COALESCE((SELECT jsonb_agg(jsonb_build_object('name',i.name,'quantity',x.quantity,'module_code',x.module_code,'unit_price',e.unit_price::text)) FROM business.commercial_offer_items x JOIN business.catalog_items i ON i.tenant_id=x.tenant_id AND i.id=x.item_id JOIN business.price_entries e ON e.tenant_id=x.tenant_id AND e.list_id=x.list_id AND e.item_id=x.item_id AND e.valid_from=x.price_from WHERE x.tenant_id=o.tenant_id AND x.offer_id=o.id),'[]'::jsonb),'promotions',COALESCE((SELECT jsonb_agg(to_jsonb(p)) FROM (SELECT code,kind,discount_bp,valid_from,valid_until,reason FROM business.commercial_offer_promotions WHERE tenant_id=o.tenant_id AND offer_id=o.id ORDER BY created_at DESC LIMIT 100)p),'[]'::jsonb),'revoked',EXISTS(SELECT 1 FROM business.commercial_offer_revocations z WHERE z.tenant_id=o.tenant_id AND z.offer_id=o.id)) ORDER BY o.created_at DESC) FROM (SELECT * FROM business.commercial_offers WHERE tenant_id=$1::uuid AND seller_id=$2::uuid ORDER BY created_at DESC LIMIT 200)o),'[]'::jsonb)) AS data`,[tenant,seller]);
  if(r.role!=='owner'||(seller&&!r.rows[0]?.data?.allowed))fail(403,'Empresa indisponível.');
  return send(r.rows[0].data);
 }
 if(path==='/v1/commercial-offers'&&request.method==='POST'){
  const b=await body(request,16384);if(!validOffer(b))fail(400,'Confira oferta, vigência, quantidades e itens.');
  const modules=b.items.some(x=>x.module_id)?await masterLicenseModules(request,env):[];
  const items=b.items.map(x=>{const m=x.module_id?modules.find(m=>m.id.toLowerCase()===x.module_id.toLowerCase()):null;if(x.module_id&&!m)fail(400,'Módulo não disponível no Master.');return {item_id:x.item_id,price_from:x.price_from,quantity:x.quantity,module_id:m?.id??null,module_code:m?.code??null};});
  const r=await exec('SELECT * FROM business.create_commercial_offer($1::uuid,$2::uuid,$3,$4,$5,$6,$7::int,$8::int,$9::date,$10::date,$11::int,$12::jsonb,$13::uuid)',[b.seller_id,b.list_id,b.code,b.name,b.kind,b.scope_unit,b.min_quantity,b.max_quantity,b.valid_from,b.valid_until,b.discount_bp,JSON.stringify(items),b.request_id],true);
  if(r.role!=='owner')fail(403,'Ofertas restritas ao proprietário.');if(!r.rows.length)fail(409,'Oferta duplicada ou preços incompatíveis.');return send({item:r.rows[0]},201);
 }
 const contract=path.match(/^\/v1\/commercial-offers\/([^/]+)\/contract$/);
 if(contract&&uuid.test(contract[1])&&request.method==='POST'){
  const b=await body(request);if(!validContract(b))fail(400,'Confira cliente, quantidade e cupom.');
  const r=await exec('SELECT proposal_id,proposal_code::text,total::text FROM business.create_offer_proposal($1::uuid,$2::uuid,$3::int,$4,$5::uuid)',[contract[1],b.customer_id,b.quantity,b.coupon||'',b.request_id],true);
  if(r.role!=='owner')fail(403,'Contratação restrita ao proprietário.');if(!r.rows.length)fail(409,'Oferta, cupom, cliente ou preço indisponível.');return send({item:r.rows[0]},201);
 }
 const m=path.match(/^\/v1\/commercial-offers\/([^/]+)\/(promotions|revoke)$/);
 if(m&&uuid.test(m[1])&&request.method==='POST'){
  const b=await body(request),promo=m[2]==='promotions';if(!(promo?validPromotion(b):validRevocation(b)))fail(400,'Confira os dados.');
  const r=await exec(promo?'SELECT * FROM business.add_offer_promotion($1::uuid,$2,$3,$4::int,$5::date,$6::date,$7,$8::uuid)':'SELECT * FROM business.revoke_commercial_offer($1::uuid,$2,$3::uuid)',promo?[m[1],b.code,b.kind,b.discount_bp,b.valid_from,b.valid_until,b.reason,b.request_id]:[m[1],b.reason,b.request_id],true);
  if(r.role!=='owner')fail(403,'Ofertas restritas ao proprietário.');if(!r.rows.length)fail(409,'Oferta indisponível ou registro duplicado.');return send({item:r.rows[0]},201);
 }
 return send({error:'Rota não encontrada.'},404);
}
