import {neon} from '@neondatabase/serverless';
import {isUuid} from '../../../shared/commercial-core/appointment-quote.mjs';
import {validateMenu} from '../../../shared/commercial-core/food-order.mjs';
import {OrderError,submitPilotOrder,listPilotOrders,transitionPilotOrder,fulfillmentReport} from './pilot-orders.mjs';
import {issueGuestLink,revokeGuestLink,guestLinkState,guestMenu,guestSubmit} from './guest-pilot.mjs';
import {listComandas,openComanda,closeComanda,comandaDetail} from './comandas.mjs';
import {teamScope,guardedTeamSql,teamCatalog,listGrants,grantTeam,revokeTeam,getSplit,saveSplit} from './team-checkout.mjs';
import {getProduction,saveRecipes,planProduction,completeProduction,productionIndicators} from './production.mjs';
import {paymentReport,paymentDetail,recordPayment} from './payments.mjs';
import {fiscalPreview} from './fiscal-preview.mjs';
import {listIfoodRuns,getIfoodRun,runIfoodLab} from './ifood-journal.mjs';
import {foodBackup} from './backup.mjs';
import {deliveryBoard,assignDelivery} from './delivery.mjs';
import {ingredientStatus,recordIngredient,consumePlan} from './ingredients.mjs';
import {issueTableQr,tableQrMenu,tableQrSubmit,listTableQr,decideTableQr} from './table-qr.mjs';
const ORIGIN='https://annaone.com.br',CENTRAL='https://anna-one-auditoria.elisonborg.workers.dev',VERSION='0.0.22';
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Access-Control-Allow-Origin':ORIGIN,'Vary':'Origin','X-Content-Type-Options':'nosniff'};
class HttpError extends Error{constructor(status,message){super(message);this.status=status}}
const fail=(s,m)=>{throw new HttpError(s,m)},send=(d,s=200)=>new Response(JSON.stringify(d),{status:s,headers});
const scope=(sql,org)=>sql`SELECT set_config('anna_food.organization_id',${org},true)`;
export async function authorizeMaster(request,env){
 const token=request.headers.get('Authorization'),org=env.PILOT_ORGANIZATION_ID;if(!token||token.length>8192||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/i.test(token))fail(401,'Entre pelo Portal AnnA One.');
 if(!isUuid(org)||!env.MASTER_AUTH?.fetch)fail(503,'Piloto ainda não configurado.');
 const get=async path=>{try{const r=await env.MASTER_AUTH.fetch(new Request(CENTRAL+path,{headers:{Authorization:token,Origin:ORIGIN},redirect:'manual',signal:AbortSignal.timeout(8000)}));if(!r.ok)fail([401,403].includes(r.status)?r.status:503,'Acesso não confirmado pelo Portal.');return await r.json()}catch(e){if(e instanceof HttpError)throw e;fail(503,'Autorização indisponível.')}};
 const v=await get('/v1/auth/verify');if(v?.authenticated!==true||!isUuid(v.user_id))fail(401,'Sessão inválida.');
 const a=await get('/v1/admin/authorize');if(a?.authenticated!==true)fail(401,'Sessão inválida.');if(a.admin_authorized!==true)fail(403,'Piloto reservado à Administração Master.');
 const institutions=await get('/v1/admin/institutions');if(!Array.isArray(institutions?.items)||institutions.items.filter(i=>i.id===org&&i.status==='active'&&!i.parent_institution_id).length!==1)fail(403,'Organização piloto indisponível.');
 return {organizationId:org,subject:v.user_id,role:'master'};
}
async function body(req){if(!/^application\/json(?:;|$)/i.test(req.headers.get('Content-Type')||''))fail(415,'Envie JSON.');const rd=req.body?.getReader();if(!rd)fail(400,'Dados obrigatórios.');let bytes=0,text='';const decoder=new TextDecoder('utf-8',{fatal:true});try{while(true){const {done,value}=await rd.read();if(done)break;bytes+=value.length;if(bytes>120000){await rd.cancel();fail(413,'Cardápio excede o limite.')}text+=decoder.decode(value,{stream:true})}return JSON.parse(text+decoder.decode())}catch(e){if(e instanceof HttpError)throw e;fail(400,'Dados inválidos.')}}
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys;
export function checkedCommand(p){
 if(!exact(p,'active,id,menu,revision,slug')||!isUuid(p.id)||typeof p.active!=='boolean'||!Number.isInteger(p.revision)||p.revision<0||p.revision>=2147483646||typeof p.slug!=='string'||!/^[a-z0-9][a-z0-9-]{2,62}$/.test(p.slug))fail(400,'Confira os dados do estabelecimento.');
 let menu;try{menu=validateMenu(p.menu);if(menu.revision!==p.revision+1)fail(400,'Revisão incompatível.')}catch(e){if(e instanceof HttpError)throw e;fail(400,e instanceof RangeError?e.message:'Cardápio inválido.')}
 const serialized=JSON.stringify(menu);if(new TextEncoder().encode(serialized).length>100000)fail(413,'Cardápio excede o limite.');
 return {id:p.id.toLowerCase(),slug:p.slug,revision:p.revision,active:p.active,menu,serialized};
}
async function getCatalog(sql,s){const [,rows]=await sql.transaction([scope(sql,s.organizationId),sql`SELECT u.id,u.slug,u.active,u.public_enabled AS "publicEnabled",u.current_revision AS revision,m.document AS menu,u.updated_at AS "updatedAt" FROM anna_food.units u JOIN anna_food.menu_revisions m ON m.organization_id=u.organization_id AND m.unit_id=u.id AND m.revision=u.current_revision WHERE u.organization_id=${s.organizationId}::uuid ORDER BY m.document->>'name',u.id LIMIT 50`]);return{role:s.role,organizationId:s.organizationId,units:rows,publicOrders:false}}
async function saveCatalog(sql,s,p){
 const c=checkedCommand(p),o=s.organizationId;
 try{
 const query=c.revision===0?sql`WITH ins AS(INSERT INTO anna_food.units(organization_id,id,slug,active,current_revision,created_by) SELECT ${o}::uuid,${c.id}::uuid,${c.slug},${c.active},1,${s.subject}::uuid WHERE (SELECT count(*) FROM anna_food.units WHERE organization_id=${o}::uuid)<50 ON CONFLICT DO NOTHING RETURNING organization_id,id,current_revision), rev AS(INSERT INTO anna_food.menu_revisions(organization_id,unit_id,revision,document,changed_by) SELECT organization_id,id,current_revision,${c.serialized}::jsonb,${s.subject}::uuid FROM ins RETURNING unit_id,revision) SELECT unit_id AS id,revision FROM rev`:sql`WITH changed AS(UPDATE anna_food.units SET active=${c.active},slug=${c.slug},current_revision=current_revision+1,updated_at=clock_timestamp() WHERE organization_id=${o}::uuid AND id=${c.id}::uuid AND current_revision=${c.revision} AND NOT public_enabled RETURNING organization_id,id,current_revision),rev AS(INSERT INTO anna_food.menu_revisions(organization_id,unit_id,revision,document,changed_by) SELECT organization_id,id,current_revision,${c.serialized}::jsonb,${s.subject}::uuid FROM changed RETURNING unit_id,revision), revoked AS(UPDATE anna_food.pilot_guest_links l SET revoked_at=clock_timestamp() WHERE l.organization_id=${o}::uuid AND l.unit_id=${c.id}::uuid AND l.revoked_at IS NULL AND EXISTS(SELECT 1 FROM changed) AND (${c.active}::boolean=false OR ${c.menu.accepting}::boolean=false OR ${c.slug} NOT LIKE 'cozinha-ficticia-%' OR ${c.menu.name} NOT ILIKE '%fictícia%') RETURNING l.id), revoked_team AS (UPDATE anna_food.pilot_team_grants g SET revoked_at=clock_timestamp() WHERE g.organization_id=${o}::uuid AND g.unit_id=${c.id}::uuid AND g.revoked_at IS NULL AND EXISTS(SELECT 1 FROM changed) AND (${c.active}::boolean=false OR ${c.slug} NOT LIKE 'cozinha-ficticia-%' OR ${c.menu.name} NOT ILIKE '%fictícia%') RETURNING g.subject_id) SELECT unit_id AS id,revision FROM rev`;
 const [,,rows]=await sql.transaction([scope(sql,o),sql`SELECT pg_advisory_xact_lock(hashtext(${o}))`,query]);if(rows.length!==1)fail(409,'Atualize o catálogo: registro ou revisão já existe.');return {saved:true,id:rows[0].id,revision:rows[0].revision,publicEnabled:false};
 }catch(e){if(e instanceof HttpError)throw e;if(e?.code==='23505'||e?.code==='40001')fail(409,'Identificador já existe ou edição concorrente. Atualize o catálogo.');throw e;}
}
export function makeWorker({createSql=neon,authorize=authorizeMaster,clock=()=>new Date()}={}){return{async fetch(request,env){try{const url=new URL(request.url),origin=request.headers.get('Origin');if(origin&&origin!==ORIGIN)fail(403,'Origem não autorizada.');if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Max-Age':'600'}});
 if(url.pathname==='/health'&&request.method==='GET')return send({service:'anna-food',version:VERSION,access:'master-pilot',publicOrders:'disabled',status:env.DATABASE_URL&&env.MASTER_AUTH?'configured':'setup'});
 if(url.pathname==='/health/db'&&request.method==='GET'){if(!env.DATABASE_URL)fail(503,'Banco ainda não configurado.');const sql=createSql(env.DATABASE_URL);const r=await sql`SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='anna_food' AND table_name IN('units','menu_revisions','pilot_orders','pilot_order_events','pilot_guest_links','pilot_comandas','pilot_team_grants','pilot_account_splits','pilot_recipe_revisions','pilot_production_plans','pilot_payment_events','pilot_ifood_lab_runs','pilot_ifood_lab_events','pilot_table_requests','pilot_ingredient_movements','pilot_delivery_assignments')`;if(r[0]?.n!==16)fail(503,'Banco não preparado.');return send({service:'anna-food',version:VERSION,database:'ok',publicOrders:'disabled'})}
 if(['/v1/pilot/guest/menu','/v1/pilot/guest/submit','/v1/pilot/table/menu','/v1/pilot/table/submit'].includes(url.pathname)){if(request.method!=='POST')fail(405,'Método não autorizado.');if(origin!==ORIGIN)fail(403,'Origem não autorizada.');if(!isUuid(env.PILOT_ORGANIZATION_ID)||!env.DATABASE_URL||!env.GUEST_LIMIT?.limit)fail(503,'Piloto indisponível.');const limit=await env.GUEST_LIMIT.limit({key:'food-guest:'+(request.headers.get('CF-Connecting-IP')||'unknown')});if(!limit.success)fail(429,'Aguarde antes de tentar novamente.');const data=await body(request),sql=createSql(env.DATABASE_URL);return send(await (url.pathname.includes('/table/')?(url.pathname.endsWith('/menu')?tableQrMenu(sql,env.PILOT_ORGANIZATION_ID,data,clock):tableQrSubmit(sql,env.PILOT_ORGANIZATION_ID,data,clock)):(url.pathname.endsWith('/menu')?guestMenu(sql,env.PILOT_ORGANIZATION_ID,data,clock):guestSubmit(sql,env.PILOT_ORGANIZATION_ID,data,clock))));}
 if(url.pathname.startsWith('/v1/team/')){
 const k=url.pathname.slice('/v1/team/'.length),read=request.method==='GET';if(!['catalog','comandas','comandas/detail','comandas/open','comandas/close','orders','orders/submit','orders/status','split','split/save','payments','payments/detail','payments/record','table-qr','table-qr/issue','table-qr/decide'].includes(k))fail(404,'Rota indisponível.');
 if(!['GET','POST'].includes(request.method))fail(405,'Método não autorizado.');
 const reading=['catalog','comandas','comandas/detail','orders','split','payments','payments/detail','table-qr'].includes(k);if(read!==reading)fail(405,'Método não autorizado.');if(!env.DATABASE_URL)fail(503,'Banco indisponível.');
 const baseSql=createSql(env.DATABASE_URL),p=read?null:await body(request),u=k==='catalog'?null:read?url.searchParams.get('unit'):p?.unitId;
 if(k!=='catalog'&&!isUuid(u))fail(400,'Selecione o estabelecimento.');
 const s=await teamScope(request,env,baseSql,u),sql=guardedTeamSql(baseSql,s);
 if(k==='catalog')return send(await teamCatalog(sql,s));
 const role=s.role;
 if(k==='table-qr'&&role==='waiter')return send(await listTableQr(sql,s,u,url.searchParams.get('id')));
 if(k==='table-qr/issue'&&role==='waiter')return send(await issueTableQr(sql,s,p));
 if(k==='table-qr/decide'&&role==='waiter')return send(await decideTableQr(sql,s,p,clock));
 if(k==='comandas'&&['waiter','cashier'].includes(role))return send(await listComandas(sql,s,u));
 if(k==='comandas/detail'&&['waiter','cashier'].includes(role)){const d=await comandaDetail(sql,s,u,url.searchParams.get('id'));if(role==='waiter')d.drafts=[];return send(d);}
 if(k==='comandas/open'&&role==='waiter')return send(await openComanda(sql,s,p));
 if(k==='orders/submit'&&role==='waiter'){if(p.channel!=='table'||!isUuid(p.comandaId))fail(400,'Envie um pedido para uma mesa aberta.');return send(await submitPilotOrder(sql,s,p,clock));}
 if(k==='orders'&&role==='kitchen')return send(await listPilotOrders(sql,s,u,'active'));
 if(k==='orders/status'&&role==='kitchen'){if(p.status==='canceled')fail(403,'Cancelamento reservado ao Master.');return send(await transitionPilotOrder(sql,s,p,clock));}
 if(k==='comandas/close'&&role==='cashier')return send(await closeComanda(sql,s,p));
 if(k==='split'&&role==='cashier')return send(await getSplit(sql,s,u,url.searchParams.get('id')));
 if(k==='payments'&&role==='cashier')return send(await paymentReport(sql,s,u,url.searchParams.get('day')));
 if(k==='payments/detail'&&role==='cashier')return send(await paymentDetail(sql,s,u,url.searchParams.get('kind'),url.searchParams.get('id')));
 if(k==='payments/record'&&role==='cashier')return send(await recordPayment(sql,s,p));
 if(k==='split/save'&&role==='cashier')return send(await saveSplit(sql,s,p));
 fail(403,'Função não autorizada.');
 }
 if(!['/v1/admin/catalog','/v1/admin/catalog/save','/v1/admin/pilot-orders','/v1/admin/pilot-orders/submit','/v1/admin/pilot-orders/status','/v1/admin/guest-link','/v1/admin/guest-link/issue','/v1/admin/guest-link/revoke','/v1/admin/comandas','/v1/admin/comandas/open','/v1/admin/comandas/close','/v1/admin/comandas/detail','/v1/admin/team','/v1/admin/team/grant','/v1/admin/team/revoke','/v1/admin/split','/v1/admin/split/save','/v1/admin/production','/v1/admin/production/recipes','/v1/admin/production/plan','/v1/admin/production/complete','/v1/admin/production/indicators','/v1/admin/fulfillment','/v1/admin/payments','/v1/admin/payments/detail','/v1/admin/payments/record','/v1/admin/fiscal-preview','/v1/admin/ifood-lab','/v1/admin/ifood-lab/detail','/v1/admin/ifood-lab/run','/v1/admin/backup','/v1/admin/table-qr','/v1/admin/table-qr/issue','/v1/admin/table-qr/decide','/v1/admin/ingredients','/v1/admin/ingredients/record','/v1/admin/ingredients/consume','/v1/admin/delivery','/v1/admin/delivery/assign'].includes(url.pathname))fail(404,'Rota indisponível.');
 const s=await authorize(request,env);if(s.role!=='master'||!isUuid(s.organizationId)||!isUuid(s.subject)||s.organizationId!==env.PILOT_ORGANIZATION_ID)fail(403,'Organização não autorizada.');
 if(!env.DATABASE_URL)fail(503,'Banco ainda não configurado.');const sql=createSql(env.DATABASE_URL);
 if(url.pathname==='/v1/admin/delivery'&&request.method==='GET')return send(await deliveryBoard(sql,s,url.searchParams.get('unit'),url.searchParams.get('day')));
 if(url.pathname==='/v1/admin/delivery/assign'&&request.method==='POST')return send(await assignDelivery(sql,s,await body(request)));
 if(url.pathname==='/v1/admin/ingredients'&&request.method==='GET')return send(await ingredientStatus(sql,s,url.searchParams.get('unit')));
 if(url.pathname==='/v1/admin/ingredients/record'&&request.method==='POST')return send(await recordIngredient(sql,s,await body(request)));
 if(url.pathname==='/v1/admin/ingredients/consume'&&request.method==='POST')return send(await consumePlan(sql,s,await body(request)));
 if(url.pathname==='/v1/admin/table-qr'&&request.method==='GET')return send(await listTableQr(sql,s,url.searchParams.get('unit'),url.searchParams.get('id')));
 if(url.pathname==='/v1/admin/table-qr/issue'&&request.method==='POST')return send(await issueTableQr(sql,s,await body(request)));
 if(url.pathname==='/v1/admin/table-qr/decide'&&request.method==='POST')return send(await decideTableQr(sql,s,await body(request),clock));
 if(url.pathname==='/v1/admin/backup'&&request.method==='GET')return send(await foodBackup(sql,s,url.searchParams.get('unit'),clock));
 if(url.pathname==='/v1/admin/ifood-lab'&&request.method==='GET')return send(await listIfoodRuns(sql,s,url.searchParams.get('unit')));
 if(url.pathname==='/v1/admin/ifood-lab/detail'&&request.method==='GET')return send(await getIfoodRun(sql,s,url.searchParams.get('unit'),url.searchParams.get('id')));
 if(url.pathname==='/v1/admin/ifood-lab/run'&&request.method==='POST')return send(await runIfoodLab(sql,s,await body(request),clock));
 if(url.pathname==='/v1/admin/fiscal-preview'&&request.method==='GET')return send(await fiscalPreview(sql,s,url.searchParams.get('unit'),url.searchParams.get('kind'),url.searchParams.get('id')));
 if(url.pathname==='/v1/admin/payments'&&request.method==='GET')return send(await paymentReport(sql,s,url.searchParams.get('unit'),url.searchParams.get('day')));
 if(url.pathname==='/v1/admin/payments/detail'&&request.method==='GET')return send(await paymentDetail(sql,s,url.searchParams.get('unit'),url.searchParams.get('kind'),url.searchParams.get('id')));
 if(url.pathname==='/v1/admin/payments/record'&&request.method==='POST')return send(await recordPayment(sql,s,await body(request)));
 if(url.pathname==='/v1/admin/fulfillment'&&request.method==='GET')return send(await fulfillmentReport(sql,s,url.searchParams.get('unit'),url.searchParams.get('day')));
 if(url.pathname==='/v1/admin/production/indicators'&&request.method==='GET')return send(await productionIndicators(sql,s,url.searchParams.get('unit'),url.searchParams.get('day')));
 if(url.pathname==='/v1/admin/production'&&request.method==='GET')return send(await getProduction(sql,s,url.searchParams.get('unit')));
 if(url.pathname==='/v1/admin/production/recipes'&&request.method==='POST')return send(await saveRecipes(sql,s,await body(request)));
 if(url.pathname==='/v1/admin/production/plan'&&request.method==='POST')return send(await planProduction(sql,s,await body(request)));
 if(url.pathname==='/v1/admin/production/complete'&&request.method==='POST')return send(await completeProduction(sql,s,await body(request)));
 if(url.pathname==='/v1/admin/team'&&request.method==='GET')return send(await listGrants(sql,s,url.searchParams.get('unit')));
 if(url.pathname==='/v1/admin/team/grant'&&request.method==='POST')return send(await grantTeam(request,env,sql,s,await body(request)));
 if(url.pathname==='/v1/admin/team/revoke'&&request.method==='POST')return send(await revokeTeam(sql,s,await body(request)));
 if(url.pathname==='/v1/admin/split'&&request.method==='GET')return send(await getSplit(sql,s,url.searchParams.get('unit'),url.searchParams.get('id')));
 if(url.pathname==='/v1/admin/split/save'&&request.method==='POST')return send(await saveSplit(sql,s,await body(request)));
 if(url.pathname==='/v1/admin/comandas'&&request.method==='GET')return send(await listComandas(sql,s,url.searchParams.get('unit')));
 if(url.pathname==='/v1/admin/comandas/detail'&&request.method==='GET')return send(await comandaDetail(sql,s,url.searchParams.get('unit'),url.searchParams.get('id')));
 if(url.pathname==='/v1/admin/comandas/open'&&request.method==='POST')return send(await openComanda(sql,s,await body(request)));
 if(url.pathname==='/v1/admin/comandas/close'&&request.method==='POST')return send(await closeComanda(sql,s,await body(request)));
 if(url.pathname==='/v1/admin/catalog'&&request.method==='GET')return send(await getCatalog(sql,s));
 if(url.pathname==='/v1/admin/catalog/save'&&request.method==='POST')return send(await saveCatalog(sql,s,await body(request)));
 if(url.pathname==='/v1/admin/pilot-orders'&&request.method==='GET')return send(await listPilotOrders(sql,s,url.searchParams.get('unit'),url.searchParams.get('view')||'all'));
 if(url.pathname==='/v1/admin/pilot-orders/submit'&&request.method==='POST')return send(await submitPilotOrder(sql,s,await body(request),clock));
 if(url.pathname==='/v1/admin/pilot-orders/status'&&request.method==='POST')return send(await transitionPilotOrder(sql,s,await body(request),clock));
 if(url.pathname==='/v1/admin/guest-link'&&request.method==='GET')return send(await guestLinkState(sql,s,url.searchParams.get('unit')));
 if(url.pathname==='/v1/admin/guest-link/issue'&&request.method==='POST'){if(!env.GUEST_LIMIT?.limit)fail(503,'Proteção do piloto ainda indisponível.');return send(await issueGuestLink(sql,s,await body(request)));}
 if(url.pathname==='/v1/admin/guest-link/revoke'&&request.method==='POST')return send(await revokeGuestLink(sql,s,await body(request)));
 fail(405,'Método não autorizado.');
 }catch(e){return send({error:(e instanceof HttpError||e instanceof OrderError)?e.message:'Operação indisponível. Nenhuma confirmação emitida.'},(e instanceof HttpError||e instanceof OrderError)?e.status:503)}}}}
export default makeWorker();
