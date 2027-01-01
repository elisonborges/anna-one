import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {exact,int,fail,dateValid} from './model.mjs';
const scope=(sql,o)=>sql`SELECT set_config('anna_auto.organization_id',${o},true)`,lock=(sql,o)=>sql`SELECT pg_advisory_xact_lock(hashtext(${o}))`;
export const REASONS=['initial','parts_delay','workload','customer_request','adjustment'];
export function expectedDate(day,time,clock=()=>new Date()){
 if(!dateValid(day)||typeof time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))fail(400,'Informe data e horário válidos.');
 const expected=Date.parse(day+'T'+time+':00-03:00'),now=Number(clock());if(expected<=now||expected>now+30*86400000)fail(400,'Escolha uma previsão futura de até 30 dias.');return new Date(expected).toISOString();
}
export async function listForecasts(sql,s,u){
 if(!isUuid(u))fail(400,'Selecione estabelecimento.');const o=s.organizationId;
 const [,r]=await sql.transaction([scope(sql,o),sql`SELECT id,intake_id AS "intakeId",revision,workshop_revision AS "workshopRevision",expected_at AS "expectedAt",reason,created_at AS "createdAt" FROM anna_auto.pilot_forecasts WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid ORDER BY intake_id,revision LIMIT 1001`]);
 if(r.length>1000)fail(409,'Limite de previsões atingido.');return r;
}
export async function saveForecast(sql,s,p,clock){
 if(!exact(p,'day,id,intakeId,reason,revision,time,unitId,workshopRevision')||!isUuid(p.id)||!isUuid(p.unitId)||!isUuid(p.intakeId)||!int(p.revision,0,19)||!int(p.workshopRevision,1,50)||!REASONS.includes(p.reason)||(p.revision===0)!==(p.reason==='initial'))fail(400,'Confira OS, motivo e revisão da previsão.');
 // A confirmed retry is returned before evaluating whether the old estimated time has passed.
 const o=s.organizationId,u=p.unitId,i=p.intakeId,id=p.id,req=JSON.stringify(p),[,seen]=await sql.transaction([scope(sql,o),sql`SELECT id,request=${req}::jsonb same FROM anna_auto.pilot_forecasts WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`]);
 if(seen.length){if(seen[0].same!==true)fail(409,'Identificador já utilizado.');return {saved:true,id,replayed:true}}
 const date=expectedDate(p.day,p.time,clock);
 const [,,w,r]=await sql.transaction([scope(sql,o),lock(sql,o),sql`INSERT INTO anna_auto.pilot_forecasts(organization_id,unit_id,intake_id,id,revision,workshop_revision,expected_at,reason,request,actor)
 SELECT ${o}::uuid,${u}::uuid,${i}::uuid,${id}::uuid,${p.revision+1},${p.workshopRevision},${date}::timestamptz,${p.reason},${req}::jsonb,${s.subject}::uuid FROM anna_auto.units u JOIN anna_auto.pilot_workshop_events w ON w.organization_id=u.organization_id AND w.unit_id=u.id
 WHERE u.organization_id=${o}::uuid AND u.id=${u}::uuid AND u.active AND NOT u.public_enabled AND w.intake_id=${i}::uuid AND w.revision=${p.workshopRevision} AND w.snapshot->'order'->>'status' IN('waiting','working')
 AND NOT EXISTS(SELECT 1 FROM anna_auto.pilot_workshop_events e WHERE e.organization_id=w.organization_id AND e.unit_id=w.unit_id AND e.intake_id=w.intake_id AND e.revision>w.revision)
 AND COALESCE((SELECT max(g.revision) FROM anna_auto.pilot_forecasts g WHERE g.organization_id=w.organization_id AND g.unit_id=w.unit_id AND g.intake_id=w.intake_id),0)=${p.revision}
 AND (SELECT count(*) FROM anna_auto.pilot_forecasts WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid)<1000 ON CONFLICT DO NOTHING RETURNING id`,
 sql`SELECT id,request=${req}::jsonb same FROM anna_auto.pilot_forecasts WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`]);
 if(r.length!==1||r[0].same!==true)fail(409,'OS ou previsão mudou. Atualize: só ordens na fila ou em execução podem receber previsão.');return {saved:true,id,replayed:!w.length};
}
