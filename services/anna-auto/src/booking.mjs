import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {exact,fail,dateValid,int,CATEGORIES} from './model.mjs';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const digest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,'0')).join('');
const scope=(sql,o)=>sql`SELECT set_config('anna_auto.organization_id',${o},true)`;
const lock=(sql,o)=>sql`SELECT pg_advisory_xact_lock(hashtext(${o}))`;
const unavailable=()=>fail(404,'Link indisponível. Solicite um novo à oficina.');
const statusCheck=(p,keys)=>exact(p,keys)&&isUuid(p.id)&&isUuid(p.unitId);
export async function listBookings(sql,s,u){
 if(!isUuid(u))fail(400,'Selecione estabelecimento.');
 const o=s.organizationId;
 const [,rows]=await sql.transaction([scope(sql,o),sql`SELECT g.id,g.vehicle_id AS "vehicleId",g.service_day::text AS "day",g.start_minute start,g.category,g.requested_at AS "requestedAt",g.expires_at AS "expiresAt",g.appointment_id AS "appointmentId",g.revoked_at IS NOT NULL AS "linkRevoked",
 CASE WHEN g.decision IS NOT NULL THEN g.decision WHEN g.revoked_at IS NOT NULL THEN 'revoked' WHEN NOT u.active OR u.public_enabled OR u.version<>g.unit_version THEN 'invalid' WHEN g.requested_at IS NOT NULL THEN 'pending' WHEN g.expires_at<=clock_timestamp() THEN 'expired' ELSE 'active' END status
 FROM anna_auto.pilot_booking_requests g JOIN anna_auto.units u ON u.organization_id=g.organization_id AND u.id=g.unit_id WHERE g.organization_id=${o}::uuid AND g.unit_id=${u}::uuid ORDER BY g.created_at DESC LIMIT 501`]);
 if(rows.length>500)fail(409,'Limite de solicitações atingido.');return rows;
}
export async function issueBooking(sql,s,p){
 if(!statusCheck(p,'consent,id,tokenHash,unitId,vehicleId')||p.consent!==true||!isUuid(p.vehicleId)||!hex(p.tokenHash))fail(400,'Selecione veículo e confirme a demonstração fictícia.');
 const o=s.organizationId,u=p.unitId,i=p.vehicleId,id=p.id,h=p.tokenHash;
 const [,,w,r]=await sql.transaction([scope(sql,o),lock(sql,o),sql`INSERT INTO anna_auto.pilot_booking_requests(organization_id,unit_id,id,vehicle_id,token_hash,unit_version,created_by)
 SELECT ${o}::uuid,${u}::uuid,${id}::uuid,${i}::uuid,${h},u.version,${s.subject}::uuid FROM anna_auto.units u JOIN anna_auto.pilot_vehicles v ON v.organization_id=u.organization_id AND v.unit_id=u.id
 WHERE u.organization_id=${o}::uuid AND u.id=${u}::uuid AND u.active AND NOT u.public_enabled AND v.id=${i}::uuid
 AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_booking_requests g WHERE g.organization_id=u.organization_id AND g.unit_id=u.id AND g.vehicle_id=v.id AND g.unit_version=u.version AND g.revoked_at IS NULL AND g.decision IS NULL AND (g.requested_at IS NOT NULL OR g.expires_at>clock_timestamp()))
 AND (SELECT count(*) FROM anna_auto.pilot_booking_requests g WHERE g.organization_id=u.organization_id AND g.unit_id=u.id)<500 ON CONFLICT DO NOTHING RETURNING id`,
 sql`SELECT id,expires_at AS "expiresAt",(vehicle_id=${i}::uuid AND token_hash=${h}) same FROM anna_auto.pilot_booking_requests WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`]);
 if(r.length!==1||!r[0].same)fail(409,'Veículo indisponível ou já possui link/solicitação ativa.');
 return {saved:true,id,expiresAt:r[0].expiresAt,replayed:!w.length};
}
export async function revokeBooking(sql,s,p){
 if(!statusCheck(p,'id,unitId'))fail(400,'Confira link.');
 const o=s.organizationId;
 const [,,w,r]=await sql.transaction([scope(sql,o),lock(sql,o),sql`UPDATE anna_auto.pilot_booking_requests SET revoked_at=clock_timestamp(),revoked_by=${s.subject}::uuid WHERE organization_id=${o}::uuid AND unit_id=${p.unitId}::uuid AND id=${p.id}::uuid AND revoked_at IS NULL RETURNING id`,sql`SELECT id,revoked_at IS NOT NULL revoked FROM anna_auto.pilot_booking_requests WHERE organization_id=${o}::uuid AND unit_id=${p.unitId}::uuid AND id=${p.id}::uuid`]);
 if(!r[0]?.revoked)fail(409,'Link não disponível.');return {saved:true,id:p.id,replayed:!w.length};
}
export async function viewBooking(sql,o,p){
 if(!exact(p,'token')||!hex(p.token))unavailable();const h=await digest(p.token);
 const [,rows,slots]=await sql.transaction([scope(sql,o),sql`SELECT g.expires_at AS "expiresAt",g.service_day::text AS "day",g.start_minute start,g.category,COALESCE(g.decision,CASE WHEN g.requested_at IS NOT NULL THEN 'pending' ELSE 'active' END) status
 FROM anna_auto.pilot_booking_requests g JOIN anna_auto.units u ON u.organization_id=g.organization_id AND u.id=g.unit_id
 WHERE g.organization_id=${o}::uuid AND g.token_hash=${h} AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp() AND u.active AND NOT u.public_enabled AND u.version=g.unit_version`,
 sql`SELECT DISTINCT ((clock_timestamp() AT TIME ZONE 'America/Fortaleza')::date+d)::text AS "day",m AS start
 FROM anna_auto.pilot_booking_requests g JOIN anna_auto.units u ON u.organization_id=g.organization_id AND u.id=g.unit_id
 CROSS JOIN generate_series(0,6) d CROSS JOIN generate_series(480,1050,30) m CROSS JOIN LATERAL generate_series(1,u.boxes) b
 WHERE g.organization_id=${o}::uuid AND g.token_hash=${h} AND g.revoked_at IS NULL AND g.requested_at IS NULL AND g.expires_at>clock_timestamp() AND u.active AND NOT u.public_enabled AND u.version=g.unit_version
 AND ((clock_timestamp() AT TIME ZONE 'America/Fortaleza')::date+d + make_interval(mins=>m))>(clock_timestamp() AT TIME ZONE 'America/Fortaleza')
 AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_appointments a WHERE a.organization_id=g.organization_id AND a.unit_id=g.unit_id AND a.service_day=(clock_timestamp() AT TIME ZONE 'America/Fortaleza')::date+d AND a.status<>'canceled' AND (a.box=b OR a.vehicle_id=g.vehicle_id) AND a.start_minute<m+30 AND a.end_minute>m) ORDER BY "day",start LIMIT 140`]);
 if(rows.length!==1)unavailable();const {expiresAt,status,day,start,category}=rows[0];
 return {pilot:true,booking:{status,day,start,category},expiresAt,slots:status==='active'?slots:[]};
}
export async function requestBooking(sql,o,p){
 if(!exact(p,'category,day,start,token')||!hex(p.token))unavailable();
 if(!dateValid(p.day)||!int(p.start,480,1050)||p.start%30||!CATEGORIES.includes(p.category))fail(400,'Selecione data, horário e serviço.');
 const h=await digest(p.token);
 const [,,w,r]=await sql.transaction([scope(sql,o),lock(sql,o),sql`UPDATE anna_auto.pilot_booking_requests g SET service_day=${p.day}::date,start_minute=${p.start},category=${p.category},requested_at=clock_timestamp()
 FROM anna_auto.units u WHERE u.organization_id=g.organization_id AND u.id=g.unit_id AND g.organization_id=${o}::uuid AND g.token_hash=${h} AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp() AND u.active AND NOT u.public_enabled AND u.version=g.unit_version AND g.requested_at IS NULL
 AND ${p.day}::date BETWEEN (clock_timestamp() AT TIME ZONE 'America/Fortaleza')::date AND (clock_timestamp() AT TIME ZONE 'America/Fortaleza')::date+6
 AND (${p.day}::date + make_interval(mins=>${p.start}))>(clock_timestamp() AT TIME ZONE 'America/Fortaleza')
 AND EXISTS(SELECT 1 FROM generate_series(1,u.boxes) b WHERE NOT EXISTS(SELECT 1 FROM anna_auto.pilot_appointments a WHERE a.organization_id=g.organization_id AND a.unit_id=g.unit_id AND a.service_day=${p.day}::date AND a.status<>'canceled' AND (a.box=b OR a.vehicle_id=g.vehicle_id) AND a.start_minute<${p.start+30} AND a.end_minute>${p.start})) RETURNING g.id`,
 sql`SELECT (g.service_day=${p.day}::date AND g.start_minute=${p.start} AND g.category=${p.category} AND g.requested_at IS NOT NULL) same,COALESCE(g.decision,CASE WHEN g.requested_at IS NOT NULL THEN 'pending' ELSE 'active' END) status FROM anna_auto.pilot_booking_requests g JOIN anna_auto.units u ON u.organization_id=g.organization_id AND u.id=g.unit_id WHERE g.organization_id=${o}::uuid AND g.token_hash=${h} AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp() AND u.active AND NOT u.public_enabled AND u.version=g.unit_version`]);
 if(r.length!==1)unavailable();if(!r[0].same)fail(409,'Horário indisponível ou solicitação já enviada. Atualize o link.');
 return {pilot:true,saved:true,status:r[0].status,replayed:!w.length};
}
export async function decideBooking(sql,s,p){
 if(!statusCheck(p,'decision,id,unitId')||!['approved','rejected'].includes(p.decision))fail(400,'Confira a decisão.');
 const o=s.organizationId,u=p.unitId,id=p.id,actor=s.subject;
 const change=p.decision==='approved'?sql`WITH candidate AS (
 SELECT g.organization_id,g.unit_id,g.id,g.vehicle_id,g.service_day,g.start_minute,g.category,b.box
 FROM anna_auto.pilot_booking_requests g JOIN anna_auto.units u ON u.organization_id=g.organization_id AND u.id=g.unit_id
 CROSS JOIN LATERAL generate_series(1,u.boxes) b(box)
 WHERE g.organization_id=${o}::uuid AND g.unit_id=${u}::uuid AND g.id=${id}::uuid AND g.requested_at IS NOT NULL AND g.decision IS NULL AND g.revoked_at IS NULL AND u.active AND NOT u.public_enabled AND u.version=g.unit_version
 AND (g.service_day+make_interval(mins=>g.start_minute))>(clock_timestamp() AT TIME ZONE 'America/Fortaleza')
 AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_appointments a WHERE a.organization_id=g.organization_id AND a.unit_id=g.unit_id AND a.service_day=g.service_day AND a.status<>'canceled' AND (a.box=b.box OR a.vehicle_id=g.vehicle_id) AND a.start_minute<g.start_minute+30 AND a.end_minute>g.start_minute)
 AND (SELECT count(*) FROM anna_auto.pilot_appointments a WHERE a.organization_id=g.organization_id AND a.unit_id=g.unit_id)<200 ORDER BY b.box LIMIT 1
 ), ins AS (INSERT INTO anna_auto.pilot_appointments(organization_id,unit_id,id,vehicle_id,service_day,start_minute,end_minute,box,category,created_by)
 SELECT organization_id,unit_id,id,vehicle_id,service_day,start_minute,start_minute+30,box,category,${actor}::uuid FROM candidate ON CONFLICT DO NOTHING RETURNING organization_id,unit_id,id,version,status),
 ev AS (INSERT INTO anna_auto.pilot_appointment_events(organization_id,unit_id,appointment_id,version,status,actor) SELECT organization_id,unit_id,id,version,status,${actor}::uuid FROM ins)
 UPDATE anna_auto.pilot_booking_requests g SET decision='approved',decided_at=clock_timestamp(),decided_by=${actor}::uuid,appointment_id=i.id FROM ins i WHERE g.organization_id=i.organization_id AND g.unit_id=i.unit_id AND g.id=i.id RETURNING g.id`
 :sql`UPDATE anna_auto.pilot_booking_requests SET decision='rejected',decided_at=clock_timestamp(),decided_by=${actor}::uuid WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid AND requested_at IS NOT NULL AND decision IS NULL RETURNING id`;
 const [,,w,r]=await sql.transaction([scope(sql,o),lock(sql,o),change,sql`SELECT (decision=${p.decision}) same FROM anna_auto.pilot_booking_requests WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`]);
 if(!r[0]?.same)fail(409,'Não foi possível concluir. Confira horário, capacidade e situação da solicitação.');return {saved:true,id,replayed:!w.length};
}
