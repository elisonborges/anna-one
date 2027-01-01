import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {fail} from './model.mjs';
export const enabled=env=>env.PILOT_STAFF_ENABLED==='true'&&env.PILOT_STAFF_OPERATIONS_ENABLED==='true';
const reception=['customer','vehicle','appointment','cancel','intake','inspection-save'];
export function permitted(s,action,p){
 if(!p||p.unitId!==s.unitId)fail(403,'Estabelecimento não autorizado.');
 if(s.role==='owner'&&([...reception,'fleet','workshop','labor','team-save','team-toggle'].includes(action)))return;
 if(s.role==='reception'&&reception.includes(action))return;
 if(s.role==='mechanic'&&action==='labor'&&['start','pause','resume','complete'].includes(p.action)&&isUuid(p.assignmentId))return;
 fail(403,'Operação não liberada para seu perfil.');
}
// Revalidate the exact grant inside EACH transaction after acquiring the same
// organization lock used by Master revocation and all operational writes.
// All delegated functions use scope as their first statement. No unscoped query.
export function guardedSql(sql,s,{assignment=null,draft=null}={}){
 const scoped=(...args)=>sql(...args);
 scoped.transaction=async queries=>{
  const check=sql`SELECT 1/(CASE WHEN EXISTS(
    SELECT 1 FROM anna_auto.pilot_staff_grants g JOIN anna_auto.units u ON u.organization_id=g.organization_id AND u.id=g.unit_id
    WHERE g.organization_id=${s.organizationId}::uuid AND g.unit_id=${s.unitId}::uuid AND g.grant_id=${s.grantId}::uuid AND g.subject_id=${s.subject}::uuid
    AND g.role=${s.role} AND g.professional_id IS NOT DISTINCT FROM ${s.professionalId}::uuid AND g.active AND u.active AND NOT u.public_enabled
    AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_staff_grants n WHERE n.organization_id=g.organization_id AND n.unit_id=g.unit_id AND n.grant_id=g.grant_id AND n.revision>g.revision)
    AND (g.role<>'mechanic' OR EXISTS(SELECT 1 FROM anna_auto.pilot_team_revisions t WHERE t.organization_id=g.organization_id AND t.unit_id=g.unit_id AND t.professional_id=g.professional_id AND t.active AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_team_revisions n WHERE n.organization_id=t.organization_id AND n.unit_id=t.unit_id AND n.professional_id=t.professional_id AND n.revision>t.revision)))
    AND (${assignment}::uuid IS NULL OR EXISTS(SELECT 1 FROM anna_auto.pilot_labor_events l WHERE l.organization_id=g.organization_id AND l.unit_id=g.unit_id AND l.assignment_id=${assignment}::uuid AND l.professional_id=g.professional_id AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_labor_events n WHERE n.organization_id=l.organization_id AND n.unit_id=l.unit_id AND n.assignment_id=l.assignment_id AND n.revision>l.revision)))
    AND (${draft}::uuid IS NULL OR EXISTS(SELECT 1 FROM anna_auto.pilot_workshop_events w WHERE w.organization_id=g.organization_id AND w.unit_id=g.unit_id AND w.intake_id=${draft}::uuid AND w.snapshot->'order'->>'status' IN('ready','delivered') AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_workshop_events n WHERE n.organization_id=w.organization_id AND n.unit_id=w.unit_id AND n.intake_id=w.intake_id AND n.revision>w.revision)))
  ) THEN 1 ELSE 0 END) AS authorized`;
  try{const r=await sql.transaction([queries[0],sql`SELECT pg_advisory_xact_lock(hashtext(${s.organizationId}))`,check,...queries.slice(1)]);return [r[0],...r.slice(3)]}catch(e){if(e?.code==='22012')fail(403,'Vínculo, profissional ou atendimento não autorizado.');throw e;}
 };
 return scoped;
}
export async function operationalData(sql,s){
 const o=s.organizationId,u=s.unitId;const [,,jobs]=await sql.transaction([sql`SELECT set_config('anna_auto.organization_id',${o},true)`,sql`SELECT 1`,sql`
 WITH latest AS (SELECT DISTINCT ON(intake_id) intake_id,revision,snapshot FROM anna_auto.pilot_workshop_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid ORDER BY intake_id,revision DESC),
 labor AS (SELECT DISTINCT ON(assignment_id) assignment_id,intake_id,item_index,professional_id,revision,status,snapshot FROM anna_auto.pilot_labor_events WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid ORDER BY assignment_id,revision DESC)
 SELECT CASE WHEN ${s.role}='mechanic' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('assignmentId',l.assignment_id,'revision',l.revision,'workshopRevision',j.revision,'status',l.status,'title',l.snapshot->>'itemTitle','code',l.snapshot->>'orderCode','orderStatus',j.snapshot->'order'->>'status')),'[]') FROM labor l JOIN latest j USING(intake_id) WHERE l.professional_id=${s.professionalId}::uuid)
 WHEN ${s.role}='cashier' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('intakeId',intake_id,'code',snapshot->'order'->>'code','status',snapshot->'order'->>'status')),'[]') FROM latest WHERE snapshot->'order'->>'status' IN('ready','delivered'))
 ELSE '[]'::jsonb END AS entries`]);
 if(jobs[0].entries.length>1000)fail(409,'Limite de demonstração atingido.');
 return jobs[0].entries;
}
