import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {exact,int,fail} from './model.mjs';
import {publicQuoteItems} from './materials.mjs';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const digest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,'0')).join('');
const scope=(sql,o)=>sql`SELECT set_config('anna_auto.organization_id',${o},true)`;
const lock=(sql,o)=>sql`SELECT pg_advisory_xact_lock(hashtext(${o}))`;
const unavailable=()=>fail(404,'Link indisponível. Solicite um novo orçamento à oficina.');
export async function listQuoteLinks(sql,s,unit){
 const o=s.organizationId;
 const [,r]=await sql.transaction([scope(sql,o),sql`SELECT g.id,g.intake_id AS "intakeId",g.revision,g.expires_at AS "expiresAt",
 CASE WHEN g.consumed_at IS NOT NULL THEN 'consumed' WHEN g.revoked_at IS NOT NULL THEN 'revoked' WHEN g.expires_at<=clock_timestamp() THEN 'expired'
 WHEN NOT u.active OR u.version<>g.unit_version OR g.revision<>(SELECT max(e.revision) FROM anna_auto.pilot_workshop_events e WHERE e.organization_id=g.organization_id AND e.unit_id=g.unit_id AND e.intake_id=g.intake_id) THEN 'invalid' ELSE 'active' END AS status,g.decision
 FROM anna_auto.pilot_quote_links g JOIN anna_auto.units u ON u.organization_id=g.organization_id AND u.id=g.unit_id WHERE g.organization_id=${o}::uuid AND g.unit_id=${unit}::uuid ORDER BY g.created_at DESC LIMIT 501`]);
 if(r.length>500)fail(409,'Limite de links fictícios atingido.');return r;
}
export async function issueQuoteLink(sql,s,p){
 if(!exact(p,'id,intakeId,revision,tokenHash,unitId')||!isUuid(p.id)||!isUuid(p.intakeId)||!isUuid(p.unitId)||!int(p.revision,1,49)||!hex(p.tokenHash))fail(400,'Confira a revisão e o link.');
 const o=s.organizationId,u=p.unitId,i=p.intakeId,h=p.tokenHash,id=p.id,rev=p.revision;
 const [,,written,read]=await sql.transaction([scope(sql,o),lock(sql,o),
 sql`INSERT INTO anna_auto.pilot_quote_links(organization_id,unit_id,intake_id,revision,id,token_hash,unit_version,created_by)
 SELECT ${o}::uuid,${u}::uuid,${i}::uuid,${rev},${id}::uuid,${h},u.version,${s.subject}::uuid
 FROM anna_auto.units u JOIN anna_auto.pilot_workshop_events e ON e.organization_id=u.organization_id AND e.unit_id=u.id
 WHERE u.organization_id=${o}::uuid AND u.id=${u}::uuid AND u.active AND NOT u.public_enabled AND e.intake_id=${i}::uuid AND e.revision=${rev} AND e.action='quote' AND e.snapshot->'quote'->>'status'='awaiting'
 AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_workshop_events newer WHERE newer.organization_id=e.organization_id AND newer.unit_id=e.unit_id AND newer.intake_id=e.intake_id AND newer.revision>e.revision)
 AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_quote_links g WHERE g.organization_id=e.organization_id AND g.unit_id=e.unit_id AND g.intake_id=e.intake_id AND g.revision=e.revision AND g.unit_version=u.version AND g.revoked_at IS NULL AND g.consumed_at IS NULL AND g.expires_at>clock_timestamp())
 AND (SELECT count(*) FROM anna_auto.pilot_quote_links g WHERE g.organization_id=u.organization_id AND g.unit_id=u.id)<500
 ON CONFLICT DO NOTHING RETURNING id`,
 sql`SELECT id,expires_at AS "expiresAt",(intake_id=${i}::uuid AND revision=${rev} AND token_hash=${h}) same FROM anna_auto.pilot_quote_links WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`]);
 if(read.length!==1||!read[0].same)fail(409,'Orçamento alterado ou link ativo. Atualize e revogue o anterior se necessário.');
 return {saved:true,id,expiresAt:read[0].expiresAt,replayed:!written.length};
}
export async function revokeQuoteLink(sql,s,p){
 if(!exact(p,'id,unitId')||!isUuid(p.id)||!isUuid(p.unitId))fail(400,'Confira link.');
 const o=s.organizationId;
 const [,,w,r]=await sql.transaction([scope(sql,o),lock(sql,o),sql`UPDATE anna_auto.pilot_quote_links SET revoked_at=clock_timestamp() WHERE organization_id=${o}::uuid AND unit_id=${p.unitId}::uuid AND id=${p.id}::uuid AND revoked_at IS NULL AND consumed_at IS NULL RETURNING id`,sql`SELECT id,revoked_at IS NOT NULL revoked FROM anna_auto.pilot_quote_links WHERE organization_id=${o}::uuid AND unit_id=${p.unitId}::uuid AND id=${p.id}::uuid`]);
 if(!r[0]?.revoked)fail(409,'Link não disponível para revogação.');return {saved:true,id:p.id,replayed:!w.length};
}
export async function privateQuoteView(sql,o,p){
 if(!exact(p,'token')||!hex(p.token))unavailable();
 const h=await digest(p.token);
 const [,r]=await sql.transaction([scope(sql,o),sql`SELECT g.expires_at AS "expiresAt",e.snapshot->'quote' AS quote FROM anna_auto.pilot_quote_links g JOIN anna_auto.units u ON u.organization_id=g.organization_id AND u.id=g.unit_id JOIN anna_auto.pilot_workshop_events e ON e.organization_id=g.organization_id AND e.unit_id=g.unit_id AND e.intake_id=g.intake_id AND e.revision=g.revision
 WHERE g.organization_id=${o}::uuid AND g.token_hash=${h} AND g.revoked_at IS NULL AND g.consumed_at IS NULL AND g.expires_at>clock_timestamp() AND u.active AND NOT u.public_enabled AND u.version=g.unit_version AND e.action='quote' AND e.snapshot->'quote'->>'status'='awaiting' AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_workshop_events newer WHERE newer.organization_id=e.organization_id AND newer.unit_id=e.unit_id AND newer.intake_id=e.intake_id AND newer.revision>e.revision)`]);
 if(r.length!==1)unavailable();
 const {quote,expiresAt}=r[0];return {pilot:true,quote:{number:quote.number,items:publicQuoteItems(quote.items),totalCents:quote.totalCents},expiresAt};
}
export async function privateQuoteDecision(sql,o,p){
 if(!exact(p,'decision,token')||!hex(p.token)||!['approve','reject'].includes(p.decision))unavailable();
 const h=await digest(p.token),decision=p.decision,status=decision==='approve'?'approved':'rejected',id=crypto.randomUUID();
 // Public caller has only the one capability. Audit actor is the issuer, not a claimed customer identity.
 const [,,w,r]=await sql.transaction([scope(sql,o),lock(sql,o),sql`
 WITH eligible AS (
 SELECT g.*,e.snapshot FROM anna_auto.pilot_quote_links g JOIN anna_auto.units u ON u.organization_id=g.organization_id AND u.id=g.unit_id JOIN anna_auto.pilot_workshop_events e ON e.organization_id=g.organization_id AND e.unit_id=g.unit_id AND e.intake_id=g.intake_id AND e.revision=g.revision
 WHERE g.organization_id=${o}::uuid AND g.token_hash=${h} AND g.revoked_at IS NULL AND g.consumed_at IS NULL AND g.expires_at>clock_timestamp() AND u.active AND NOT u.public_enabled AND u.version=g.unit_version AND e.action='quote' AND e.snapshot->'quote'->>'status'='awaiting' AND g.revision<50
 AND (SELECT count(*) FROM anna_auto.pilot_workshop_events x WHERE x.organization_id=g.organization_id AND x.unit_id=g.unit_id)<1000
 AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_workshop_events newer WHERE newer.organization_id=e.organization_id AND newer.unit_id=e.unit_id AND newer.intake_id=e.intake_id AND newer.revision>e.revision)),
 ins AS (
 INSERT INTO anna_auto.pilot_workshop_events(organization_id,unit_id,intake_id,revision,id,action,request,snapshot,actor)
 SELECT organization_id,unit_id,intake_id,revision+1,${id}::uuid,${decision},jsonb_build_object('action',${decision}::text,'grantId',eligible.id,'revision',revision,'source','private_link_pilot'),jsonb_set(jsonb_set(snapshot,'{quote,status}',to_jsonb(${status}::text)),'{quote,decision}',to_jsonb('private_link_pilot'::text)),created_by FROM eligible
 ON CONFLICT DO NOTHING RETURNING organization_id,unit_id,intake_id,revision,id)
 UPDATE anna_auto.pilot_quote_links g SET consumed_at=clock_timestamp(),decision=${decision},decision_event_id=ins.id FROM ins WHERE g.organization_id=ins.organization_id AND g.unit_id=ins.unit_id AND g.intake_id=ins.intake_id AND g.revision+1=ins.revision AND g.token_hash=${h} RETURNING g.id`,
 sql`SELECT g.decision FROM anna_auto.pilot_quote_links g JOIN anna_auto.units u ON u.organization_id=g.organization_id AND u.id=g.unit_id WHERE g.organization_id=${o}::uuid AND g.token_hash=${h} AND g.consumed_at IS NOT NULL AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp() AND u.active AND NOT u.public_enabled AND u.version=g.unit_version`]);
 if(r.length!==1||r[0].decision!==decision)unavailable();
 return {pilot:true,recorded:true,decision,replayed:!w.length};
}
