import {pushStatus} from './push-reminders.mjs';
import {emailStatus} from './email-reminders.mjs';
import {whatsappStatus} from './whatsapp.mjs';
import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {CatalogError} from './catalog.mjs';
const fail=(s,m)=>{throw new CatalogError(s,m)},id=v=>{if(!isUuid(v))fail(400,'Identificador inválido');return v.toLowerCase()},scope=(sql,org)=>sql`SELECT set_config('anna_barber.organization_id',${org},true)`;
const keys=(p,a)=>{if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).some(k=>!a.includes(k)))fail(400,'Campos inválidos')};
export async function reminderSettings(sql,s,p){
 keys(p,['unitId','minutes','revision']);if(![0,15,30,60].includes(p.minutes)||!Number.isInteger(p.revision)||p.revision<1)fail(400,'Confira a configuração');
 const [,r]=await sql.transaction([scope(sql,s.organizationId),sql`UPDATE anna_barber.units SET reminder_minutes=${p.minutes}::smallint,reminder_auto=CASE WHEN ${p.minutes}=0 THEN false ELSE reminder_auto END,reminder_email=CASE WHEN ${p.minutes}=0 THEN false ELSE reminder_email END,reminder_push=CASE WHEN ${p.minutes}=0 THEN false ELSE reminder_push END,revision=revision+1 WHERE organization_id=${s.organizationId}::uuid AND id=${id(p.unitId)}::uuid AND revision=${p.revision} AND (active OR ${p.minutes}=0) RETURNING revision`]);if(r.length!==1)fail(409,'Atualize o estabelecimento');return {saved:true,revision:r[0].revision};
}
export async function reminderList(sql,s,url,env={}){
 const org=s.organizationId,u=id(url.searchParams.get('unitId')),actor=id(s.subject);
 const [,unit,rows]=await sql.transaction([scope(sql,org),sql`SELECT display_name AS name,reminder_minutes AS minutes,reminder_auto AS automatic,reminder_email AS "emailAutomatic",reminder_push AS "pushAutomatic",active,revision FROM anna_barber.units WHERE organization_id=${org}::uuid AND id=${u}::uuid`,sql`
 WITH source AS (
 SELECT b.id,b.code,b.day,b.start_minute,b.professional_name,b.customer_name,b.customer_phone,b.reminder_consent,b.status,u.active,u.reminder_minutes,u.display_name,
 (b.day::timestamp+make_interval(mins=>b.start_minute)) AT TIME ZONE u.timezone AS starts,
 r.event,r.revision,r.offset_minutes,r.actor_id,r.created_at,a.channel AS channel,e.verified_at IS NOT NULL AND e.revoked_at IS NULL AS email_verified,e.requested_at IS NOT NULL AND e.revoked_at IS NULL AS email_requested,(p.endpoint IS NOT NULL AND p.revoked_at IS NULL AND p.finished_at IS NULL) AS push_active,p.enrolled_at IS NOT NULL AS push_requested,a.state AS auto_state,a.offset_minutes AS auto_offset,a.updated_at AS auto_updated,
 EXISTS(SELECT 1 FROM anna_barber.queue_entries q WHERE q.organization_id=b.organization_id AND q.unit_id=b.unit_id AND q.booking_id=b.id AND q.state IN ('waiting','called','in_service','completed','no_show')) AS arrived
 FROM anna_barber.bookings b JOIN anna_barber.units u ON u.organization_id=b.organization_id AND u.id=b.unit_id
 LEFT JOIN LATERAL(SELECT e.event,e.revision,e.offset_minutes,e.actor_id,e.created_at FROM anna_barber.reminder_events e WHERE e.organization_id=b.organization_id AND e.unit_id=b.unit_id AND e.booking_id=b.id ORDER BY e.revision DESC LIMIT 1) r ON true
 LEFT JOIN anna_barber.automatic_reminders a ON a.organization_id=b.organization_id AND a.unit_id=b.unit_id AND a.booking_id=b.id
 LEFT JOIN anna_barber.email_reminder_contacts e ON e.organization_id=b.organization_id AND e.unit_id=b.unit_id AND e.booking_id=b.id
 LEFT JOIN anna_barber.push_reminder_subscriptions p ON p.organization_id=b.organization_id AND p.unit_id=b.unit_id AND p.booking_id=b.id
 WHERE b.organization_id=${org}::uuid AND b.unit_id=${u}::uuid AND b.day BETWEEN (clock_timestamp() AT TIME ZONE u.timezone)::date-1 AND (clock_timestamp() AT TIME ZONE u.timezone)::date+1 AND (r.event IS NOT NULL OR a.state IS NOT NULL OR (b.reminder_consent OR e.requested_at IS NOT NULL OR p.enrolled_at IS NOT NULL) AND b.status='confirmed')
 ), x AS (SELECT *,active AND reminder_minutes>0 AND (reminder_consent OR email_verified OR push_active) AND status='confirmed' AND NOT arrived AND starts>clock_timestamp() AND starts<=clock_timestamp()+make_interval(mins=>reminder_minutes) AS due FROM source)
 SELECT id,code,day::text,start_minute AS start,professional_name AS professional,customer_name AS name,display_name AS unit,COALESCE(revision,0) AS revision,COALESCE(CASE WHEN auto_state IN ('claimed','sending') AND auto_updated<clock_timestamp()-interval '2 minutes' THEN 'uncertain' ELSE auto_state END,event,CASE WHEN due THEN 'due' WHEN starts<=clock_timestamp() THEN 'expired' ELSE 'scheduled' END) AS state,due,reminder_consent AS "whatsappConsent",email_verified AS "emailVerified",email_requested AS "emailRequested",push_active AS "pushActive",push_requested AS "pushRequested",channel,auto_state IS NOT NULL AS automatic,COALESCE(auto_offset,offset_minutes,reminder_minutes) AS minutes,COALESCE(auto_updated,created_at) AS "recordedAt",CASE WHEN auto_state IS NULL AND due AND reminder_consent AND event='prepared' AND actor_id=${actor}::uuid THEN customer_phone ELSE NULL END AS phone FROM x ORDER BY CASE WHEN due AND (event IS NULL OR event='prepared') THEN 0 WHEN event='prepared' THEN 1 ELSE 2 END,starts LIMIT 200`]);
 if(unit.length!==1)fail(404,'Estabelecimento não encontrado');return {unit:unit[0],items:rows,transport:whatsappStatus(env,u),emailTransport:emailStatus(env,u),pushTransport:pushStatus(env,u)};
}
export async function reminderAction(sql,s,p){
 keys(p,['unitId','id','revision','action']);if(!['prepare','reported_sent','skipped'].includes(p.action)||![0,1].includes(p.revision))fail(400,'Ação inválida');
 try{const [,r]=await sql.transaction([scope(sql,s.organizationId),sql`SELECT anna_barber.manual_reminder(${s.organizationId}::uuid,${id(p.unitId)}::uuid,${id(p.id)}::uuid,${id(s.subject)}::uuid,${p.action},${p.revision}::integer) AS result`]);return r[0].result;}catch(e){if(e.code==='40001'||e.code==='23505')fail(409,'Lembrete indisponível ou já registrado. Atualize a lista.');if(e.code==='42501')fail(404,'Lembrete indisponível');throw e}
}
export async function reminderOptout(sql,org,slug,p){
 keys(p,['code','token']);if(!/^[A-F0-9]{8}$/.test(p.code||'')||!(/^[0-9a-f]{64}$/).test(p.token||''))fail(404,'Link privado inválido');
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(p.token))),b=>b.toString(16).padStart(2,'0')).join('');
 const [,r]=await sql.transaction([scope(sql,org),sql`SELECT anna_barber.revoke_reminder(${org}::uuid,id,${p.code},${hash}) AS booking FROM anna_barber.units WHERE organization_id=${org}::uuid AND slug=${slug}`]);if(!r[0]?.booking)fail(404,'Reserva não encontrada');return r[0].booking;
}
