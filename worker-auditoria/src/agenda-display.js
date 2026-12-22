import {neon} from '@neondatabase/serverless';
import {verifyBearer} from './auth.js';
const uuid=v=>typeof v==='string'&&/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(v);
export const templates=Object.freeze(['inicio_aulas','encerramento_aulas','avaliacoes','reuniao','evento_escolar','feriado','sem_aulas','comunicado_secretaria','alteracao_horario']);
const date=v=>typeof v==='string'&&/^20\d\d-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const timestamp=v=>typeof v==='string'&&/^20\d\d-\d\d-\d\dT\d\d:\d\d(?::\d\d)?-03:00$/.test(v)&&date(v.slice(0,10))&&Number.isFinite(Date.parse(v))&&/^([01]\d|2[0-3]):[0-5]\d/.test(v.slice(11));
export function validPublication(b){
 const allowed=['id','channel_id','screen_id','template','event_date','event_time','starts_at','ends_at','confirmed'];
 return b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).every(k=>allowed.includes(k))&&[b.id,b.channel_id,b.screen_id].every(uuid)&&templates.includes(b.template)&&date(b.event_date)&&(b.event_time===null||/^([01]\d|2[0-3]):[0-5]\d$/.test(b.event_time))&&timestamp(b.starts_at)&&timestamp(b.ends_at)&&Date.parse(b.ends_at)>Date.parse(b.starts_at)&&Date.parse(b.ends_at)-Date.parse(b.starts_at)<=31*86400000&&b.confirmed===true;
}
export async function handleAgendaDisplay(req,env,cors,url,sqlFactory=neon,identity=verifyBearer){
 const send=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...cors}});
 let actor;try{actor=(await identity(req,env)).userId}catch{return send({error:'Autenticação necessária'},401)}
 const inst=url.searchParams.get('institution_id');if(!uuid(inst))return send({error:'Selecione a instituição ou unidade'},400);
 if(!env.DATABASE_URL)return send({error:'Banco indisponível'},503);
 try{
 const sql=sqlFactory(env.DATABASE_URL);
 const ctx=(await sql`SELECT agenda_display.can_manage(${actor}::uuid,${inst}::uuid) AS allowed, EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=${actor}::uuid) AS master, agenda_display.agenda_enabled(${inst}::uuid) AS agenda_enabled`)[0];
 if(!ctx?.allowed)return send({error:'Acesso não autorizado'},403);
 if(req.method==='GET'){
 const policy=await sql`SELECT enabled,changed_at FROM agenda_display.policies WHERE institution_id=${inst}::uuid`;
 const rows=await sql`SELECT a.id,a.channel_id,a.screen_id,a.template,a.event_date::text,a.event_time::text,a.starts_at,a.ends_at,a.created_at,a.revoked_at,
 CASE WHEN a.revoked_at IS NOT NULL THEN 'revoked' WHEN NOT COALESCE(p.enabled,false) OR p.generation IS DISTINCT FROM a.generation THEN 'disabled' WHEN a.ends_at<=now() THEN 'expired' WHEN NOT agenda_display.agenda_enabled(a.institution_id) OR NOT agenda_display.calendar_matches(a.institution_id,a.template,a.event_date) OR NOT business.master_display_screen_allowed(a.institution_id,a.channel_id,a.screen_id) THEN 'disabled' WHEN a.starts_at>now() THEN 'scheduled' ELSE 'active' END AS status
 FROM agenda_display.publications a LEFT JOIN agenda_display.policies p ON p.institution_id=a.institution_id WHERE a.institution_id=${inst}::uuid ORDER BY a.created_at DESC LIMIT 100`;
 return send({master:ctx.master,agenda_enabled:ctx.agenda_enabled,enabled:policy[0]?.enabled===true,publications:rows});
 }
 if(!['PUT','POST','PATCH'].includes(req.method))return send({error:'Método inválido'},405);
 const text=await req.text();if(text.length>4096)return send({error:'Dados grandes demais'},400);
 let b;try{b=JSON.parse(text)}catch{return send({error:'JSON inválido'},400)}
 if(req.method==='PUT'){
 if(!ctx.master)return send({error:'Somente o Master libera esta integração'},403);
 if(!b||Object.keys(b).length!==1||typeof b.enabled!=='boolean')return send({error:'Configuração inválida'},400);
 if(b.enabled&&!ctx.agenda_enabled)return send({error:'A Agenda precisa estar liberada nesta unidade'},409);
 const rows=await sql`WITH changed AS (
 INSERT INTO agenda_display.policies(institution_id,enabled,changed_by) SELECT ${inst}::uuid,${b.enabled},${actor}::uuid WHERE agenda_display.can_manage(${actor}::uuid,${inst}::uuid) AND EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=${actor}::uuid)
 ON CONFLICT(institution_id) DO UPDATE SET enabled=excluded.enabled,generation=CASE WHEN agenda_display.policies.enabled IS DISTINCT FROM excluded.enabled THEN gen_random_uuid() ELSE agenda_display.policies.generation END,changed_by=excluded.changed_by,changed_at=now() RETURNING institution_id,enabled
 ), logged AS (INSERT INTO anna_audit.audit_logs(actor_user_id,institution_id,action,entity_type,entity_id,details) SELECT ${actor}::uuid,institution_id,'agenda.display.policy','agenda_display_policy',institution_id::text,jsonb_build_object('enabled',enabled) FROM changed RETURNING id) SELECT enabled FROM changed`;
 return rows.length?send({enabled:rows[0].enabled}):send({error:'Acesso não autorizado'},403);
 }
 if(req.method==='POST'){
 if(!validPublication(b)||Date.parse(b.ends_at)<=Date.now())return send({error:'Modelo, tela, datas ou confirmação inválidos'},400);
 const rows=await sql`WITH created AS (
 INSERT INTO agenda_display.publications(id,institution_id,generation,channel_id,screen_id,template,event_date,event_time,starts_at,ends_at,created_by)
 SELECT ${b.id}::uuid,p.institution_id,p.generation,${b.channel_id}::uuid,${b.screen_id}::uuid,${b.template},${b.event_date}::date,${b.event_time}::time,${b.starts_at}::timestamptz,${b.ends_at}::timestamptz,${actor}::uuid
 FROM agenda_display.policies p WHERE p.institution_id=${inst}::uuid AND p.enabled AND agenda_display.can_manage(${actor}::uuid,p.institution_id) AND agenda_display.agenda_enabled(p.institution_id)
 AND agenda_display.calendar_matches(p.institution_id,${b.template},${b.event_date}::date)
 AND business.master_display_screen_allowed(p.institution_id,${b.channel_id}::uuid,${b.screen_id}::uuid)
 ON CONFLICT(id) DO NOTHING RETURNING id,institution_id
 ), logged AS (INSERT INTO anna_audit.audit_logs(actor_user_id,institution_id,action,entity_type,entity_id,details) SELECT ${actor}::uuid,institution_id,'agenda.display.publish','agenda_display_publication',id::text,'{}'::jsonb FROM created RETURNING id) SELECT id FROM created`;
 return rows.length?send({id:rows[0].id},201):send({error:'Tela, publicação ou integração não autorizada; confira a situação no histórico'},409);
 }
 if(!b||Object.keys(b).length!==1||!uuid(b.id))return send({error:'Identificador inválido'},400);
 const rows=await sql`WITH changed AS (UPDATE agenda_display.publications SET revoked_at=now(),revoked_by=${actor}::uuid WHERE id=${b.id}::uuid AND institution_id=${inst}::uuid AND revoked_at IS NULL AND agenda_display.can_manage(${actor}::uuid,${inst}::uuid) RETURNING id,institution_id), logged AS (INSERT INTO anna_audit.audit_logs(actor_user_id,institution_id,action,entity_type,entity_id,details) SELECT ${actor}::uuid,institution_id,'agenda.display.revoke','agenda_display_publication',id::text,'{}'::jsonb FROM changed RETURNING id) SELECT id FROM changed`;
 return rows.length?send({revoked:true}):send({error:'Publicação não localizada ou já revogada'},404);
 }catch(e){console.error('agenda display',e?.code||'error');return send({error:'Integração temporariamente indisponível'},503)}
}
