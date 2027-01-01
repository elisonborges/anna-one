import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {exact,fail} from './model.mjs';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const digest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,'0')).join('');
const scope=(sql,o)=>sql`SELECT set_config('anna_auto.organization_id',${o},true)`;
const lock=(sql,o)=>sql`SELECT pg_advisory_xact_lock(hashtext(${o}))`;
const unavailable=()=>fail(404,'Acompanhamento indisponível. Solicite um novo link à oficina.');
export async function listFollowups(sql,s,u){
 if(!isUuid(u))fail(400,'Selecione estabelecimento.');
 const o=s.organizationId;
 const [,rows]=await sql.transaction([scope(sql,o),sql`SELECT g.id,g.intake_id AS "intakeId",g.expires_at AS "expiresAt",
 CASE WHEN g.revoked_at IS NOT NULL THEN 'revoked' WHEN g.expires_at<=clock_timestamp() THEN 'expired' WHEN NOT u.active OR u.public_enabled OR u.version<>g.unit_version THEN 'invalid' ELSE 'active' END status
 FROM anna_auto.pilot_followup_links g JOIN anna_auto.units u ON u.organization_id=g.organization_id AND u.id=g.unit_id WHERE g.organization_id=${o}::uuid AND g.unit_id=${u}::uuid ORDER BY g.created_at DESC LIMIT 501`]);
 if(rows.length>500)fail(409,'Limite de links atingido.');return rows;
}
export async function issueFollowup(sql,s,p){
 if(!exact(p,'consent,id,intakeId,tokenHash,unitId')||p.consent!==true||!isUuid(p.id)||!isUuid(p.intakeId)||!isUuid(p.unitId)||!hex(p.tokenHash))fail(400,'Confira a entrada e confirme o compartilhamento fictício.');
 const o=s.organizationId,u=p.unitId,i=p.intakeId,h=p.tokenHash,id=p.id;
 const [,,w,r]=await sql.transaction([scope(sql,o),lock(sql,o),sql`INSERT INTO anna_auto.pilot_followup_links(organization_id,unit_id,intake_id,id,token_hash,unit_version,created_by)
 SELECT ${o}::uuid,${u}::uuid,${i}::uuid,${id}::uuid,${h},u.version,${s.subject}::uuid FROM anna_auto.units u JOIN anna_auto.pilot_intakes i ON i.organization_id=u.organization_id AND i.unit_id=u.id
 WHERE u.organization_id=${o}::uuid AND u.id=${u}::uuid AND u.active AND NOT u.public_enabled AND i.id=${i}::uuid
 AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_followup_links g WHERE g.organization_id=u.organization_id AND g.unit_id=u.id AND g.intake_id=i.id AND g.unit_version=u.version AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp())
 AND (SELECT count(*) FROM anna_auto.pilot_followup_links g WHERE g.organization_id=u.organization_id AND g.unit_id=u.id)<500 ON CONFLICT DO NOTHING RETURNING id`,
 sql`SELECT id,expires_at AS "expiresAt",(intake_id=${i}::uuid AND token_hash=${h}) same FROM anna_auto.pilot_followup_links WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`]);
 if(r.length!==1||!r[0].same)fail(409,'Entrada indisponível ou link ativo. Revogue o anterior antes de gerar outro.');
 return {saved:true,id,expiresAt:r[0].expiresAt,replayed:!w.length};
}
export async function revokeFollowup(sql,s,p){
 if(!exact(p,'id,unitId')||!isUuid(p.id)||!isUuid(p.unitId))fail(400,'Confira link.');
 const o=s.organizationId;
 const [,,w,r]=await sql.transaction([scope(sql,o),lock(sql,o),sql`UPDATE anna_auto.pilot_followup_links SET revoked_at=clock_timestamp(),revoked_by=${s.subject}::uuid WHERE organization_id=${o}::uuid AND unit_id=${p.unitId}::uuid AND id=${p.id}::uuid AND revoked_at IS NULL RETURNING id`,sql`SELECT id,revoked_at IS NOT NULL revoked FROM anna_auto.pilot_followup_links WHERE organization_id=${o}::uuid AND unit_id=${p.unitId}::uuid AND id=${p.id}::uuid`]);
 if(!r[0]?.revoked)fail(409,'Link não disponível.');return {saved:true,id:p.id,replayed:!w.length};
}
export async function privateFollowup(sql,o,p){
 if(!exact(p,'token')||!hex(p.token))unavailable();
 const h=await digest(p.token);
 const [,r]=await sql.transaction([scope(sql,o),sql`SELECT g.expires_at AS "expiresAt",i.code,COALESCE(e.snapshot->'order'->>'status',CASE e.snapshot->'quote'->>'status' WHEN 'awaiting' THEN 'quote_pending' WHEN 'approved' THEN 'quote_approved' WHEN 'rejected' THEN 'quote_rejected' ELSE 'received' END) status,
 COALESCE(e.snapshot->'order'->>'code',i.code) protocol,COALESCE(e.created_at,i.created_at) AS "updatedAt",CASE WHEN e.snapshot->'order'->>'status' IN('waiting','working') THEN (SELECT f.expected_at FROM anna_auto.pilot_forecasts f WHERE f.organization_id=g.organization_id AND f.unit_id=g.unit_id AND f.intake_id=g.intake_id AND f.workshop_revision>=COALESCE((SELECT max(w.revision) FROM anna_auto.pilot_workshop_events w WHERE w.organization_id=g.organization_id AND w.unit_id=g.unit_id AND w.intake_id=g.intake_id AND w.exception_action='reopen_os'),0) ORDER BY f.revision DESC LIMIT 1) ELSE NULL END AS "expectedAt"
 FROM anna_auto.pilot_followup_links g JOIN anna_auto.units u ON u.organization_id=g.organization_id AND u.id=g.unit_id
 JOIN anna_auto.pilot_intakes i ON i.organization_id=g.organization_id AND i.unit_id=g.unit_id AND i.id=g.intake_id
 LEFT JOIN LATERAL (SELECT snapshot,created_at FROM anna_auto.pilot_workshop_events e WHERE e.organization_id=g.organization_id AND e.unit_id=g.unit_id AND e.intake_id=g.intake_id ORDER BY revision DESC LIMIT 1) e ON true
 WHERE g.organization_id=${o}::uuid AND g.token_hash=${h} AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp() AND u.active AND NOT u.public_enabled AND u.version=g.unit_version`]);
 if(r.length!==1)unavailable();
 const {expiresAt,protocol,status,updatedAt,expectedAt}=r[0];
 if(!/^(AU|OS)-[A-F0-9]{8}$/.test(protocol)||!['received','quote_pending','quote_approved','quote_rejected','waiting','working','ready','delivered','canceled'].includes(status))unavailable();
 return {pilot:true,followup:{protocol,status,updatedAt,...(expectedAt?{expectedAt}:{})},expiresAt};
}
