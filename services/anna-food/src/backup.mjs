import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {validateArchive} from '../../../shared/food-archive.mjs';
import {OrderError} from './pilot-orders.mjs';
// One SQL statement gives a single MVCC snapshot, with explicit projected columns.
// Never return grants, access tokens, actor identifiers or public credentials.
export async function foodBackup(sql,s,u,clock=()=>new Date()){
 if(s.role!=='master'||!isUuid(u))throw new OrderError(400,'Selecione um estabelecimento.');
 const o=s.organizationId;
 const [,rows]=await sql.transaction([sql`SELECT set_config('anna_food.organization_id',${o},true)`,sql`
 WITH scope AS MATERIALIZED(
 SELECT u.organization_id org,u.id unit FROM anna_food.units u JOIN anna_food.menu_revisions m ON m.organization_id=u.organization_id AND m.unit_id=u.id AND m.revision=u.current_revision
 WHERE u.organization_id=${o}::uuid AND u.id=${u}::uuid AND NOT u.public_enabled AND NOT u.active AND u.slug LIKE 'cozinha-ficticia-%' AND m.document->>'name' ILIKE '%fictícia%'),
 units AS (SELECT id,slug,active,public_enabled,current_revision,created_at,updated_at FROM anna_food.units u,scope s WHERE u.organization_id=s.org AND u.id=s.unit),
 menus AS (SELECT revision,document,created_at FROM anna_food.menu_revisions t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY revision LIMIT 1001),
 orders AS (SELECT id,code,menu_revision,service_day,command,quote,status,version,created_at,comanda_id FROM anna_food.pilot_orders t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY id LIMIT 1001),
 events AS (SELECT order_id,version,status,created_at FROM anna_food.pilot_order_events t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY order_id,version LIMIT 1001),
 comandas AS (SELECT id,table_number,opened_at,closed_at FROM anna_food.pilot_comandas t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY id LIMIT 1001),
 splits AS (SELECT comanda_id,revision,mode,total_cents,amounts,created_at FROM anna_food.pilot_account_splits t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY comanda_id,revision LIMIT 1001),
 recipes AS (SELECT revision,menu_revision,document,created_at FROM anna_food.pilot_recipe_revisions t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY revision LIMIT 1001),
 plans AS (SELECT id,recipe_revision,command,projection,created_at,produced_qty,discarded_qty,completed_at FROM anna_food.pilot_production_plans t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY id LIMIT 1001),
 payments AS (SELECT id,order_id,comanda_id,kind,method,amount_cents,reverses_id,created_at FROM anna_food.pilot_payment_events t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY id LIMIT 1001),
 ifood_runs AS (SELECT id,scenario,result,created_at FROM anna_food.pilot_ifood_lab_runs t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY id LIMIT 1001),
 ifood_events AS (SELECT id,run_id,order_id,merchant_id,code,full_code,provider_at,payload_hash,received_at FROM anna_food.pilot_ifood_lab_events t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY id LIMIT 1001),
 table_requests AS (SELECT id,comanda_id,mode,created_at,expires_at,command,quote,submitted_at,rejected_at FROM anna_food.pilot_table_requests t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit AND t.submitted_at IS NOT NULL ORDER BY id LIMIT 1001),
 ingredient_movements AS (SELECT id,ingredient_id,measurement,recipe_revision,kind,delta,counted_qty,plan_id,minimum_qty,created_at FROM anna_food.pilot_ingredient_movements t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY id,ingredient_id LIMIT 1001),
 delivery_assignments AS (SELECT order_id,revision,runner,created_at FROM anna_food.pilot_delivery_assignments t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY order_id,revision LIMIT 1001),
 payload AS (SELECT jsonb_build_object(
 'units',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM units t),
 'menus',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM menus t),
 'orders',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM orders t),
 'events',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM events t),
 'comandas',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM comandas t),
 'splits',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM splits t),
 'recipes',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM recipes t),
 'plans',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM plans t),
 'payments',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM payments t),
 'ifood_runs',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM ifood_runs t),
 'ifood_events',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM ifood_events t),
 'table_requests',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM table_requests t),
 'ingredient_movements',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM ingredient_movements t),
 'delivery_assignments',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM delivery_assignments t)) records),
 checked AS (SELECT records,octet_length(records::text)>3500000 OR EXISTS(SELECT 1 FROM jsonb_each(records) WHERE jsonb_array_length(value)>1000) too_large FROM payload)
 SELECT EXISTS(SELECT 1 FROM scope) found,too_large,CASE WHEN NOT too_large THEN records END records FROM checked`]);
 const r=rows[0];if(!r?.found)throw new OrderError(404,'Selecione uma cozinha fictícia inativa.');if(r.too_large)throw new OrderError(413,'A cópia excede o limite; nenhum registro foi truncado.');
 const p={format:'anna-food-snapshot-v1',organizationId:o,unitId:u,generatedAt:clock().toISOString(),mode:'snapshot_only',publicOrders:false,records:r.records};
 try{return validateArchive(p)}catch{throw new OrderError(409,'A conferência encontrou divergências; nenhuma cópia foi emitida.')}
}
