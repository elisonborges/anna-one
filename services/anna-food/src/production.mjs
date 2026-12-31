import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {OrderError} from './pilot-orders.mjs';
const fail=(s,m)=>{throw new OrderError(s,m)};
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===k;
const uuid=x=>typeof x==='string'&&isUuid(x),integer=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max,key=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(x),name=x=>typeof x==='string'&&x.trim().length>=1&&x.length<=80;
const scope=(sql,o)=>sql`SELECT set_config('anna_food.organization_id',${o},true)`,lock=(sql,o)=>sql`SELECT pg_advisory_xact_lock(hashtext(${o}))`;
const shaKey=(i,v)=>i+'|'+v;
export function validateRecipes(doc,menu){
 if(!exact(doc,'ingredients,recipes')||!Array.isArray(doc.ingredients)||doc.ingredients.length>100||!Array.isArray(doc.recipes)||doc.recipes.length>100)fail(400,'Confira os ingredientes e fichas.');
 const ingredients=new Map(),recipes=new Set();
 for(const x of doc.ingredients){if(!exact(x,'id,name,packageCents,packageQty,unit')||!key(x.id)||ingredients.has(x.id)||!name(x.name)||!['g','ml','un'].includes(x.unit)||!integer(x.packageQty,1,1000000)||!integer(x.packageCents,0,10000000))fail(400,'Ingrediente ou embalagem inválida.');ingredients.set(x.id,x);}
 for(const r of doc.recipes){const item=menu.items.find(x=>x.id===r?.itemId),variant=item?.variants.find(v=>v.id===r?.variantId),k=shaKey(r?.itemId,r?.variantId);if(!exact(r,'components,itemId,variantId')||!item||!variant||recipes.has(k)||!Array.isArray(r.components)||r.components.length<1||r.components.length>30)fail(400,'Ficha inválida ou produto não encontrado.');recipes.add(k);const seen=new Set();for(const c of r.components){if(!exact(c,'ingredientId,qty')||!ingredients.has(c.ingredientId)||seen.has(c.ingredientId)||!integer(c.qty,1,1000000))fail(400,'Confira a quantidade de cada ingrediente.');seen.add(c.ingredientId)}}
 const result=JSON.stringify(doc);if(new TextEncoder().encode(result).length>40000)fail(413,'Fichas excedem o limite.');return structuredClone(doc);
}
const round=(n,d)=>Number((n*2n+d)/(2n*d));
export function projectProduction(doc,menu,p){
 if(!key(p.itemId)||!key(p.variantId)||!integer(p.quantity,1,10000))fail(400,'Confira produto e quantidade planejada.');
 const product=menu.items.find(x=>x.id===p.itemId),v=product?.variants.find(x=>x.id===p.variantId),recipe=doc.recipes.find(x=>x.itemId===p.itemId&&x.variantId===p.variantId);
 if(!product||!v||!recipe)fail(409,'Cadastre a ficha técnica deste tamanho.');
 // Use integer rational arithmetic; round each ingredient only at the batch level.
 const components=recipe.components.map(c=>{const i=doc.ingredients.find(i=>i.id===c.ingredientId);if(!i)fail(409,'Ingrediente indisponível.');
 const qty=c.qty*p.quantity,n=BigInt(qty)*BigInt(i.packageCents),d=BigInt(i.packageQty);return {ingredientId:i.id,name:i.name,unit:i.unit,quantity:qty,perPortion:c.qty,packageQty:i.packageQty,packageCents:i.packageCents,estimatedCents:round(n,d)}});
 const cost=components.reduce((n,c)=>n+c.estimatedCents,0),sales=v.priceCents*p.quantity;if(!Number.isSafeInteger(cost)||cost>10000000000||!Number.isSafeInteger(sales))fail(409,'Quantidade/custo excede limite.');
 return {itemId:p.itemId,variantId:p.variantId,title:product.title,variant:v.title,quantity:p.quantity,components,estimatedCostCents:cost,estimatedRevenueCents:sales,estimatedCostPerPortionCents:Math.round(cost/p.quantity),estimatedMarginCents:sales-cost,stockMovement:false,paymentStatus:'not_registered'};
}
export async function getProduction(sql,s,u){
 if(!uuid(u))fail(400,'Selecione a unidade.');const o=s.organizationId;
 const [,unit,recipes,plans]=await sql.transaction([scope(sql,o),sql`SELECT u.active,u.slug,u.current_revision AS "menuRevision",m.document AS menu FROM anna_food.units u JOIN anna_food.menu_revisions m ON m.organization_id=u.organization_id AND m.unit_id=u.id AND m.revision=u.current_revision WHERE u.organization_id=${o}::uuid AND u.id=${u}::uuid AND NOT u.public_enabled AND u.slug LIKE 'cozinha-ficticia-%' AND m.document->>'name' ILIKE '%fictícia%'`,sql`SELECT revision,menu_revision AS "menuRevision",document FROM anna_food.pilot_recipe_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid ORDER BY revision DESC LIMIT 1`,sql`SELECT id,recipe_revision AS "recipeRevision",projection,created_at AS "createdAt",completed_at AS "completedAt",produced_qty AS "producedQty",discarded_qty AS "discardedQty" FROM anna_food.pilot_production_plans WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid ORDER BY created_at DESC LIMIT 100`]);
 if(!unit[0])fail(404,'Unidade fictícia indisponível.');
 const u0=unit[0];return {active:u0.active,menuRevision:u0.menuRevision,menuItems:u0.menu.items.map(x=>({id:x.id,title:x.title,variants:x.variants})),recipe:recipes[0]||{revision:0,menuRevision:u0.menuRevision,document:{ingredients:[],recipes:[]}},plans,publicOrders:false,stockMovement:false};
}
export async function saveRecipes(sql,s,p){
 if(!exact(p,'document,menuRevision,revision,unitId')||!uuid(p.unitId)||!integer(p.revision,0,2147483645)||!integer(p.menuRevision,1,2147483646))fail(400,'Confira revisão e unidade.');
 const o=s.organizationId,u=p.unitId,current=await getProduction(sql,s,u);if(!current.active||current.menuRevision!==p.menuRevision||current.recipe.revision!==p.revision)fail(409,'Ative a unidade ou atualize as fichas.');
 const menu={items:current.menuItems},doc=JSON.stringify(validateRecipes(p.document,menu));
 const [,,r]=await sql.transaction([scope(sql,o),lock(sql,o),sql`INSERT INTO anna_food.pilot_recipe_revisions(organization_id,unit_id,revision,menu_revision,document,created_by) SELECT ${o}::uuid,${u}::uuid,${p.revision+1},${p.menuRevision},${doc}::jsonb,${s.subject}::uuid WHERE EXISTS(SELECT 1 FROM anna_food.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND active AND NOT public_enabled AND slug LIKE 'cozinha-ficticia-%' AND current_revision=${p.menuRevision}) AND coalesce((SELECT max(revision) FROM anna_food.pilot_recipe_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid),0)=${p.revision} ON CONFLICT DO NOTHING RETURNING revision`]);
 if(!r[0])fail(409,'Fichas modificadas. Atualize.');return {revision:r[0].revision,saved:true};
}
export async function planProduction(sql,s,p){
 if(!exact(p,'id,itemId,quantity,revision,unitId,variantId')||!uuid(p.unitId)||!uuid(p.id)||!integer(p.revision,1,2147483646))fail(400,'Confira planejamento.');
 const o=s.organizationId,u=p.unitId,id=p.id,cmd=JSON.stringify(p);
 const [,old]=await sql.transaction([scope(sql,o),sql`SELECT projection,command=${cmd}::jsonb AS matches FROM anna_food.pilot_production_plans WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`]);
 if(old.length){if(!old[0].matches)fail(409,'Identificador já utilizado.');return {id,projection:old[0].projection,replayed:true};}
 const current=await getProduction(sql,s,u);if(!current.active||current.recipe.revision!==p.revision||current.recipe.menuRevision!==current.menuRevision)fail(409,'Atualize as fichas para o cardápio vigente.');
 const projection=projectProduction(current.recipe.document,{items:current.menuItems},p),serialized=JSON.stringify(projection);
 const [,,r]=await sql.transaction([scope(sql,o),lock(sql,o),sql`INSERT INTO anna_food.pilot_production_plans(organization_id,unit_id,id,recipe_revision,command,projection,created_by) SELECT ${o}::uuid,${u}::uuid,${id}::uuid,${p.revision},${cmd}::jsonb,${serialized}::jsonb,${s.subject}::uuid WHERE EXISTS(SELECT 1 FROM anna_food.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND active AND NOT public_enabled AND current_revision=${current.menuRevision} AND slug LIKE 'cozinha-ficticia-%') AND (SELECT max(revision) FROM anna_food.pilot_recipe_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid)=${p.revision} AND (SELECT count(*) FROM anna_food.pilot_production_plans WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND created_at>=clock_timestamp()-interval '1 day')<100 ON CONFLICT DO NOTHING RETURNING id`]);if(!r.length)fail(409,'Planejamento não confirmado. Atualize.');return {id,projection,replayed:false};
}
export async function completeProduction(sql,s,p){
 if(!exact(p,'discardedQty,id,producedQty,unitId')||!uuid(p.id)||!uuid(p.unitId)||!integer(p.producedQty,0,10000)||!integer(p.discardedQty,0,p.producedQty))fail(400,'Confira quantidade produzida e descartada.');
 const o=s.organizationId,u=p.unitId,id=p.id;
 const [,,out]=await sql.transaction([scope(sql,o),lock(sql,o),sql`UPDATE anna_food.pilot_production_plans SET produced_qty=${p.producedQty},discarded_qty=${p.discardedQty},completed_by=${s.subject}::uuid,completed_at=clock_timestamp() WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid AND completed_at IS NULL RETURNING id`]);
 const [,r]=await sql.transaction([scope(sql,o),sql`SELECT produced_qty AS "producedQty",discarded_qty AS "discardedQty",completed_at AS "completedAt" FROM anna_food.pilot_production_plans WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`]);if(!r[0]?.completedAt||r[0].producedQty!==p.producedQty||r[0].discardedQty!==p.discardedQty)fail(409,'Produção já concluída com valores diferentes.');return {completed:true,replayed:!out.length,stockMovement:false,...r[0]};
}

