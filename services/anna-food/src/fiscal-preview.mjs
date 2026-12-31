import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {OrderError} from './pilot-orders.mjs';
import {paymentDetail} from './payments.mjs';
const fail=(s,m)=>{throw new OrderError(s,m)},uuid=x=>typeof x==='string'&&isUuid(x);
const scope=(sql,o)=>sql`SELECT set_config('anna_food.organization_id',${o},true)`;
const cents=x=>{if(!Number.isSafeInteger(x)||x<0)fail(503,'Valor de origem não confirmado.');return x};
const code=x=>{if(typeof x!=='string'||!x||x.length>128)fail(503,'Identificação de item inválida.');return x};
const checkedText=x=>{if(typeof x!=='string'||!x||x.length>160)fail(503,'Descrição de origem inválida.');return x};
export function buildFiscalPreview({organizationId,unitId,account,events,orders}){
 if(!uuid(organizationId)||!uuid(unitId)||!account||!uuid(account.id)||!['order','comanda'].includes(account.kind)||!Array.isArray(orders)||!orders.length||orders.length>250||!Array.isArray(events)||events.length>100)fail(409,'Conta concluída não disponível.');
 const total=cents(account.totalCents),received=cents(account.receivedCents),pending=cents(account.pendingCents);if(received+pending!==total||account.simulationState==='canceled')fail(409,'Conciliação divergente.');
 const seen=new Set(),sources=[],items=[];let sum=0;
 for(const o of orders){if(!uuid(o.id)||seen.has(o.id)||o.status!=='delivered'||!Number.isSafeInteger(o.revision)||o.revision<1)fail(409,'Conclua os pedidos antes da preparação fiscal.');seen.add(o.id);
 const q=o.quote,c=o.command;if(!q||!c||q.revision!==o.revision||c.revision!==o.revision||q.channel!==c.channel||!Array.isArray(q.items)||!Array.isArray(c.lines)||q.items.length!==c.lines.length||q.items.length>40||!q.items.length)fail(503,'Composição original do pedido divergente.');
 let subtotal=0;for(let i=0;i<q.items.length;i++){const row=q.items[i],original=c.lines[i];if(row.itemId!==original.itemId||row.quantity!==original.quantity||!Number.isInteger(row.quantity)||row.quantity<1||row.quantity>99||!original.choices||typeof original.choices!=='object'||Array.isArray(original.choices))fail(503,'Item original divergente.');
 const unitPriceCents=cents(row.unitPriceCents),lineCents=cents(row.lineCents);if(unitPriceCents*row.quantity!==lineCents)fail(503,'Preço original divergente.');
 const choices=Object.entries(original.choices).sort(([a],[b])=>a.localeCompare(b)).map(([group,values])=>{if(!Array.isArray(values)||values.length>30)fail(503,'Adicionais inválidos.');return {group:code(group),options:values.map(code).sort()};});
 const extras=Array.isArray(row.extras)?row.extras.map(x=>({id:code(x.id),title:checkedText(x.title),group:checkedText(x.group),extraCents:cents(x.extraCents)})):[];if(extras.length>360||JSON.stringify(extras.map(x=>x.id).sort())!==JSON.stringify(choices.flatMap(x=>x.options).sort()))fail(503,'Adicionais originais divergentes.');items.push({sourceOrderId:o.id,sourceLine:i+1,menuRevision:o.revision,kind:'product',sourceItemId:code(original.itemId),sourceVariantId:code(original.variantId),choices,extras,description:checkedText(row.title)+' · '+checkedText(row.variant)+(extras.length?' · '+extras.map(x=>x.title).join(', '):''),quantity:row.quantity,unitPriceCents,lineCents,commerceProductMapping:null,fiscalTreatment:'review_required'});subtotal+=lineCents;}
 const fee=cents(q.deliveryFeeCents);if(subtotal!==cents(q.subtotalCents)||subtotal+fee!==cents(q.totalCents))fail(503,'Total original divergente.');
 if(fee)items.push({sourceOrderId:o.id,kind:'delivery_fee',menuRevision:o.revision,description:'Taxa de entrega',quantity:1,unitPriceCents:fee,lineCents:fee,commerceProductMapping:null,fiscalTreatment:'review_required'});
 sources.push({id:o.id,code:code(o.code),day:o.day,menuRevision:o.revision,totalCents:q.totalCents});sum+=q.totalCents;
 }
 if(sum!==total||!Number.isSafeInteger(sum)||items.length>1000)fail(409,'Total ou volume divergente. Confira no Commerce.');
 const net=events.reduce((s,e)=>{if(!uuid(e.id)||!['receipt','reversal'].includes(e.kind))fail(503,'Histórico de recebimento inválido.');return s+(e.kind==='receipt'?1:-1)*cents(e.amountCents)},0);if(net!==received)fail(409,'Conciliação modificada. Atualize.');
 const requirements=['commerce_installation_mapping','product_mapping','fiscal_profile_review','fiscal_provider_homologation','master_release'];if(pending)requirements.unshift('simulated_balance_pending');
 return {schema:'anna.food.fiscal-preparation.v1',mode:'simulation_only',organizationId,unitId,account:{id:account.id,kind:account.kind,label:account.label,day:account.day,totalCents:total,simulatedReceivedCents:received,simulatedPendingCents:pending},orders:sources,items,requirements,commercialRelease:false,paymentStatus:'not_registered',fiscalStatus:'not_issued',publicOrders:false};
}
export async function fiscalPreview(sql,s,u,kind,id){
 if(s.role!=='master')fail(403,'Preparação fiscal reservada ao Master.');
 if(!uuid(u)||!uuid(id)||!['order','comanda'].includes(kind))fail(400,'Selecione a conta de teste.');
 const o=s.organizationId,d=await paymentDetail(sql,s,u,kind,id);
 if(kind==='comanda'&&d.account.status!=='closed'||kind==='order'&&d.account.status!=='delivered')fail(409,'Conclua o atendimento antes de conferir.');
 const [,orders]=await sql.transaction([scope(sql,o),sql`SELECT p.id,p.code,p.status,p.menu_revision AS revision,p.service_day::text AS day,p.command,p.quote FROM anna_food.pilot_orders p JOIN anna_food.units u ON u.organization_id=p.organization_id AND u.id=p.unit_id WHERE p.organization_id=${o}::uuid AND p.unit_id=${u}::uuid AND NOT u.public_enabled AND u.slug LIKE 'cozinha-ficticia-%' AND p.status='delivered' AND ((${kind}='order' AND p.id=${id}::uuid AND p.comanda_id IS NULL) OR (${kind}='comanda' AND p.comanda_id=${id}::uuid AND EXISTS(SELECT 1 FROM anna_food.pilot_comandas c WHERE c.organization_id=p.organization_id AND c.unit_id=p.unit_id AND c.id=p.comanda_id AND c.closed_at IS NOT NULL))) ORDER BY p.created_at,p.id LIMIT 251`]);
 return buildFiscalPreview({organizationId:o,unitId:u,account:d.account,events:d.events,orders});
}
