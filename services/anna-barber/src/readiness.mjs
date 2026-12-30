import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {CatalogError} from './catalog.mjs';
const fail=(status,msg)=>{throw new CatalogError(status,msg)},id=v=>{if(!isUuid(v))fail(400,'Identificador inválido.');return v.toLowerCase()},scope=(sql,s)=>sql`SELECT set_config('anna_barber.organization_id',${s.organizationId},true)`;
export async function readiness(sql,s,url,env){
 const u=id(url.searchParams.get('unitId')),org=s.organizationId;
 const [,r]=await sql.transaction([scope(sql,s),sql`SELECT u.display_name AS name,u.active,u.public_enabled AS published,u.queue_enabled AS queue,u.booking_mode AS mode,u.reminder_minutes AS reminders,
 (SELECT count(*)::int FROM anna_barber.professionals p WHERE p.organization_id=u.organization_id AND p.unit_id=u.id AND p.active) AS professionals,
 (SELECT count(*)::int FROM anna_barber.services sv WHERE sv.organization_id=u.organization_id AND sv.unit_id=u.id AND sv.active) AS services,
 (SELECT count(*)::int FROM anna_barber.professionals p WHERE p.organization_id=u.organization_id AND p.unit_id=u.id AND p.active AND EXISTS(SELECT 1 FROM anna_barber.professional_services a JOIN anna_barber.services t ON t.organization_id=a.organization_id AND t.unit_id=a.unit_id AND t.id=a.service_id WHERE a.organization_id=p.organization_id AND a.unit_id=p.unit_id AND a.professional_id=p.id AND a.active AND t.active) AND EXISTS(SELECT 1 FROM anna_barber.working_hours h WHERE h.organization_id=p.organization_id AND h.unit_id=p.unit_id AND h.professional_id=p.id AND h.active)) AS eligible,
 (SELECT count(*)::int FROM anna_barber.professional_portal_links l WHERE l.organization_id=u.organization_id AND l.unit_id=u.id AND l.active) AS links
 FROM anna_barber.units u WHERE u.organization_id=${org}::uuid AND u.id=${u}::uuid`]);if(!r.length)fail(404,'Estabelecimento indisponível.');
 return {...r[0],adminEnabled:env.PILOT_ADMIN_ENABLED==='true',professionalEnabled:env.PILOT_PROFESSIONAL_ENABLED==='true',bookingEnabled:env.PILOT_BOOKING_ENABLED==='true',paymentIntegrated:false,automaticWhatsApp:false};
}
export async function commercialDraft(sql,s,url){
 const unit=id(url.searchParams.get('unitId')),entry=id(url.searchParams.get('id')),org=s.organizationId;
 const [,r]=await sql.transaction([scope(sql,s),sql`SELECT q.id,q.code,q.day::text,q.assigned_professional_id AS "professionalId",a.revision,a.items,a.total_cents AS total,a.duration,a.created_at AS "closedAt" FROM anna_barber.queue_entries q JOIN LATERAL(SELECT revision,state,items,total_cents,duration,created_at FROM anna_barber.attendance_revisions t WHERE t.organization_id=q.organization_id AND t.unit_id=q.unit_id AND t.entry_id=q.id ORDER BY revision DESC LIMIT 1) a ON true WHERE q.organization_id=${org}::uuid AND q.unit_id=${unit}::uuid AND q.id=${entry}::uuid AND q.state='completed' AND a.state='closed'`]);if(!r.length)fail(404,'Comanda encerrada indisponível.');
 const x=r[0];return {schema:'anna.commercial.attendance-draft.v1',source:'anna-barber',organizationId:org,unitId:unit,idempotencyKey:'anna-barber:'+entry+':'+x.revision,attendanceId:x.id,code:x.code,day:x.day,professionalId:x.professionalId,closedAt:x.closedAt,items:x.items.map(i=>({serviceId:i.id,line:i.line,title:i.title,quantity:1,unitPriceCents:i.price,durationMinutes:i.duration})),totalCents:x.total,durationMinutes:x.duration,currency:'BRL',status:'draft_only',paymentStatus:'not_registered',fiscalStatus:'not_issued'};
}
