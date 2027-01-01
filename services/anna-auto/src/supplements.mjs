import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {exact,int,fail} from './model.mjs';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const digest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,'0')).join('');
const scope=(sql,o)=>sql`SELECT set_config('anna_auto.organization_id',${o},true)`;
const lock=(sql,o)=>sql`SELECT pg_advisory_xact_lock(hashtext(${o}))`;
const unavailable=()=>fail(404,'Proposta indisponível. Consulte a oficina.');
export async function listSupplements(sql,s,u){
 if(!isUuid(u))fail(400,'Selecione estabelecimento.');
 const o=s.organizationId;
 const [,r]=await sql.transaction([scope(sql,o),sql`SELECT g.id,g.intake_id AS "intakeId",g.code,g.qty,g.unit_cents AS "unitCents",g.base_cents AS "baseCents",g.expires_at AS "expiresAt",g.created_at AS "createdAt",g.decision_source AS "decisionSource",g.decided_at AS "decidedAt",g.completed_at AS "completedAt",
 CASE WHEN g.completed_at IS NOT NULL THEN 'completed' WHEN g.decision IS NOT NULL THEN g.decision WHEN g.expires_at<=clock_timestamp() OR NOT u.active OR u.version<>g.unit_version THEN 'unavailable' ELSE 'pending' END status
 FROM anna_auto.pilot_supplements g JOIN anna_auto.units u ON u.organization_id=g.organization_id AND u.id=g.unit_id WHERE g.organization_id=${o}::uuid AND g.unit_id=${u}::uuid ORDER BY g.created_at,g.id LIMIT 501`]);
 if(r.length>500)fail(409,'Limite de propostas atingido.');return r;
}
export async function proposeSupplement(sql,s,p){
 if(!exact(p,'code,consent,id,intakeId,qty,revision,tokenHash,unitCents,unitId')||p.consent!==true||!isUuid(p.id)||!isUuid(p.intakeId)||!isUuid(p.unitId)||!int(p.revision,1,49)||!['service','evaluation'].includes(p.code)||!int(p.qty,1,100)||!int(p.unitCents,1,1000000)||!hex(p.tokenHash))fail(400,'Confira serviço, quantidade, valor e compartilhamento fictício.');
 const o=s.organizationId,u=p.unitId,i=p.intakeId,id=p.id;
 const [,,w,r]=await sql.transaction([scope(sql,o),lock(sql,o),sql`INSERT INTO anna_auto.pilot_supplements(organization_id,unit_id,intake_id,id,workshop_revision,code,qty,unit_cents,base_cents,token_hash,unit_version,created_by)
 SELECT ${o}::uuid,${u}::uuid,${i}::uuid,${id}::uuid,${p.revision},${p.code},${p.qty},${p.unitCents},(e.snapshot->'quote'->>'totalCents')::int+COALESCE((SELECT sum(g.qty*g.unit_cents) FROM anna_auto.pilot_supplements g WHERE g.organization_id=e.organization_id AND g.unit_id=e.unit_id AND g.intake_id=e.intake_id AND g.completed_at IS NOT NULL),0),${p.tokenHash},u.version,${s.subject}::uuid
 FROM anna_auto.units u JOIN anna_auto.pilot_workshop_events e ON e.organization_id=u.organization_id AND e.unit_id=u.id
 WHERE u.organization_id=${o}::uuid AND u.id=${u}::uuid AND u.active AND NOT u.public_enabled AND e.intake_id=${i}::uuid AND e.revision=${p.revision} AND e.snapshot->'order'->>'status'='working' AND e.snapshot->'quote'->>'status'='approved'
 AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_workshop_events newer WHERE newer.organization_id=e.organization_id AND newer.unit_id=e.unit_id AND newer.intake_id=e.intake_id AND newer.revision>e.revision)
 AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_supplements g WHERE g.organization_id=e.organization_id AND g.unit_id=e.unit_id AND g.intake_id=e.intake_id AND (g.decision IS NULL OR (g.decision='approve' AND g.completed_at IS NULL)))
 AND jsonb_array_length(e.snapshot->'quote'->'items')+(SELECT count(*) FROM anna_auto.pilot_supplements g WHERE g.organization_id=e.organization_id AND g.unit_id=e.unit_id AND g.intake_id=e.intake_id AND g.completed_at IS NOT NULL)<8
 AND (SELECT count(*) FROM anna_auto.pilot_supplements g WHERE g.organization_id=e.organization_id AND g.unit_id=e.unit_id AND g.intake_id=e.intake_id)<8
 AND (SELECT count(*) FROM anna_auto.pilot_supplements g WHERE g.organization_id=e.organization_id AND g.unit_id=e.unit_id)<500
 AND (e.snapshot->'quote'->>'totalCents')::int+COALESCE((SELECT sum(g.qty*g.unit_cents) FROM anna_auto.pilot_supplements g WHERE g.organization_id=e.organization_id AND g.unit_id=e.unit_id AND g.intake_id=e.intake_id AND g.completed_at IS NOT NULL),0)+${p.qty*p.unitCents}<=100000000
 ON CONFLICT DO NOTHING RETURNING id`,
 sql`SELECT id,expires_at AS "expiresAt",(intake_id=${i}::uuid AND workshop_revision=${p.revision} AND code=${p.code} AND qty=${p.qty} AND unit_cents=${p.unitCents} AND token_hash=${p.tokenHash}) same FROM anna_auto.pilot_supplements WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`]);
 if(r.length!==1||!r[0].same)fail(409,'OS alterada, proposta pendente ou limite atingido. Atualize.');
 return {saved:true,id,expiresAt:r[0].expiresAt,replayed:!w.length};
}
export async function actSupplement(sql,s,p){
 if(!exact(p,'action,id,unitId')||!isUuid(p.id)||!isUuid(p.unitId)||!['cancel','complete'].includes(p.action))fail(400,'Confira a proposta.');
 const o=s.organizationId,complete=p.action==='complete';
 const [,,w,r]=await sql.transaction([scope(sql,o),lock(sql,o),complete?sql`UPDATE anna_auto.pilot_supplements g SET completed_at=clock_timestamp(),completed_by=${s.subject}::uuid WHERE organization_id=${o}::uuid AND unit_id=${p.unitId}::uuid AND id=${p.id}::uuid AND decision='approve' AND completed_at IS NULL AND EXISTS(SELECT 1 FROM anna_auto.units u WHERE u.organization_id=g.organization_id AND u.id=g.unit_id AND u.active AND NOT u.public_enabled) AND (SELECT snapshot->'order'->>'status' FROM anna_auto.pilot_workshop_events e WHERE e.organization_id=g.organization_id AND e.unit_id=g.unit_id AND e.intake_id=g.intake_id ORDER BY revision DESC LIMIT 1)='working' RETURNING id`:sql`UPDATE anna_auto.pilot_supplements SET decision='cancel',decision_source='master_cancel',decided_at=clock_timestamp(),decided_by=${s.subject}::uuid WHERE organization_id=${o}::uuid AND unit_id=${p.unitId}::uuid AND id=${p.id}::uuid AND decision IS NULL RETURNING id`,
 sql`SELECT id,(CASE WHEN ${complete} THEN completed_at IS NOT NULL ELSE decision='cancel' END) same FROM anna_auto.pilot_supplements WHERE organization_id=${o}::uuid AND unit_id=${p.unitId}::uuid AND id=${p.id}::uuid`]);
 if(r.length!==1||r[0].same!==true)fail(409,'Proposta não disponível para essa ação.');return {saved:true,id:p.id,replayed:!w.length};
}
export async function viewSupplement(sql,o,p){
 if(!exact(p,'token')||!hex(p.token))unavailable();const h=await digest(p.token);
 const [,r]=await sql.transaction([scope(sql,o),sql`SELECT g.code,g.qty,g.unit_cents AS "unitCents",g.base_cents AS "baseCents",g.expires_at AS "expiresAt",e.snapshot->'order'->>'code' AS protocol FROM anna_auto.pilot_supplements g JOIN anna_auto.units u ON u.organization_id=g.organization_id AND u.id=g.unit_id JOIN anna_auto.pilot_workshop_events e ON e.organization_id=g.organization_id AND e.unit_id=g.unit_id AND e.intake_id=g.intake_id AND e.revision=g.workshop_revision WHERE g.organization_id=${o}::uuid AND g.token_hash=${h} AND g.decision IS NULL AND g.expires_at>clock_timestamp() AND u.active AND NOT u.public_enabled AND u.version=g.unit_version`]);
 if(r.length!==1)unavailable();const {expiresAt,...proposal}=r[0];return {pilot:true,proposal,expiresAt};
}
export async function decideSupplement(sql,o,p){
 if(!exact(p,'decision,token')||!hex(p.token)||!['approve','reject'].includes(p.decision))unavailable();
 const h=await digest(p.token);
 const [,,w,r]=await sql.transaction([scope(sql,o),lock(sql,o),sql`UPDATE anna_auto.pilot_supplements g SET decision=${p.decision},decision_source='private_link',decided_at=clock_timestamp(),decided_by=g.created_by FROM anna_auto.units u WHERE g.organization_id=${o}::uuid AND g.token_hash=${h} AND g.decision IS NULL AND g.expires_at>clock_timestamp() AND u.organization_id=g.organization_id AND u.id=g.unit_id AND u.active AND NOT u.public_enabled AND u.version=g.unit_version AND (SELECT snapshot->'order'->>'status' FROM anna_auto.pilot_workshop_events e WHERE e.organization_id=g.organization_id AND e.unit_id=g.unit_id AND e.intake_id=g.intake_id ORDER BY revision DESC LIMIT 1)='working' RETURNING g.id`,sql`SELECT g.decision FROM anna_auto.pilot_supplements g JOIN anna_auto.units u ON u.organization_id=g.organization_id AND u.id=g.unit_id WHERE g.organization_id=${o}::uuid AND g.token_hash=${h} AND g.expires_at>clock_timestamp() AND u.active AND NOT u.public_enabled AND u.version=g.unit_version`]);
 if(r.length!==1||r[0].decision!==p.decision)unavailable();return {pilot:true,recorded:true,decision:p.decision,replayed:!w.length};
}
