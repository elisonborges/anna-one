import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {fail} from './model.mjs';
const scope=(sql,o)=>sql`SELECT set_config('anna_auto.organization_id',${o},true)`;
const norm=s=>String(s||'').trim().toLocaleLowerCase('pt-BR');
export const CATALOG_CODE='catalog_part';
export const itemTitle=i=>i.code===CATALOG_CODE?i.catalog?.title:null;
export function fitmentMatches(f,v){return !!f&&!!v&&f.vehicleType===v.vehicleType&&norm(f.brand)===norm(v.brand)&&norm(f.model)===norm(v.model)&&v.modelYear>=f.yearFrom&&v.modelYear<=f.yearTo}
export async function resolveCatalogItems(sql,s,p){
 const selected=p.items.filter(x=>x.code===CATALOG_CODE);
 if(!selected.length)return p.items;
 const o=s.organizationId,u=p.unitId,i=p.intakeId;
 const [,vehicles,parts,refs]=await sql.transaction([scope(sql,o),sql`SELECT v.vehicle_type AS "vehicleType",v.brand,v.model,v.model_year AS "modelYear" FROM anna_auto.pilot_intakes i JOIN anna_auto.pilot_vehicles v ON v.organization_id=i.organization_id AND v.unit_id=i.unit_id AND v.id=i.vehicle_id WHERE i.organization_id=${o}::uuid AND i.unit_id=${u}::uuid AND i.id=${i}::uuid`,sql`SELECT DISTINCT ON(part_id) part_id AS "partId",revision,sku,category,fitment,enabled FROM anna_auto.pilot_part_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid ORDER BY part_id,revision DESC LIMIT 201`,sql`SELECT id,captured_at AS "capturedAt",packet FROM anna_auto.pilot_stock_references WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid ORDER BY captured_at DESC LIMIT 1`]);
 if(vehicles.length!==1||parts.length>200)fail(409,'Entrada ou catálogo não confirmado.');
 const ref=refs[0],byId=new Map(parts.map(x=>[x.partId,x])),stock=new Map((ref?.packet?.products||[]).map(x=>[x.sku,x]));
 return p.items.map(x=>{
  if(x.code!==CATALOG_CODE)return x;
  const a=byId.get(x.partId);if(!a?.enabled||a.revision!==x.partRevision||!fitmentMatches(a.fitment,vehicles[0]))fail(409,'Peça inativa, alterada ou sem compatibilidade cadastrada. Confira o catálogo.');
  const r=stock.get(a.sku);
  return {...x,catalog:{sku:a.sku,title:'Peça fictícia '+a.sku.slice(-4),category:a.category,compatibility:'declared_match_only',availability:'confirm_in_stock',stockReserved:false,reference:r?{id:ref.id,capturedAt:ref.capturedAt,productId:r.productId,priceCents:r.priceCents,stockMillis:r.stockMillis,stockVersion:r.stockVersion,catalogRevision:r.catalogRevision}:null}};
 });
}
export function publicQuoteItems(items){
 return items.map(i=>({code:i.code,qty:i.qty,unitCents:i.unitCents,...(i.code===CATALOG_CODE?{title:i.catalog.title}:{})}));
}
const GENERIC={evaluation:'Avaliação administrativa',service:'Mão de obra (simulação)',part:'Peça fictícia',tire:'Pneu fictício',other:'Outro item fictício'};
export async function commerceHandoff(sql,s,unit,intake){
 if(!isUuid(unit)||!isUuid(intake))fail(400,'Selecione ordem de serviço.');
 const o=s.organizationId;
 const [,r]=await sql.transaction([scope(sql,o),sql`SELECT e.snapshot FROM anna_auto.pilot_workshop_events e JOIN anna_auto.units u ON u.organization_id=e.organization_id AND u.id=e.unit_id WHERE e.organization_id=${o}::uuid AND e.unit_id=${unit}::uuid AND e.intake_id=${intake}::uuid AND NOT u.public_enabled ORDER BY e.revision DESC LIMIT 1`]);
 const q=r[0]?.snapshot?.quote,os=r[0]?.snapshot?.order;
 if(!q||q.status!=='approved'||!os||os.quoteNumber!==q.number||os.status==='canceled')fail(409,'Abra uma OS com orçamento aceito.');
 const materials=q.items.filter(x=>x.code===CATALOG_CODE).map(x=>({sku:x.catalog.sku,title:x.catalog.title,qtyMillis:x.qty*1000,productId:x.catalog.reference?.productId??null,referenceId:x.catalog.reference?.id??null,priceCents:x.unitCents,availability:'confirm_in_stock'}));
 const materialDraft={schema:'anna.auto.materials-draft.v1',source:'anna-auto',organizationId:'anna-one-piloto',unitId:'loja-ficticia',orderCode:os.code,idempotencyKey:'anna-auto:'+intake+':'+q.number+':materials',status:'draft_only',stockReserved:false,stockConsumed:false,items:materials};
 const completed=['ready','delivered'].includes(os.status)&&os.done.every(Boolean),items=[...q.items,...(r[0].snapshot.supplements||[])],totalCents=items.reduce((sum,x)=>sum+x.qty*x.unitCents,0);
 const orderDraft=completed?{schema:'anna.commercial.order-draft.v1',source:'anna-auto',organizationId:'anna-one-piloto',unitId:'loja-ficticia',status:'draft_only',currency:'BRL',paymentStatus:'not_registered',fiscalStatus:'not_issued',idempotencyKey:'anna-auto:'+intake+':'+q.number,items:items.map(x=>({title:itemTitle(x)||GENERIC[x.code],quantityMillis:x.qty*1000,unitPriceCents:x.unitCents})),totalCents}:null;
 const financialDraft=completed?{schema:'anna.auto.financial-draft.v1',source:'anna-auto',organizationId:'anna-one-piloto',unitId:'loja-ficticia',orderCode:os.code,idempotencyKey:'anna-auto:'+intake+':'+q.number,status:'draft_only',currency:'BRL',paymentStatus:'not_registered',fiscalStatus:'not_issued',items:items.map(x=>({code:x.code,title:itemTitle(x)||GENERIC[x.code],quantityMillis:x.qty*1000,unitPriceCents:x.unitCents,sku:x.catalog?.sku??null,productId:x.catalog?.reference?.productId??null,referenceId:x.catalog?.reference?.id??null})),totalCents}:null;
 // Legacy rascunhos remain unchanged for the local fictitious Commerce store.
 // The cross-module review packet carries the actual Portal organization/unit
 // and is deliberately not accepted by the legacy demo receiver's default scope.
 const scopedOrderDraft=orderDraft?{...orderDraft,organizationId:o,unitId:unit}:null;
 return {materialDraft,orderDraft,financialDraft,scopedOrderDraft,canPost:false};
}
