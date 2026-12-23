import express from 'express';
import pg from 'pg';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import {createHmac,randomBytes} from 'node:crypto';
import {createAuthority,AccessError,uuid as isUuid} from './authority.js';
import {pathToFileURL} from 'node:url';
export function createApp({pool,authority,secret}){
const app=express();
app.disable('x-powered-by');app.set('trust proxy',1);app.use(helmet());app.use(express.json({limit:'16kb'}));
const portal='https://annaone.com.br';
app.use('/api',(req,res,next)=>{
 const origin=req.get('origin');
 if(origin&&origin!==portal)return res.status(403).json({error:'Origem não autorizada'});
 if(origin===portal){res.set('Access-Control-Allow-Origin',portal);res.set('Vary','Origin');res.set('Access-Control-Allow-Headers','Authorization, Content-Type, X-Organization-Id');res.set('Access-Control-Allow-Methods','GET, POST, PATCH, OPTIONS')}
 res.set('Cache-Control','no-store');if(req.method==='OPTIONS')return res.sendStatus(204);next();
});
app.use('/api',rateLimit({windowMs:60000,limit:120,standardHeaders:'draft-8',legacyHeaders:false}));
const sign=v=>createHmac('sha256',secret).update(v).digest('hex');
const fail=(res,code,message)=>res.status(code).json({error:message});
const staffRoles=['recepcao','apoio','portaria'];
async function scoped(org,fn){const c=await pool.connect();try{await c.query('BEGIN');await c.query("SET LOCAL TIME ZONE 'America/Fortaleza'");await c.query("SELECT set_config('reception.organization_id',$1,true)",[org]);const result=await fn(c);await c.query('COMMIT');return result}catch(e){await c.query('ROLLBACK').catch(()=>{});throw e}finally{c.release()}}
async function actor(c,id,name){
 await c.query("INSERT INTO reception.usuarios(identidade_externa,nome,perfil,ativo) VALUES($1,$2,'recepcao',true) ON CONFLICT(identidade_externa) DO NOTHING",[id,name.slice(0,150)]);
 const r=await c.query('SELECT id,nome FROM reception.usuarios WHERE identidade_externa=$1',[id]);if(!r.rows.length)throw Error('actor_missing');return r.rows[0];
}
function centralAdmin(x){return x.central_role==='master'||x.central_role==='institution_admin'}
async function effective(c,ctx,id){
 if(centralAdmin(ctx))return 'admin';
 const r=await c.query('SELECT o.perfil FROM reception.usuario_organizacoes o JOIN reception.usuarios u ON u.id=o.usuario_id WHERE u.identidade_externa=$1 AND o.ativo',[id]);return staffRoles.includes(r.rows[0]?.perfil)?r.rows[0].perfil:null;
}
const error=(res,e)=>{if(e instanceof AccessError)return fail(res,e.status,e.message);if(['23505','23503','23514','22P02'].includes(e?.code))return fail(res,409,'Dados em conflito, inválidos ou fora da organização');console.error('reception',e?.code||e?.name||'error');return fail(res,500,'Erro interno')};
function secured(roles,handler){return async(req,res)=>{
 try{
  const id=await authority.identity(req),org=req.get('x-organization-id')?.toLowerCase();if(!isUuid(org))return fail(res,400,'Selecione uma organização');
  const ctx=(await authority.contexts(id,org)).find(x=>x.organization_id===org);if(!ctx)return fail(res,403,'Organização não autorizada');
  // Capture JSON until the transaction has committed. No privileged query runs outside the scoped transaction.
  let status=200,payload;const reply={status(n){status=n;return this},json(x){payload=x;return this},set(){return this}};
  await scoped(org,async c=>{
   req.db=c;req.organization=org;req.centralId=id;const perfil=await effective(c,ctx,id);
   if(!perfil||!roles.includes(perfil))throw new AccessError(403,'Perfil operacional não autorizado nesta organização');
   const u=await actor(c,id,ctx.user_name);req.user={...u,perfil,master:ctx.is_master,organization:org};
   await handler(req,reply);if(payload===undefined)throw Error('missing_response');if(status>=400)throw new AccessError(status,payload?.error||'Operação recusada');
  });
  return res.status(status).json(payload);
 }catch(e){return error(res,e)}
}}
app.get('/api/health',(_req,res)=>res.json({status:'online',version:'0.2.0'}));
app.get('/api/context',async(req,res)=>{try{
 const id=await authority.identity(req),contexts=await authority.contexts(id);const organizations=[];
 for(const x of contexts){const role=await scoped(x.organization_id,c=>effective(c,x,id));organizations.push({id:x.organization_id,name:x.organization_name,role,master:x.is_master})}
 res.json({organizations});
}catch(e){return error(res,e)}});
app.get('/api/me',secured(['admin',...staffRoles],async(req,res)=>res.json({user:req.user})));
app.get('/api/usuarios',secured(['admin'],async(req,res)=>{
 const r=await req.db.query("SELECT u.id,u.nome,o.perfil,o.ativo,o.updated_at AS criado_em,true AS vinculado FROM reception.usuario_organizacoes o JOIN reception.usuarios u ON u.id=o.usuario_id ORDER BY u.nome LIMIT 250");res.json(r.rows);
}));
app.post('/api/usuarios',secured(['admin'],async(req,res)=>{
 const email=String(req.body?.email||'').trim().toLowerCase(),perfil=req.body?.perfil;
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||!staffRoles.includes(perfil))return fail(res,400,'Informe conta central e perfil operacional válidos');
 const target=await authority.candidate(req.centralId,req.organization,email);if(!target||!isUuid(target.user_id))return fail(res,403,'Usuário sem autorização central nesta organização');
 const u=await actor(req.db,target.user_id,target.user_name);
 const r=await req.db.query('INSERT INTO reception.usuario_organizacoes(usuario_id,perfil,updated_by) VALUES($1,$2,$3) ON CONFLICT(organization_id,usuario_id) DO NOTHING RETURNING usuario_id',[u.id,perfil,req.user.id]);
 if(!r.rows[0])return fail(res,409,'Perfil operacional já registrado');res.status(201).json({id:u.id,nome:u.nome,perfil});
}));
app.patch('/api/usuarios/:id',secured(['admin'],async(req,res)=>{
 const {perfil,ativo}=req.body||{};if(!isUuid(req.params.id)||!staffRoles.includes(perfil)||typeof ativo!=='boolean')return fail(res,400,'Perfil ou situação inválidos');
 const r=await req.db.query('UPDATE reception.usuario_organizacoes SET perfil=$2,ativo=$3,updated_by=$4,updated_at=now() WHERE usuario_id=$1 RETURNING usuario_id',[req.params.id,perfil,ativo,req.user.id]);
 if(!r.rows[0])return fail(res,404,'Vínculo operacional não encontrado');res.json({ok:true});
}));
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const nameOk=x=>typeof x==='string'&&x.trim().length>=2&&x.trim().length<=150;
app.get('/api/cadastros',secured(['admin'],async(req,res)=>{
 const [t,a,r,l]=await Promise.all([
  req.db.query('SELECT id,identificacao,ano_letivo,turno,setor_apoio FROM reception.turmas ORDER BY ano_letivo DESC,identificacao LIMIT 500'),
  req.db.query('SELECT id,nome,matricula,turma_id,ativo FROM reception.alunos ORDER BY nome LIMIT 500'),
  req.db.query('SELECT id,nome,telefone FROM reception.responsaveis ORDER BY nome LIMIT 500'),
  req.db.query('SELECT aluno_id,responsavel_id,autorizada,exige_conferencia,referencia_documental,valida_de,valida_ate FROM reception.autorizacoes_retirada ORDER BY atualizado_em DESC LIMIT 1000')
 ]);
 res.set('Cache-Control','no-store');res.json({turmas:t.rows,alunos:a.rows,responsaveis:r.rows,autorizacoes:l.rows});
}));
app.post('/api/turmas',secured(['admin'],async(req,res)=>{
 const {identificacao,ano_letivo,turno}=req.body||{};
 if(!nameOk(identificacao)||!Number.isInteger(ano_letivo)||ano_letivo<2020||ano_letivo>2100||!['Manhã','Tarde','Noite','Integral'].includes(turno))return fail(res,400,'Dados de turma inválidos');
 const x=await req.db.query('INSERT INTO reception.turmas(identificacao,ano_letivo,turno) VALUES($1,$2,$3) RETURNING id',[identificacao.trim(),ano_letivo,turno]);res.status(201).json(x.rows[0])
}));
app.post('/api/alunos-cadastro',secured(['admin'],async(req,res)=>{
 const {nome,matricula,turma_id}=req.body||{};
 if(!nameOk(nome)||!uuid.test(String(turma_id||''))||typeof matricula!=='string'||matricula.length>60)return fail(res,400,'Dados de aluno inválidos');
 const x=await req.db.query('INSERT INTO reception.alunos(nome,matricula,turma_id) VALUES($1,$2,$3) RETURNING id',[nome.trim(),matricula.trim()||null,turma_id]);res.status(201).json(x.rows[0])
}));
app.post('/api/responsaveis-cadastro',secured(['admin'],async(req,res)=>{
 const {nome,telefone}=req.body||{};
 if(!nameOk(nome)||typeof telefone!=='string'||telefone.length>30)return fail(res,400,'Dados de responsável inválidos');
 const x=await req.db.query('INSERT INTO reception.responsaveis(nome,telefone) VALUES($1,$2) RETURNING id',[nome.trim(),telefone.trim()||null]);res.status(201).json(x.rows[0])
}));
app.post('/api/autorizacoes-cadastro',secured(['admin'],async(req,res)=>{
 const {aluno_id,responsavel_id,referencia_documental,exige_conferencia}=req.body||{};
 if(!uuid.test(String(aluno_id||''))||!uuid.test(String(responsavel_id||''))||typeof referencia_documental!=='string'||referencia_documental.trim().length<5||referencia_documental.length>300||typeof exige_conferencia!=='boolean')return fail(res,400,'Referência documental e vínculo válidos são obrigatórios');
 const x=await req.db.query("INSERT INTO reception.autorizacoes_retirada(aluno_id,responsavel_id,autorizada,exige_conferencia,referencia_documental,atualizado_por) VALUES($1,$2,false,$3,$4,$5) ON CONFLICT(aluno_id,responsavel_id) DO UPDATE SET autorizada=false,exige_conferencia=EXCLUDED.exige_conferencia,referencia_documental=EXCLUDED.referencia_documental,atualizado_por=EXCLUDED.atualizado_por,atualizado_em=now() RETURNING id,autorizada",[aluno_id,responsavel_id,exige_conferencia,referencia_documental.trim(),req.user.id]);res.status(201).json(x.rows[0])
}));
app.patch('/api/autorizacoes-cadastro',secured(['admin'],async(req,res)=>{
 const {aluno_id,responsavel_id,autorizada}=req.body||{};
 if(!uuid.test(String(aluno_id||''))||!uuid.test(String(responsavel_id||''))||typeof autorizada!=='boolean')return fail(res,400,'Dados inválidos');
 const x=await req.db.query('UPDATE reception.autorizacoes_retirada SET autorizada=$3,atualizado_por=$4,atualizado_em=now() WHERE aluno_id=$1 AND responsavel_id=$2 AND referencia_documental IS NOT NULL RETURNING id,autorizada',[aluno_id,responsavel_id,autorizada,req.user.id]);
 if(!x.rows[0])return fail(res,404,'Vínculo sem documentação não encontrado');res.json(x.rows[0])
}));
app.get('/api/alunos',secured(['apoio','admin','recepcao'],async(req,res)=>{const q=String(req.query.q||'').trim();if(q.length<2)return res.json([]);const x=await req.db.query('SELECT a.id,a.nome,t.identificacao turma FROM reception.alunos a LEFT JOIN reception.turmas t ON t.id=a.turma_id WHERE a.ativo=true AND a.nome ILIKE $1 ORDER BY a.nome LIMIT 20',['%'+q+'%']);res.json(x.rows)}));
app.get('/api/responsaveis/:id',secured(['apoio','admin','recepcao'],async(req,res)=>{const x=await req.db.query("SELECT r.id,r.nome,ar.exige_conferencia FROM reception.autorizacoes_retirada ar JOIN reception.responsaveis r ON r.id=ar.responsavel_id WHERE ar.aluno_id=$1 AND ar.autorizada AND (ar.valida_de IS NULL OR ar.valida_de<=CURRENT_DATE) AND (ar.valida_ate IS NULL OR ar.valida_ate>=CURRENT_DATE) ORDER BY r.nome",[req.params.id]);res.json(x.rows)}));
app.post('/api/liberacoes',secured(['apoio','admin'],async(req,res)=>{const {aluno_id,responsavel_id,motivo,presencial}=req.body||{};if(presencial!==true||!uuid.test(String(aluno_id||''))||!uuid.test(String(responsavel_id||''))||!String(motivo||'').trim()||String(motivo).length>500)return fail(res,400,'Conferência presencial e motivo obrigatórios');const c=req.db,code=randomBytes(9).toString('base64url').toUpperCase();try{const ar=await c.query("SELECT ar.id FROM reception.autorizacoes_retirada ar JOIN reception.alunos a ON a.id=ar.aluno_id WHERE a.ativo AND ar.aluno_id=$1 AND ar.responsavel_id=$2 AND ar.autorizada AND NOT ar.exige_conferencia AND (ar.valida_de IS NULL OR ar.valida_de<=CURRENT_DATE) AND (ar.valida_ate IS NULL OR ar.valida_ate>=CURRENT_DATE) FOR UPDATE OF ar",[aluno_id,responsavel_id]);if(!ar.rows[0]){return fail(res,409,'Responsável sem autorização válida')}const x=await c.query("INSERT INTO reception.liberacoes(aluno_id,responsavel_id,autorizacao_id,emitida_por,codigo_hash,motivo,expira_em) VALUES($1,$2,$3,$4,$5,$6,now()+interval '2 hours') RETURNING id,expira_em",[aluno_id,responsavel_id,ar.rows[0].id,req.user.id,sign(code),String(motivo).trim()]);await c.query("INSERT INTO reception.historico_operacoes(liberacao_id,usuario_id,acao) VALUES($1,$2,'emissao')",[x.rows[0].id,req.user.id]);res.json({...x.rows[0],code})}catch(e){throw e}}));
app.post('/api/validar',secured(['portaria','admin'],async(req,res)=>{const code=String(req.body?.code||'').trim().toUpperCase();if(!/^[A-Z0-9_-]{12}$/.test(code))return fail(res,400,'Código inválido');const x=await req.db.query('SELECT l.status,l.expira_em,l.motivo,a.nome aluno,r.nome responsavel,t.identificacao turma,(a.ativo AND EXISTS(SELECT 1 FROM reception.autorizacoes_retirada ar WHERE ar.id=l.autorizacao_id AND ar.autorizada AND NOT ar.exige_conferencia AND (ar.valida_de IS NULL OR ar.valida_de<=CURRENT_DATE) AND (ar.valida_ate IS NULL OR ar.valida_ate>=CURRENT_DATE))) AS autorizacao_valida FROM reception.liberacoes l JOIN reception.alunos a ON a.id=l.aluno_id JOIN reception.responsaveis r ON r.id=l.responsavel_id LEFT JOIN reception.turmas t ON t.id=a.turma_id WHERE l.codigo_hash=$1',[sign(code)]);if(!x.rows[0])return fail(res,404,'Código não encontrado');res.json({...x.rows[0],validavel:x.rows[0].status==='pendente'&&new Date(x.rows[0].expira_em)>new Date()&&x.rows[0].autorizacao_valida===true})}));
app.post('/api/confirmar',secured(['portaria','admin'],async(req,res)=>{const code=String(req.body?.code||'').trim().toUpperCase();if(!/^[A-Z0-9_-]{12}$/.test(code)||req.body?.conferido!==true)return fail(res,400,'Conferência presencial obrigatória');const c=req.db;try{const x=await c.query("UPDATE reception.liberacoes l SET status='confirmada',confirmada_em=now(),confirmada_por=$2 WHERE codigo_hash=$1 AND status='pendente' AND expira_em>now() AND EXISTS(SELECT 1 FROM reception.alunos a WHERE a.id=l.aluno_id AND a.ativo) AND EXISTS(SELECT 1 FROM reception.autorizacoes_retirada ar WHERE ar.id=l.autorizacao_id AND ar.autorizada AND NOT ar.exige_conferencia AND (ar.valida_de IS NULL OR ar.valida_de<=CURRENT_DATE) AND (ar.valida_ate IS NULL OR ar.valida_ate>=CURRENT_DATE)) RETURNING id,confirmada_em",[sign(code),req.user.id]);if(!x.rows[0]){return fail(res,409,'Liberação inválida, expirada ou já utilizada')}await c.query("INSERT INTO reception.historico_operacoes(liberacao_id,usuario_id,acao) VALUES($1,$2,'saida_confirmada')",[x.rows[0].id,req.user.id]);res.json(x.rows[0])}catch(e){throw e}}));
app.get('/api/resumo',secured(['admin','recepcao','apoio','portaria'],async(req,res)=>{
 const x=await req.db.query(`SELECT
 count(*) FILTER (WHERE status='pendente' AND expira_em>now() AND criada_em >= (CURRENT_DATE AT TIME ZONE 'America/Fortaleza'))::int AS pendentes,
 count(*) FILTER (WHERE status='confirmada' AND confirmada_em >= (CURRENT_DATE AT TIME ZONE 'America/Fortaleza'))::int AS confirmadas,
 count(*) FILTER (WHERE criada_em >= (CURRENT_DATE AT TIME ZONE 'America/Fortaleza'))::int AS emitidas,
 count(*) FILTER (WHERE status='pendente' AND expira_em<=now() AND criada_em >= (CURRENT_DATE AT TIME ZONE 'America/Fortaleza'))::int AS expiradas
 FROM reception.liberacoes WHERE $1::boolean OR emitida_por=$2 OR confirmada_por=$2`,[req.user.perfil!=='apoio',req.user.id]);
 res.set('Cache-Control','no-store');res.json(x.rows[0]);
}));
app.get('/api/historico',secured(['apoio','recepcao','admin'],async(req,res)=>{const x=await req.db.query('SELECT l.status,l.criada_em,l.confirmada_em,a.nome aluno,r.nome responsavel FROM reception.liberacoes l JOIN reception.alunos a ON a.id=l.aluno_id JOIN reception.responsaveis r ON r.id=l.responsavel_id WHERE $1::boolean OR l.emitida_por=$2 ORDER BY l.criada_em DESC LIMIT 100',[req.user.perfil!=='apoio',req.user.id]);res.json(x.rows)}));
app.all('/api/{*path}',(_req,res)=>fail(res,404,'Rota não disponível'));
app.get('/{*path}',(_req,res)=>res.redirect(302,'https://annaone.com.br/reception/'));
app.use((err,req,res,next)=>error(res,err));
return app;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
const secret=process.env.SESSION_SECRET||'';
if(!process.env.DATABASE_URL||!process.env.RECEPTION_AUTHORITY_DATABASE_URL||secret.length<48)throw Error('Missing secure configuration');
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:true},max:5});
const centralPool=new pg.Pool({connectionString:process.env.RECEPTION_AUTHORITY_DATABASE_URL,ssl:{rejectUnauthorized:true},max:3});
createApp({pool,authority:createAuthority(centralPool),secret}).listen(Number(process.env.PORT||3000),'0.0.0.0');
}
