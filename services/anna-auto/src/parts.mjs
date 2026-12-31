import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {exact,int,fail} from './model.mjs';
export const PART_CATEGORIES=['filter','brake','tire','electrical','body','other'];
const sku=x=>typeof x==='string'&&/^AUTO-DEMO-[0-9]{4}$/.test(x);
const scope=(sql,o)=>sql`SELECT set_config('anna_auto.organization_id',${o},true)`,lock=(sql,o)=>sql`SELECT pg_advisory_xact_lock(hashtext(${o}))`;
export function validatePacket(p,clock=()=>new Date()){
 if(!exact(p,'capturedAt,mode,organizationId,products,schema,snapshotId,source,unitId')||p.schema!=='anna.commerce.stock-reference.v1'||p.mode!=='reference_only'||p.source!=='anna-commerce'||p.organizationId!=='anna-one-piloto'||p.unitId!=='loja-ficticia'||!isUuid(p.snapshotId)||typeof p.capturedAt!=='string'||!/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(p.capturedAt))fail(400,'Arquivo de consulta Commerce fictício inválido ou fora da loja.');
 const stamp=Date.parse(p.capturedAt),now=clock().getTime();if(!Number.isFinite(stamp)||new Date(stamp).toISOString()!==p.capturedAt||stamp>now+300000||stamp<now-86400000)fail(400,'Exporte uma consulta recente (até 24h), com horário válido.');
 if(!Array.isArray(p.products)||p.products.length<1||p.products.length>60)fail(400,'Use 1 a 60 peças fictícias.');
 const ids=new Set(),codes=new Set();for(const x of p.products){
 if(!exact(x,'catalogRevision,priceCents,productId,sku,stockMillis,stockVersion,title,unit')||!isUuid(x.productId)||!sku(x.sku)||x.title!=='Peça fictícia '+x.sku.slice(-4)||x.unit!=='un'||!int(x.priceCents,0,100000000)||!int(x.stockMillis,-1000000000,1000000000)||x.stockMillis%1000||!int(x.stockVersion,0,9000000000000)||!int(x.catalogRevision,1,2147483647)||ids.has(x.productId)||codes.has(x.sku))fail(400,'Peça, quantidade, preço ou referência duplicada/fora do formato fictício.');
 ids.add(x.productId);codes.add(x.sku);
 }return p;
}
export async function listParts(sql,s,unit){
 if(!isUuid(unit))fail(400,'Selecione estabelecimento.');
 const o=s.organizationId;
 const [,u,parts,ref]=await sql.transaction([scope(sql,o),sql`SELECT 1 FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${unit}::uuid AND NOT public_enabled`,sql`SELECT DISTINCT ON(part_id) part_id AS "partId",revision,sku,category,fitment,enabled,vehicle_id AS "vehicleId" FROM anna_auto.pilot_part_revisions WHERE organization_id=${o}::uuid AND unit_id=${unit}::uuid ORDER BY part_id,revision DESC LIMIT 201`,sql`SELECT id,captured_at AS "capturedAt",received_at AS "receivedAt",packet FROM anna_auto.pilot_stock_references WHERE organization_id=${o}::uuid AND unit_id=${unit}::uuid ORDER BY captured_at DESC LIMIT 1`]);
 if(!u.length)fail(404,'Estabelecimento indisponível.');if(parts.length>200)fail(409,'Limite do catálogo fictício atingido.');
 return {parts,reference:ref[0]??null};
}
export async function savePart(sql,s,p){
 if(!exact(p,'category,id,partId,revision,sku,unitId,vehicleId,yearFrom,yearTo')||!isUuid(p.id)||!isUuid(p.unitId)||!isUuid(p.vehicleId)||!isUuid(p.partId)||!int(p.revision,0,98)||(!p.revision&&p.partId!==p.id)||!sku(p.sku)||!PART_CATEGORIES.includes(p.category)||!int(p.yearFrom,1900,2100)||!int(p.yearTo,p.yearFrom,2100))fail(400,'Confira código fictício, categoria, veículo e faixa de anos.');
 const o=s.organizationId,u=p.unitId,req=JSON.stringify(p);
 const [,,w,r]=await sql.transaction([scope(sql,o),lock(sql,o),
 sql`INSERT INTO anna_auto.pilot_part_revisions(organization_id,unit_id,part_id,revision,id,sku,category,vehicle_id,fitment,enabled,actor,request)
 SELECT ${o}::uuid,${u}::uuid,${p.partId}::uuid,${p.revision+1},${p.id}::uuid,${p.sku},${p.category},v.id,jsonb_build_object('vehicleType',v.vehicle_type,'brand',v.brand,'model',v.model,'yearFrom',${p.yearFrom}::int,'yearTo',${p.yearTo}::int),COALESCE((SELECT enabled FROM anna_auto.pilot_part_revisions x WHERE x.organization_id=v.organization_id AND x.unit_id=v.unit_id AND x.part_id=${p.partId}::uuid AND x.revision=${p.revision}),true),${s.subject}::uuid,${req}::jsonb
 FROM anna_auto.pilot_vehicles v JOIN anna_auto.units u ON u.organization_id=v.organization_id AND u.id=v.unit_id WHERE v.organization_id=${o}::uuid AND v.unit_id=${u}::uuid AND v.id=${p.vehicleId}::uuid AND u.active AND NOT u.public_enabled AND v.model_year BETWEEN ${p.yearFrom} AND ${p.yearTo}
 AND COALESCE((SELECT max(revision) FROM anna_auto.pilot_part_revisions WHERE organization_id=v.organization_id AND unit_id=v.unit_id AND part_id=${p.partId}::uuid),0)=${p.revision}
 AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_part_revisions x WHERE x.organization_id=v.organization_id AND x.unit_id=v.unit_id AND (x.part_id=${p.partId}::uuid AND x.sku<>${p.sku} OR x.part_id<>${p.partId}::uuid AND x.sku=${p.sku}))
 AND (${p.revision}>0 OR (SELECT count(DISTINCT part_id) FROM anna_auto.pilot_part_revisions x WHERE x.organization_id=v.organization_id AND x.unit_id=v.unit_id)<200)
 ON CONFLICT DO NOTHING RETURNING id`,sql`SELECT id,request=${req}::jsonb same FROM anna_auto.pilot_part_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${p.id}::uuid`]);
 if(r.length!==1||!r[0].same)fail(409,'Código já cadastrado, revisão divergente, ano incompatível ou estabelecimento inativo.');return {saved:true,id:p.id,replayed:!w.length};
}
export async function togglePart(sql,s,p){
 if(!exact(p,'enabled,id,partId,revision,unitId')||!isUuid(p.id)||!isUuid(p.unitId)||!isUuid(p.partId)||!int(p.revision,1,98)||typeof p.enabled!=='boolean')fail(400,'Confira a peça.');
 const o=s.organizationId,u=p.unitId,req=JSON.stringify(p);
 const [,,w,r]=await sql.transaction([scope(sql,o),lock(sql,o),
 sql`INSERT INTO anna_auto.pilot_part_revisions(organization_id,unit_id,part_id,revision,id,sku,category,vehicle_id,fitment,enabled,actor,request)
 SELECT g.organization_id,g.unit_id,g.part_id,g.revision+1,${p.id}::uuid,g.sku,g.category,g.vehicle_id,g.fitment,${p.enabled},${s.subject}::uuid,${req}::jsonb FROM anna_auto.pilot_part_revisions g JOIN anna_auto.units u ON u.organization_id=g.organization_id AND u.id=g.unit_id
 WHERE g.organization_id=${o}::uuid AND g.unit_id=${u}::uuid AND g.part_id=${p.partId}::uuid AND g.revision=${p.revision} AND g.enabled<>${p.enabled} AND u.active AND NOT u.public_enabled AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_part_revisions x WHERE x.organization_id=g.organization_id AND x.unit_id=g.unit_id AND x.part_id=g.part_id AND x.revision>g.revision) ON CONFLICT DO NOTHING RETURNING id`,
 sql`SELECT id,request=${req}::jsonb same FROM anna_auto.pilot_part_revisions WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${p.id}::uuid`]);
 if(!r[0]?.same)fail(409,'Peça desatualizada ou estabelecimento inativo.');return {saved:true,id:p.id,replayed:!w.length};
}
export async function importReference(sql,s,p,clock){
 if(!exact(p,'id,packet,unitId')||!isUuid(p.id)||!isUuid(p.unitId)||p.id!==p.packet?.snapshotId)fail(400,'Selecione o arquivo de referência.');
 const o=s.organizationId,u=p.unitId,packet=JSON.stringify(p.packet);
 // Replays of accepted packets remain idempotent even after expiration.
 const [,seen]=await sql.transaction([scope(sql,o),sql`SELECT id,packet=${packet}::jsonb same FROM anna_auto.pilot_stock_references WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${p.id}::uuid`]);
 if(seen.length){if(!seen[0].same)fail(409,'Identificador de referência já usado.');return {saved:true,id:p.id,replayed:true}}
 const d=validatePacket(p.packet,clock);
 const [,,w,r]=await sql.transaction([scope(sql,o),lock(sql,o),
 sql`INSERT INTO anna_auto.pilot_stock_references(organization_id,unit_id,id,captured_at,packet,actor)
 SELECT ${o}::uuid,${u}::uuid,${p.id}::uuid,${d.capturedAt}::timestamptz,${packet}::jsonb,${s.subject}::uuid
 WHERE EXISTS(SELECT 1 FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND active AND NOT public_enabled)
 AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_stock_references WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND captured_at>=${d.capturedAt}::timestamptz)
 AND (SELECT count(*) FROM anna_auto.pilot_stock_references WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid)<100
 AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_stock_references hist CROSS JOIN LATERAL jsonb_array_elements(hist.packet->'products') oldp CROSS JOIN LATERAL jsonb_array_elements(${packet}::jsonb->'products') newp
 WHERE hist.organization_id=${o}::uuid AND hist.unit_id=${u}::uuid AND ((oldp->>'sku'=newp->>'sku' AND oldp->>'productId'<>newp->>'productId') OR (oldp->>'productId'=newp->>'productId' AND (oldp->>'sku'<>newp->>'sku' OR (oldp->>'catalogRevision')::bigint>(newp->>'catalogRevision')::bigint OR (oldp->>'stockVersion')::bigint>(newp->>'stockVersion')::bigint OR (oldp->>'catalogRevision'=newp->>'catalogRevision' AND oldp->>'priceCents'<>newp->>'priceCents') OR (oldp->>'stockVersion'=newp->>'stockVersion' AND oldp->>'stockMillis'<>newp->>'stockMillis')))))
 ON CONFLICT DO NOTHING RETURNING id`,sql`SELECT id,packet=${packet}::jsonb same FROM anna_auto.pilot_stock_references WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${p.id}::uuid`]);
 if(!r[0]?.same)fail(409,'Consulta antiga, já usada em outra unidade ou estabelecimento inativo.');return {saved:true,id:p.id,replayed:!w.length};
}