// Daily operational projection: actual produced/discarded quantities, cost from the immutable recipe snapshot.
const dayValid=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
export function dailyTotals(planned,completed,delivery){
 const total= {plannedLots:planned.length,plannedPortions:0,plannedCostCents:0,finishedLots:completed.length,producedPortions:0,discardedPortions:0,availablePortions:0,productionCostCents:0,wasteCostCents:0,deliveredOrders:Number(delivery.count||0),deliveredOrderCents:Number(delivery.total||0)};
 for(const p of planned){total.plannedPortions+=p.projection.quantity;total.plannedCostCents+=p.projection.estimatedCostCents}
 for(const p of completed){const n=p.producedQty,d=p.discardedQty;total.producedPortions+=n;total.discardedPortions+=d;total.availablePortions+=n-d;for(const i of p.projection.components){const q=BigInt(i.perPortion)*BigInt(i.packageCents),den=BigInt(i.packageQty);total.productionCostCents+=round(q*BigInt(n),den);total.wasteCostCents+=round(q*BigInt(d),den);}}
 if(Object.values(total).some(v=>!Number.isSafeInteger(v)||v<0))fail(409,'Totais excedem os limites da prévia.');
 total.wasteRateBasisPoints=total.producedPortions?Math.round(total.discardedPortions*10000/total.producedPortions):0;return {...total,stockMovement:false,paymentStatus:'not_registered'};
}
export async function productionIndicators(sql,s,u,day){
 if(!uuid(u)||!dayValid(day))fail(400,'Selecione a unidade e uma data válida.');
 const o=s.organizationId;
 const [,unit,planned,completed,orders]=await sql.transaction([scope(sql,o),
 sql`SELECT u.id FROM anna_food.units u JOIN anna_food.menu_revisions m ON m.organization_id=u.organization_id AND m.unit_id=u.id AND m.revision=u.current_revision WHERE u.organization_id=${o}::uuid AND u.id=${u}::uuid AND NOT u.public_enabled AND u.slug LIKE 'cozinha-ficticia-%' AND m.document->>'name' ILIKE '%fictícia%'`,
 sql`SELECT projection FROM anna_food.pilot_production_plans WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND created_at>=(${day}::date::timestamp AT TIME ZONE 'America/Fortaleza') AND created_at<((${day}::date+1)::timestamp AT TIME ZONE 'America/Fortaleza') LIMIT 501`,
 sql`SELECT projection,produced_qty AS "producedQty",discarded_qty AS "discardedQty" FROM anna_food.pilot_production_plans WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND completed_at>=(${day}::date::timestamp AT TIME ZONE 'America/Fortaleza') AND completed_at<((${day}::date+1)::timestamp AT TIME ZONE 'America/Fortaleza') LIMIT 501`,
 sql`SELECT count(*)::int AS count,coalesce(sum((quote->>'totalCents')::bigint),0) AS total FROM anna_food.pilot_orders WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND service_day=${day}::date AND status='delivered'`]);
 if(!unit[0])fail(404,'Unidade fictícia indisponível.');if(planned.length>500||completed.length>500)fail(409,'Volume diário acima do limite da prévia. Nenhum total parcial exibido.');
 return {day,timezone:'America/Fortaleza',indicator:dailyTotals(planned,completed,orders[0]),publicOrders:false};
}
