import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {OrderError} from './pilot-orders.mjs';
const fail=(s,m)=>{throw new OrderError(s,m)};
const uuid=x=>typeof x==='string'&&isUuid(x);
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===k;
const scope=(sql,o)=>sql`SELECT set_config('anna_food.organization_id',${o},true)`;
const lock=(sql,o)=>sql`SELECT pg_advisory_xact_lock(hashtext(${o}))`;
const roles=['waiter','kitchen','cashier'];
const central='https://anna-one-auditoria.elisonborg.workers.dev',origin='https://annaone.com.br';
async function centralGet(req,env,path){let r;try{r=await env.MASTER_AUTH.fetch(new Request(central+path,{headers:{Authorization:req.headers.get('Authorization'),Origin:origin},redirect:'manual',signal:AbortSignal.timeout(8000)}))}catch{fail(503,'Portal indisponível.')}if(!r.ok)fail([401,403,404].includes(r.status)?r.status:503,'Vínculo não confirmado pelo Portal.');try{return await r.json()}catch{fail(503,'Resposta do Portal inválida.')}}
export async function teamScope(req,env,sql,u){
 const token=req.headers.get('Authorization'),o=env.PILOT_ORGANIZATION_ID;
 if(!token||token.length>8192||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/i.test(token))fail(401,'Entre pelo Portal AnnA One.');
 if(!uuid(o)||!env.MASTER_AUTH?.fetch)fail(503,'Piloto indisponível.');
 const auth=await centralGet(req,env,'/v1/auth/verify');if(auth.authenticated!==true||!uuid(auth.user_id))fail(401,'Sessão inválida.');
 const me=await centralGet(req,env,'/v1/institution/me');if(me.authorized!==true||!Array.isArray(me.institutions)||me.institutions.length!==1||me.institutions[0].id!==o||!me.modules?.some(m=>m.code==='anna-food'))fail(403,'Módulo não liberado pelo Portal.');
 if(u!==null&&!uuid(u))fail(400,'Selecione o estabelecimento.');
 const [,rows]=await sql.transaction([scope(sql,o),sql`SELECT g.unit_id AS "unitId",g.role,g.granted_at::text AS "grantStamp" FROM anna_food.pilot_team_grants g JOIN anna_food.units u ON u.organization_id=g.organization_id AND u.id=g.unit_id JOIN anna_food.menu_revisions m ON m.organization_id=u.organization_id AND m.unit_id=u.id AND m.revision=u.current_revision WHERE g.organization_id=${o}::uuid AND g.subject_id=${auth.user_id}::uuid AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp() AND u.active AND NOT u.public_enabled AND u.slug LIKE 'cozinha-ficticia-%' AND m.document->>'name' ILIKE '%fictícia%' AND (${u}::uuid IS NULL OR u.id=${u}::uuid) ORDER BY g.granted_at DESC LIMIT 51`]);
 if(!rows.length||rows.length>50||new Set(rows.map(x=>x.unitId)).size!==rows.length||rows.some(x=>!roles.includes(x.role)||typeof x.grantStamp!=='string'))fail(403,'Nenhum acesso individual inequívoco para esta unidade.');
 return {organizationId:o,subject:auth.user_id,role:rows[0].role,unitId:rows[0].unitId,grants:rows};
}
// A grant checked during routing is not sufficient for a later database mutation.
// Serialize each delegated operation with grant/revoke and unit updates; the
// exact grant timestamp prevents a revoked and recreated grant from reviving it.
export function guardedTeamSql(sql,s){
 const allowed=JSON.stringify(s.grants),o=s.organizationId;
 const guarded=(...args)=>sql(...args);
 guarded.transaction=async queries=>{
  const check=sql`SELECT 1/(CASE WHEN jsonb_array_length(${allowed}::jsonb)>0 AND NOT EXISTS(
    SELECT 1 FROM jsonb_to_recordset(${allowed}::jsonb) AS a("unitId" uuid,role text,"grantStamp" timestamptz)
    WHERE NOT EXISTS(SELECT 1 FROM anna_food.pilot_team_grants g
     JOIN anna_food.units u ON u.organization_id=g.organization_id AND u.id=g.unit_id
     JOIN anna_food.menu_revisions m ON m.organization_id=u.organization_id AND m.unit_id=u.id AND m.revision=u.current_revision
     WHERE g.organization_id=${o}::uuid AND g.unit_id=a."unitId" AND g.subject_id=${s.subject}::uuid AND g.role=a.role AND g.granted_at=a."grantStamp"
      AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp() AND u.active AND NOT u.public_enabled AND u.slug LIKE 'cozinha-ficticia-%' AND m.document->>'name' ILIKE '%fictícia%')
  ) THEN 1 ELSE 0 END) AS authorized`;
  try{const r=await sql.transaction([queries[0],lock(sql,o),check,...queries.slice(1)]);return [r[0],...r.slice(3)]}catch(e){if(e?.code==='22012')fail(403,'Vínculo ou acesso à unidade encerrado. Atualize pelo Portal.');throw e;}
 };
 return guarded;
}
export async function teamCatalog(sql,s){const o=s.organizationId,allowed=JSON.stringify(s.grants);const [,rows]=await sql.transaction([scope(sql,o),sql`SELECT u.id,u.slug,u.current_revision AS revision,u.active,u.public_enabled AS "publicEnabled",m.document AS menu,a.role FROM anna_food.units u JOIN anna_food.menu_revisions m ON m.organization_id=u.organization_id AND m.unit_id=u.id AND m.revision=u.current_revision JOIN jsonb_to_recordset(${allowed}::jsonb) AS a("unitId" uuid,role text) ON a."unitId"=u.id WHERE u.organization_id=${o}::uuid AND u.active AND NOT u.public_enabled AND EXISTS(SELECT 1 FROM anna_food.pilot_team_grants g WHERE g.organization_id=u.organization_id AND g.unit_id=u.id AND g.subject_id=${s.subject}::uuid AND g.role=a.role AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp())`]);return {role:'team',units:rows.map(x=>({...x,menu:{name:x.menu.name,items:x.role==='waiter'?x.menu.items:[]}})),publicOrders:false};}
export async function listGrants(sql,s,u){if(!uuid(u))fail(400,'Selecione a unidade.');const o=s.organizationId;const [,r]=await sql.transaction([scope(sql,o),sql`SELECT subject_id AS "subjectId",role,granted_at AS "grantedAt",expires_at AS "expiresAt",revoked_at AS "revokedAt",revoked_at IS NULL AND expires_at>clock_timestamp() AS active FROM anna_food.pilot_team_grants WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid ORDER BY granted_at DESC LIMIT 100`]);return {grants:r,publicOrders:false};}
export async function grantTeam(req,env,sql,s,p){
 if(!exact(p,'email,hours,role,unitId')||!uuid(p.unitId)||!roles.includes(p.role)||!Number.isInteger(p.hours)||p.hours<1||p.hours>8||typeof p.email!=='string'||p.email.length>254||!/^\S+@\S+\.\S+$/.test(p.email))fail(400,'Informe conta do Portal, função e validade.');
 const o=s.organizationId,u=p.unitId,email=p.email.trim().toLowerCase();const d=await centralGet(req,env,'/v1/admin/user-modules?institution_id='+encodeURIComponent(o)+'&email='+encodeURIComponent(email));
 if(d.institution_id!==o||d.institution_status!=='active'||d.user?.active!==true||!uuid(d.user.id)||d.user.email?.toLowerCase()!==email||d.user.id===s.subject||!d.modules?.some(m=>m.code==='anna-food'&&m.status==='available'&&m.effective===true&&m.user_enabled===true&&m.institution_enabled===true))fail(403,'Conta individual ou acesso AnnA Food não confirmado.');
 const subject=d.user.id;
 const [,,r]=await sql.transaction([scope(sql,o),lock(sql,o),sql`WITH eligible AS (SELECT u.id FROM anna_food.units u JOIN anna_food.menu_revisions m ON m.organization_id=u.organization_id AND m.unit_id=u.id AND m.revision=u.current_revision WHERE u.organization_id=${o}::uuid AND u.id=${u}::uuid AND u.active AND NOT u.public_enabled AND u.slug LIKE 'cozinha-ficticia-%' AND m.document->>'name' ILIKE '%fictícia%'),rev AS(UPDATE anna_food.pilot_team_grants g SET revoked_at=clock_timestamp() WHERE g.organization_id=${o}::uuid AND g.unit_id=${u}::uuid AND g.subject_id=${subject}::uuid AND g.revoked_at IS NULL AND EXISTS(SELECT 1 FROM eligible) RETURNING subject_id) INSERT INTO anna_food.pilot_team_grants(organization_id,unit_id,subject_id,role,granted_by,granted_at,expires_at) SELECT ${o}::uuid,id,${subject}::uuid,${p.role},${s.subject}::uuid,statement_timestamp(),statement_timestamp()+make_interval(hours=>${p.hours}::int) FROM eligible RETURNING subject_id AS "subjectId",role,expires_at AS "expiresAt"`]);if(!r[0])fail(409,'Unidade fictícia precisa estar ativa.');return {grant:r[0],publicOrders:false};
}
export async function revokeTeam(sql,s,p){if(!exact(p,'subjectId,unitId')||!uuid(p.unitId)||!uuid(p.subjectId))fail(400,'Selecione o vínculo.');const o=s.organizationId;await sql.transaction([scope(sql,o),lock(sql,o),sql`UPDATE anna_food.pilot_team_grants SET revoked_at=clock_timestamp() WHERE organization_id=${o}::uuid AND unit_id=${p.unitId}::uuid AND subject_id=${p.subjectId}::uuid AND revoked_at IS NULL`]);return {revoked:true};}
export function splitAmounts(total,mode,values){if(!Number.isSafeInteger(total)||total<1)fail(409,'Conta sem itens entregues.');if(mode==='equal'){if(!Number.isInteger(values)||values<1||values>20||values>total)fail(400,'Escolha de 1 a 20 partes válidas.');const base=Math.floor(total/values),rest=total%values;return Array.from({length:values},(_,i)=>base+(i<rest?1:0));}if(mode!=='custom'||!Array.isArray(values)||values.length<1||values.length>20||values.some(n=>!Number.isSafeInteger(n)||n<1||n>total)||values.reduce((a,b)=>a+b,0)!==total)fail(400,'As parcelas devem somar exatamente o total da conta.');return values;}
const splitView=x=>x?{revision:x.revision,mode:x.mode,totalCents:Number(x.totalCents),amounts:x.amounts,createdAt:x.createdAt}:null;
export async function getSplit(sql,s,u,id){if(!uuid(u)||!uuid(id))fail(400,'Selecione a comanda.');const o=s.organizationId;const [,c,r]=await sql.transaction([scope(sql,o),sql`SELECT closed_at FROM anna_food.pilot_comandas WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid`,sql`SELECT revision,mode,total_cents AS "totalCents",amounts,created_at AS "createdAt" FROM anna_food.pilot_account_splits WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND comanda_id=${id}::uuid ORDER BY revision DESC LIMIT 1`]);if(!c[0]?.closed_at)fail(409,'Encerre a comanda antes de dividir a conta.');return {split:splitView(r[0]),paymentStatus:'not_registered'};}
export async function saveSplit(sql,s,p){
 if(!exact(p,'id,mode,requestId,revision,unitId,values')||!uuid(p.id)||!uuid(p.requestId)||!uuid(p.unitId)||!Number.isInteger(p.revision)||p.revision<0||p.revision>=2147483646)fail(400,'Confira a divisão.');
 const o=s.organizationId,u=p.unitId,id=p.id;
 const [,c,old]=await sql.transaction([scope(sql,o),sql`SELECT c.id,coalesce(sum((a.quote->>'totalCents')::bigint) FILTER(WHERE a.status='delivered'),0) AS total FROM anna_food.pilot_comandas c LEFT JOIN anna_food.pilot_orders a ON a.organization_id=c.organization_id AND a.unit_id=c.unit_id AND a.comanda_id=c.id WHERE c.organization_id=${o}::uuid AND c.unit_id=${u}::uuid AND c.id=${id}::uuid AND c.closed_at IS NOT NULL GROUP BY c.id`,sql`SELECT revision,mode,total_cents AS "totalCents",amounts,created_at AS "createdAt",comanda_id AS "comandaId" FROM anna_food.pilot_account_splits WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND request_id=${p.requestId}::uuid`]);
 if(!c[0])fail(409,'Encerre a comanda antes de dividir a conta.');const total=Number(c[0].total),amounts=splitAmounts(total,p.mode,p.values),serialized=JSON.stringify(amounts);
 if(old.length){const x=old[0];if(x.comandaId!==id||x.revision!==p.revision+1||x.mode!==p.mode||JSON.stringify(x.amounts)!==serialized)fail(409,'Tentativa já usada com outro conteúdo.');return {split:splitView(x),replayed:true,paymentStatus:'not_registered'};}
 const [,,r]=await sql.transaction([scope(sql,o),lock(sql,o),sql`INSERT INTO anna_food.pilot_account_splits(organization_id,unit_id,comanda_id,revision,request_id,mode,total_cents,amounts,created_by) SELECT ${o}::uuid,${u}::uuid,${id}::uuid,${p.revision+1},${p.requestId}::uuid,${p.mode},${total},${serialized}::jsonb,${s.subject}::uuid WHERE EXISTS(SELECT 1 FROM anna_food.pilot_comandas WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND id=${id}::uuid AND closed_at IS NOT NULL) AND coalesce((SELECT sum(CASE WHEN e.kind='receipt' THEN e.amount_cents ELSE -e.amount_cents END) FROM anna_food.pilot_payment_events e WHERE e.organization_id=${o}::uuid AND e.unit_id=${u}::uuid AND e.comanda_id=${id}::uuid),0)=0 AND coalesce((SELECT max(revision) FROM anna_food.pilot_account_splits WHERE organization_id=${o}::uuid AND unit_id=${u}::uuid AND comanda_id=${id}::uuid),0)=${p.revision} ON CONFLICT DO NOTHING RETURNING revision,mode,total_cents AS "totalCents",amounts,created_at AS "createdAt"`]);
 if(!r[0])fail(409,'Divisão modificada ou conta com recebimento fictício. Confira antes de repetir.');return {split:splitView(r[0]),replayed:false,paymentStatus:'not_registered'};
}
