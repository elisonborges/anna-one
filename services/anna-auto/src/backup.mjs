import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {validateArchive} from '../../../shared/commercial-core/auto-archive.mjs';
import {fail} from './model.mjs';
// One statement captures a consistent, bounded snapshot. No identity, credential, token digest or replay request escapes.
export async function autoBackup(sql,s,u,clock=()=>new Date()){
 if(!isUuid(u))fail(400,'Selecione estabelecimento.');
 const o=s.organizationId;
 const [,rows]=await sql.transaction([sql`SELECT set_config('anna_auto.organization_id',${o},true)`,sql`
 WITH scope AS MATERIALIZED(SELECT organization_id org,id unit FROM anna_auto.units WHERE organization_id=${o}::uuid AND id=${u}::uuid AND NOT active AND NOT public_enabled AND name ILIKE '%fictícia%'),
 units AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'actor'-'created_by'-'request'-'token_hash' AS item FROM anna_auto.units t,scope s WHERE t.organization_id=s.org AND t.id=s.unit ORDER BY 1 LIMIT 1001),
 showcase_contacts AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'actor' AS item FROM anna_auto.pilot_showcase_contacts t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 unit_events AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'actor'-'created_by'-'request'-'token_hash' AS item FROM anna_auto.unit_events t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 customers AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'actor'-'created_by'-'request'-'token_hash' AS item FROM anna_auto.pilot_customers t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 fleets AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'actor'-'created_by'-'request'-'token_hash' AS item FROM anna_auto.pilot_fleets t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 vehicles AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'actor'-'created_by'-'request'-'token_hash' AS item FROM anna_auto.pilot_vehicles t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 appointments AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'actor'-'created_by'-'request'-'token_hash' AS item FROM anna_auto.pilot_appointments t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 appointment_events AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'actor'-'created_by'-'request'-'token_hash' AS item FROM anna_auto.pilot_appointment_events t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 intakes AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'actor'-'created_by'-'request'-'token_hash' AS item FROM anna_auto.pilot_intakes t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 workshop AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'actor'-'created_by'-'request'-'token_hash' AS item FROM anna_auto.pilot_workshop_events t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 bookings AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'token_hash'-'created_by'-'revoked_by'-'decided_by' AS item FROM anna_auto.pilot_booking_requests t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 preventive AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'actor'-'request' AS item FROM anna_auto.pilot_preventive_revisions t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 profit_estimates AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'actor'-'request' AS item FROM anna_auto.pilot_profit_estimates t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 forecasts AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'actor'-'request' AS item FROM anna_auto.pilot_forecasts t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 inspections AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'created_by' AS item FROM anna_auto.pilot_inspections t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 supplements AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'created_by'-'decided_by'-'completed_by'-'token_hash' AS item FROM anna_auto.pilot_supplements t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 quote_links AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'actor'-'created_by'-'request'-'token_hash' AS item FROM anna_auto.pilot_quote_links t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 parts AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'actor'-'created_by'-'request'-'token_hash' AS item FROM anna_auto.pilot_part_revisions t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 stock_refs AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'actor'-'created_by'-'request'-'token_hash' AS item FROM anna_auto.pilot_stock_references t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 aftercare AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'actor'-'created_by'-'request'-'token_hash' AS item FROM anna_auto.pilot_aftercare_events t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 team AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'actor'-'created_by'-'request'-'token_hash' AS item FROM anna_auto.pilot_team_revisions t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 labor AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'actor'-'created_by'-'request'-'token_hash' AS item FROM anna_auto.pilot_labor_events t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 contracts AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'actor'-'created_by'-'request'-'token_hash' AS item FROM anna_auto.pilot_contract_revisions t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 contract_services AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'actor'-'created_by'-'request'-'token_hash' AS item FROM anna_auto.pilot_contract_services t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 institutional AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'actor'-'created_by'-'request'-'token_hash' AS item FROM anna_auto.pilot_institutional_revisions t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 billing AS (SELECT to_jsonb(t)-'organization_id'-'unit_id'-'actor'-'created_by'-'request'-'token_hash' AS item FROM anna_auto.pilot_billing_revisions t,scope s WHERE t.organization_id=s.org AND t.unit_id=s.unit ORDER BY 1 LIMIT 1001),
 payload AS (SELECT jsonb_build_object(
 'units',(SELECT coalesce(jsonb_agg(item),'[]') FROM units),
 'showcase_contacts',(SELECT coalesce(jsonb_agg(item),'[]') FROM showcase_contacts),
 'unit_events',(SELECT coalesce(jsonb_agg(item),'[]') FROM unit_events),
 'customers',(SELECT coalesce(jsonb_agg(item),'[]') FROM customers),
 'fleets',(SELECT coalesce(jsonb_agg(item),'[]') FROM fleets),
 'vehicles',(SELECT coalesce(jsonb_agg(item),'[]') FROM vehicles),
 'appointments',(SELECT coalesce(jsonb_agg(item),'[]') FROM appointments),
 'appointment_events',(SELECT coalesce(jsonb_agg(item),'[]') FROM appointment_events),
 'intakes',(SELECT coalesce(jsonb_agg(item),'[]') FROM intakes),
 'workshop',(SELECT coalesce(jsonb_agg(item),'[]') FROM workshop),
 'bookings',(SELECT coalesce(jsonb_agg(item),'[]') FROM bookings),
 'preventive',(SELECT coalesce(jsonb_agg(item),'[]') FROM preventive),
 'profit_estimates',(SELECT coalesce(jsonb_agg(item),'[]') FROM profit_estimates),
 'forecasts',(SELECT coalesce(jsonb_agg(item),'[]') FROM forecasts),
 'inspections',(SELECT coalesce(jsonb_agg(item),'[]') FROM inspections),
 'supplements',(SELECT coalesce(jsonb_agg(item),'[]') FROM supplements),
 'quote_links',(SELECT coalesce(jsonb_agg(item),'[]') FROM quote_links),
 'parts',(SELECT coalesce(jsonb_agg(item),'[]') FROM parts),
 'stock_refs',(SELECT coalesce(jsonb_agg(item),'[]') FROM stock_refs),
 'aftercare',(SELECT coalesce(jsonb_agg(item),'[]') FROM aftercare),
 'team',(SELECT coalesce(jsonb_agg(item),'[]') FROM team),
 'labor',(SELECT coalesce(jsonb_agg(item),'[]') FROM labor),
 'contracts',(SELECT coalesce(jsonb_agg(item),'[]') FROM contracts),
 'contract_services',(SELECT coalesce(jsonb_agg(item),'[]') FROM contract_services),
 'institutional',(SELECT coalesce(jsonb_agg(item),'[]') FROM institutional),
 'billing',(SELECT coalesce(jsonb_agg(item),'[]') FROM billing)) records),
 checked AS (SELECT records,octet_length(records::text)>3500000 OR EXISTS(SELECT 1 FROM jsonb_each(records) WHERE jsonb_array_length(value)>1000) too_large FROM payload)
 SELECT EXISTS(SELECT 1 FROM scope) found,too_large,CASE WHEN NOT too_large THEN records END records FROM checked`]);
 const r=rows[0];if(!r?.found)fail(409,'Inative o estabelecimento fictício antes de gerar a cópia.');
 if(r.too_large)fail(413,'A cópia excede o limite; nenhum registro foi truncado.');
 try{return validateArchive({format:'anna-auto-snapshot-v1',organizationId:o,unitId:u,generatedAt:clock().toISOString(),mode:'read_only_archive',publicAccess:false,records:r.records})}catch{fail(409,'Conferência do histórico encontrou divergências; nenhuma cópia foi emitida.')}
}

