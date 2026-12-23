import express from 'express';
import pg from 'pg';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import {createHmac,randomBytes} from 'node:crypto';
import {createAuthority,AccessError,uuid as isUuid} from './authority.js';
import {pathToFileURL} from 'node:url';
import {createBridge,unitOk} from './integrations.js';
import {reasons,validity,proofFactory,attemptLimiter} from './withdrawal-security.js';
export function createApp({pool,authority,secret,bridge=null}){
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
   await c.query("SELECT set_config('reception.actor_id',$1,true)",[u.id]);
   await handler(req,reply);if(payload===undefined)throw Error('missing_response');if(status>=400)throw new AccessError(status,payload?.error||'Operação recusada');
  });
  return res.status(status).json(payload);
 }catch(e){return error(res,e)}
}}
app.get('/api/health',(_req,res)=>res.json({status:'online',version:'0.2.4'}));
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
  req.db.query('SELECT id,aluno_id,responsavel_id,autorizada,exige_conferencia,referencia_documental,valida_de::text,valida_ate::text,policy_revision FROM reception.autorizacoes_retirada ORDER BY atualizado_em DESC LIMIT 1000')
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
const authReason=async(req,reason)=>req.db.query("SELECT set_config('reception.audit_reason',$1,true)",[reason]);
const revisionOk=x=>typeof x==='string'&&/^[1-9][0-9]{0,15}$/.test(x)||Number.isSafeInteger(x)&&x>0;
function datesOf(body){try{return validity(body.valida_de,body.valida_ate)}catch{return null}}
app.post('/api/autorizacoes-cadastro',secured(['admin'],async(req,res)=>{
 const {aluno_id,responsavel_id,referencia_documental,exige_conferencia}=req.body||{},dates=datesOf(req.body||{});
 if(!uuid.test(String(aluno_id||''))||!uuid.test(String(responsavel_id||''))||typeof referencia_documental!=='string'||referencia_documental.trim().length<5||referencia_documental.length>300||typeof exige_conferencia!=='boolean'||!dates)return fail(res,400,'Referência documental, datas e vínculo válidos são obrigatórios');
 await authReason(req,'registro_documental');
 const x=await req.db.query("INSERT INTO reception.autorizacoes_retirada(aluno_id,responsavel_id,autorizada,exige_conferencia,referencia_documental,atualizado_por,valida_de,valida_ate) VALUES($1,$2,false,$3,$4,$5,$6,$7) ON CONFLICT(aluno_id,responsavel_id) DO NOTHING RETURNING id,autorizada,policy_revision",[aluno_id,responsavel_id,exige_conferencia,referencia_documental.trim(),req.user.id,...dates]);
 if(!x.rows[0])return fail(res,409,'Vínculo existente. Use Revisar vínculo, sem sobrescrever o registro.');
 res.status(201).json(x.rows[0]);
}));
app.patch('/api/autorizacoes-cadastro',secured(['admin'],async(req,res)=>{
 const {aluno_id,responsavel_id,action,reason,revision,referencia_documental,exige_conferencia}=req.body||{};
 if(!uuid.test(String(aluno_id||''))||!uuid.test(String(responsavel_id||''))||!revisionOk(revision)||!['approve','revoke','review'].includes(action))return fail(res,400,'Ação e revisão válidas são obrigatórias');
 const actionReason=action==='approve'?'documentacao_conferida':action==='review'?'revisao_documental':reason;
 if(action==='revoke'&&!reasons.includes(reason))return fail(res,400,'Selecione o motivo da revogação');
 await authReason(req,actionReason);
 let x;
 if(action==='review'){
  const dates=datesOf(req.body);
  if(typeof referencia_documental!=='string'||referencia_documental.trim().length<5||referencia_documental.length>300||typeof exige_conferencia!=='boolean'||!dates)return fail(res,400,'Revise documentação, condição e datas');
  x=await req.db.query("UPDATE reception.autorizacoes_retirada SET autorizada=false,exige_conferencia=$4,referencia_documental=$5,valida_de=$6,valida_ate=$7,atualizado_por=$8,atualizado_em=now() WHERE aluno_id=$1 AND responsavel_id=$2 AND policy_revision=$3 RETURNING id,autorizada,policy_revision",[aluno_id,responsavel_id,revision,exige_conferencia,referencia_documental.trim(),...dates,req.user.id]);
 }else{
  x=await req.db.query("UPDATE reception.autorizacoes_retirada ar SET autorizada=$4,atualizado_por=$5,atualizado_em=now() WHERE aluno_id=$1 AND responsavel_id=$2 AND policy_revision=$3 AND autorizada IS DISTINCT FROM $4::boolean AND (NOT $4::boolean OR (referencia_documental IS NOT NULL AND EXISTS(SELECT 1 FROM reception.alunos a WHERE a.id=ar.aluno_id AND a.ativo))) RETURNING id,autorizada,policy_revision",[aluno_id,responsavel_id,revision,action==='approve',req.user.id]);
 }
 if(!x.rows[0])return fail(res,409,'Vínculo alterado, duplicado ou indisponível. Atualize os cadastros.');
 res.json(x.rows[0]);
}));
app.get('/api/auditoria',secured(['admin'],async(req,res)=>{
 const offset=Number(req.query.offset||0);if(!Number.isSafeInteger(offset)||offset<0||offset>100000)return fail(res,400,'Página inválida');
 const r=await req.db.query("SELECT a.id,a.entity_type,a.entity_id,a.action,a.reason,a.details,a.occurred_at,u.nome actor FROM reception.auditoria_administrativa a JOIN reception.usuarios u ON u.id=a.actor_id ORDER BY a.occurred_at DESC,a.id DESC LIMIT 51 OFFSET $1",[offset]);
 res.json({items:r.rows.slice(0,50),hasMore:r.rows.length>50});
}));
app.get('/api/alunos',secured(['apoio','admin','recepcao'],async(req,res)=>{
 const q=String(req.query.q||'').trim();if(q.length<2)return res.json([]);if(q.length>150)return fail(res,400,'Busca muito longa');
 const x=await req.db.query('SELECT a.id,a.nome,t.identificacao turma FROM reception.alunos a LEFT JOIN reception.turmas t ON t.id=a.turma_id WHERE a.ativo=true AND a.nome ILIKE $1 ORDER BY a.nome LIMIT 20',['%'+q+'%']);res.json(x.rows);
}));
const validBase="ar.autorizada AND (ar.valida_de IS NULL OR ar.valida_de<=(clock_timestamp() AT TIME ZONE 'America/Fortaleza')::date) AND (ar.valida_ate IS NULL OR ar.valida_ate>=(clock_timestamp() AT TIME ZONE 'America/Fortaleza')::date)";
const extraTicket="EXISTS(SELECT 1 FROM reception.conferencias_adicionais ca JOIN reception.configuracao_conferencia cfg ON cfg.organization_id=ca.organization_id WHERE ca.id=l.conferencia_id AND ca.status='consumida' AND ca.policy_revision=ar.policy_revision AND ca.config_revision=cfg.revision AND cfg.enabled AND ca.approval_until>clock_timestamp())";
const ticketPolicy=validBase+" AND ((NOT ar.exige_conferencia AND l.conferencia_id IS NULL) OR (ar.exige_conferencia AND "+extraTicket+"))";
const occurrenceCategories=['identidade_divergente','documentacao_divergente','responsavel_diferente','codigo_indisponivel','desistencia','falha_operacional','seguranca','outro'];
const resolutionReasons=['encaminhada_administracao','procedimento_revisado','documentacao_regularizada','sem_acao_adicional','outro'];
const denyReasons=['identidade_nao_confirmada','documentacao_insuficiente','seguranca','outro'];
const proof=proofFactory(secret),attempt=attemptLimiter();
const unavailable='Código ou autorização indisponível. Confira com o Apoio.';
const limitValidation=(req,res)=>attempt(req.centralId+':'+req.organization)?true:(fail(res,429,'Limite de conferências atingido. Aguarde um minuto.'),false);
const config=async(c,locked=false)=>(await c.query("SELECT enabled,minutes,revision FROM reception.configuracao_conferencia"+(locked?" FOR UPDATE":""))).rows[0]||{enabled:false,minutes:15,revision:0};
async function lockPolicy(c,alunoId,responsavelId,authId=null){
 const ar=(await c.query("SELECT ar.id,ar.aluno_id,ar.responsavel_id,ar.policy_revision,ar.exige_conferencia FROM reception.autorizacoes_retirada ar WHERE "+(authId?"ar.id=$1":"ar.aluno_id=$1 AND ar.responsavel_id=$2")+" FOR UPDATE",authId?[authId]:[alunoId,responsavelId])).rows[0];
 if(!ar)return null;
 const a=(await c.query("SELECT ativo FROM reception.alunos WHERE id=$1 FOR UPDATE",[ar.aluno_id])).rows[0];
 const v=(await c.query("SELECT ("+validBase+") valid FROM reception.autorizacoes_retirada ar WHERE ar.id=$1",[ar.id])).rows[0];return a?.ativo&&v?.valid?ar:null;
}
const recordReview=(c,id,actor,action,reason=null)=>c.query("INSERT INTO reception.conferencia_eventos(conferencia_id,actor_id,action,reason) VALUES($1,$2,$3,$4)",[id,actor,action,reason]);
async function hasLiveRelease(c,aluno){return (await c.query("SELECT 1 FROM reception.liberacoes l JOIN reception.autorizacoes_retirada ar ON ar.id=l.autorizacao_id WHERE l.aluno_id=$1 AND l.status='pendente' AND l.expira_em>clock_timestamp() AND l.authorization_revision=ar.policy_revision AND "+ticketPolicy+" LIMIT 1",[aluno])).rows.length>0}
app.get('/api/conferencias',secured(['admin','apoio'],async(req,res)=>{
 const cfg=await config(req.db);
 const r=await req.db.query("SELECT ca.id,ca.aluno_id,ca.responsavel_id,a.nome aluno,r.nome responsavel,ca.status,ca.motivo,ca.created_at,ca.request_until,ca.approval_until,ca.decision_reason,ca.requested_by=$1 AS mine,CASE WHEN ca.status IN ('pendente','aprovada') AND (NOT COALESCE(cfg.enabled,false) OR ca.config_revision<>cfg.revision OR ca.policy_revision<>ar.policy_revision OR NOT a.ativo OR NOT ("+validBase+") OR NOT ar.exige_conferencia) THEN 'invalidada' WHEN ca.status='pendente' AND ca.request_until<=clock_timestamp() THEN 'expirada' WHEN ca.status='aprovada' AND ca.approval_until<=clock_timestamp() THEN 'expirada' ELSE ca.status END operational_status FROM reception.conferencias_adicionais ca JOIN reception.alunos a ON a.id=ca.aluno_id JOIN reception.responsaveis r ON r.id=ca.responsavel_id JOIN reception.autorizacoes_retirada ar ON ar.id=ca.autorizacao_id LEFT JOIN reception.configuracao_conferencia cfg ON cfg.organization_id=ca.organization_id WHERE $2::boolean OR ca.requested_by=$1 ORDER BY ca.created_at DESC LIMIT 100",[req.user.id,req.user.perfil==='admin']);
 res.json({settings:cfg,items:r.rows});
}));
app.get('/api/conferencias/config/historico',secured(['admin'],async(req,res)=>{const r=await req.db.query("SELECT e.reason,e.created_at,u.nome actor FROM reception.conferencia_eventos e JOIN reception.usuarios u ON u.id=e.actor_id WHERE e.action='configuracao' ORDER BY e.created_at DESC LIMIT 20");res.json(r.rows)}));
app.get('/api/conferencias/:id/eventos',secured(['admin','apoio'],async(req,res)=>{if(!uuid.test(req.params.id))return fail(res,400,'Identificador inválido');const r=await req.db.query("SELECT e.action,e.reason,e.created_at,u.nome actor FROM reception.conferencia_eventos e JOIN reception.conferencias_adicionais ca ON ca.id=e.conferencia_id JOIN reception.usuarios u ON u.id=e.actor_id WHERE ca.id=$1 AND ($2::boolean OR ca.requested_by=$3) ORDER BY e.created_at,e.id",[req.params.id,req.user.perfil==='admin',req.user.id]);res.json(r.rows)}));
app.patch('/api/conferencias/config',secured(['admin'],async(req,res)=>{
 const {enabled,minutes,revision}=req.body||{};if(typeof enabled!=='boolean'||!Number.isInteger(minutes)||minutes<5||minutes>30||!(/^\d{1,16}$/.test(String(revision))))return fail(res,400,'Configuração inválida');
 if(String(revision)==='0'){
  const row=(await req.db.query("INSERT INTO reception.configuracao_conferencia(enabled,minutes,updated_by) VALUES($1,$2,$3) ON CONFLICT(organization_id) DO NOTHING RETURNING revision",[enabled,minutes,req.user.id])).rows[0];
  if(!row)return fail(res,409,'Configuração mudou; atualize a tela');
  await recordReview(req.db,null,req.user.id,'configuracao',JSON.stringify({enabled,minutes,revision:String(row.revision)}));return res.json({ok:true});
 }
 const row=(await req.db.query("UPDATE reception.configuracao_conferencia SET enabled=$1,minutes=$2,revision=revision+CASE WHEN enabled IS DISTINCT FROM $1 OR minutes IS DISTINCT FROM $2 THEN 1 ELSE 0 END,updated_by=$3,updated_at=clock_timestamp() WHERE revision=$4 RETURNING revision",[enabled,minutes,req.user.id,revision])).rows[0];
 if(!row)return fail(res,409,'Configuração mudou; atualize a tela');
 await recordReview(req.db,null,req.user.id,'configuracao',JSON.stringify({enabled,minutes,revision:String(row.revision)}));res.json({ok:true});
}));
app.post('/api/conferencias',secured(['apoio','admin'],async(req,res)=>{
 const {aluno_id,responsavel_id,motivo,presencial}=req.body||{};
 if(!uuid.test(String(aluno_id||''))||!uuid.test(String(responsavel_id||''))||presencial!==true||typeof motivo!=='string'||!motivo.trim()||motivo.length>500)return fail(res,400,'Conferência presencial e motivo obrigatórios');
 const c=req.db,ar=await lockPolicy(c,aluno_id,responsavel_id),cfg=await config(c,true);
 if(!ar?.exige_conferencia||!cfg.enabled)return fail(res,409,'Conferência adicional não disponível');
 if(await hasLiveRelease(c,aluno_id))return fail(res,409,'Já existe liberação válida pendente');
 const existing=(await c.query("SELECT 1 FROM reception.conferencias_adicionais ca JOIN reception.autorizacoes_retirada ar ON ar.id=ca.autorizacao_id WHERE ca.aluno_id=$1 AND ca.config_revision=$2 AND ca.policy_revision=ar.policy_revision AND ("+validBase+") AND ar.exige_conferencia AND ((ca.status='pendente' AND ca.request_until>clock_timestamp()) OR (ca.status='aprovada' AND ca.approval_until>clock_timestamp())) LIMIT 1",[aluno_id,cfg.revision])).rows[0];
 if(existing)return fail(res,409,'Já existe uma solicitação de conferência vigente para o aluno');
 const x=(await c.query("INSERT INTO reception.conferencias_adicionais(aluno_id,responsavel_id,autorizacao_id,policy_revision,config_revision,requested_by,motivo,request_until) VALUES($1,$2,$3,$4,$5,$6,$7,clock_timestamp()+interval '30 minutes') RETURNING id,status",[aluno_id,responsavel_id,ar.id,ar.policy_revision,cfg.revision,req.user.id,motivo.trim()])).rows[0];
 await recordReview(c,x.id,req.user.id,'solicitada');res.status(201).json(x);
}));
app.patch('/api/conferencias/:id',secured(['admin','apoio'],async(req,res)=>{
 const action=req.body?.action,reason=req.body?.reason,id=req.params.id;
 if(!uuid.test(id)||!['approve','deny','cancel'].includes(action))return fail(res,400,'Ação inválida');
 if(action==='approve'&&(req.user.perfil!=='admin'||req.body?.identidade!==true||req.body?.documentacao!==true))return fail(res,403,'Aprovação exige Master/admin e dupla conferência');
 if(action==='deny'&&(req.user.perfil!=='admin'||!denyReasons.includes(reason)))return fail(res,403,'Negativa exige Master/admin e motivo');
 const c=req.db,row=(await c.query("SELECT id,autorizacao_id,requested_by FROM reception.conferencias_adicionais WHERE id=$1",[id])).rows[0];if(!row)return fail(res,404,'Conferência não encontrada');
 if(action==='approve'){
  if(row.requested_by===req.user.id)return fail(res,403,'A aprovação deve ser realizada por outro administrador autorizado');
  const ar=await lockPolicy(c,null,null,row.autorizacao_id),cfg=await config(c,true);
  if(!ar?.exige_conferencia||!cfg.enabled)return fail(res,409,'Autorização ou configuração indisponível');
  const x=(await c.query("UPDATE reception.conferencias_adicionais SET status='aprovada',reviewed_by=$2,reviewed_at=clock_timestamp(),approval_until=clock_timestamp()+($3::int*interval '1 minute'),decision_reason='identidade_documentacao_conferidas' WHERE id=$1 AND status='pendente' AND request_until>clock_timestamp() AND policy_revision=$4 AND config_revision=$5 RETURNING id,status",[id,req.user.id,cfg.minutes,ar.policy_revision,cfg.revision])).rows[0];
  if(!x)return fail(res,409,'Solicitação expirada, alterada ou já decidida');await recordReview(c,id,req.user.id,'aprovada','identidade_documentacao_conferidas');return res.json(x);
 }
 if(action==='cancel'&&req.user.perfil!=='admin'&&row.requested_by!==req.user.id)return fail(res,403,'Somente o solicitante ou administrador pode cancelar');
 const state=action==='deny'?'negada':'cancelada',why=action==='deny'?reason:'solicitacao_cancelada';
 const x=(await c.query("UPDATE reception.conferencias_adicionais SET status=$2,reviewed_by=$3,reviewed_at=clock_timestamp(),approval_until=NULL,decision_reason=$4 WHERE id=$1 AND (status='pendente' OR ($2='cancelada' AND status='aprovada')) RETURNING id,status",[id,state,req.user.id,why])).rows[0];
 if(!x)return fail(res,409,'Conferência não está aberta');await recordReview(c,id,req.user.id,state,why);res.json(x);
}));
app.get('/api/responsaveis/:id',secured(['apoio','admin','recepcao'],async(req,res)=>{
 if(!uuid.test(req.params.id))return fail(res,400,'Aluno inválido');
 const cfg=await config(req.db);
 const x=await req.db.query("SELECT r.id,r.nome,ar.exige_conferencia,CASE WHEN ar.exige_conferencia THEN $2::boolean ELSE true END AS disponivel FROM reception.autorizacoes_retirada ar JOIN reception.responsaveis r ON r.id=ar.responsavel_id JOIN reception.alunos a ON a.id=ar.aluno_id WHERE ar.aluno_id=$1 AND a.ativo AND "+validBase+" ORDER BY r.nome",[req.params.id,cfg.enabled]);res.json(x.rows);
}));
app.post('/api/liberacoes',secured(['apoio','admin'],async(req,res)=>{
 const {aluno_id,responsavel_id,motivo,presencial,conferencia_id}=req.body||{};
 if(presencial!==true||!uuid.test(String(aluno_id||''))||!uuid.test(String(responsavel_id||''))||(!conferencia_id&&(typeof motivo!=='string'||!motivo.trim()||motivo.length>500))||(conferencia_id&&!uuid.test(conferencia_id)))return fail(res,400,'Conferência presencial e motivo obrigatórios');
 const c=req.db,ar=await lockPolicy(c,aluno_id,responsavel_id),code=randomBytes(9).toString('base64url').toUpperCase();
 if(!ar)return fail(res,409,'Responsável sem autorização válida');
 if(await hasLiveRelease(c,aluno_id))return fail(res,409,'Já existe uma liberação válida pendente para este aluno');
 let review=null;
 if(ar.exige_conferencia){
  const cfg=await config(c,true);if(!cfg.enabled||!conferencia_id)return fail(res,409,'Conferência adicional aprovada é obrigatória');
  review=(await c.query("SELECT id,motivo,approval_until FROM reception.conferencias_adicionais WHERE id=$1 AND autorizacao_id=$2 AND policy_revision=$3 AND config_revision=$4 AND requested_by=$5 AND status='aprovada' AND approval_until>clock_timestamp() FOR UPDATE",[conferencia_id,ar.id,ar.policy_revision,cfg.revision,req.user.id])).rows[0];
  if(!review)return fail(res,409,'Aprovação adicional inválida, expirada, consumida ou de outro solicitante');
 }else if(conferencia_id)return fail(res,409,'Autorização atual não exige conferência adicional');
 const x=(await c.query("INSERT INTO reception.liberacoes(aluno_id,responsavel_id,autorizacao_id,emitida_por,codigo_hash,motivo,expira_em,authorization_revision,conferencia_id) VALUES($1,$2,$3,$4,$5,$6,LEAST(clock_timestamp()+interval '2 hours',COALESCE($8::timestamptz,'infinity'::timestamptz)),$7,$9) RETURNING id,expira_em",[aluno_id,responsavel_id,ar.id,req.user.id,sign(code),review?review.motivo:motivo.trim(),ar.policy_revision,review?.approval_until||null,review?.id||null])).rows[0];
 if(review){const y=(await c.query("UPDATE reception.conferencias_adicionais SET status='consumida',consumed_at=clock_timestamp() WHERE id=$1 AND status='aprovada' AND approval_until>clock_timestamp() RETURNING id",[review.id])).rows[0];if(!y)return fail(res,409,'Aprovação expirou');await recordReview(c,review.id,req.user.id,'consumida')}
 await c.query("INSERT INTO reception.historico_operacoes(liberacao_id,usuario_id,acao) VALUES($1,$2,'emissao')",[x.id,req.user.id]);res.json({...x,code});
}));
app.post('/api/validar',secured(['portaria','admin'],async(req,res)=>{
 if(!limitValidation(req,res))return;
 const code=String(req.body?.code||'').trim().toUpperCase();if(!/^[A-Z0-9_-]{12}$/.test(code))return fail(res,400,'Código inválido');
 const hash=sign(code);
 const x=(await req.db.query("SELECT l.id,l.expira_em,l.authorization_revision, a.nome aluno,r.nome responsavel,t.identificacao turma FROM reception.liberacoes l JOIN reception.alunos a ON a.id=l.aluno_id JOIN reception.responsaveis r ON r.id=l.responsavel_id JOIN reception.autorizacoes_retirada ar ON ar.id=l.autorizacao_id LEFT JOIN reception.turmas t ON t.id=a.turma_id WHERE l.codigo_hash=$1 AND l.status='pendente' AND l.expira_em>clock_timestamp() AND a.ativo AND l.authorization_revision=ar.policy_revision AND "+ticketPolicy,[hash])).rows[0];
 if(!x)return fail(res,404,unavailable);
 const challenge=proof.issue({id:x.id,org:req.organization,actor:req.user.id,hash,revision:x.authorization_revision});
 await req.db.query("INSERT INTO reception.historico_operacoes(liberacao_id,usuario_id,acao) VALUES($1,$2,'validacao_portaria')",[x.id,req.user.id]);
 res.json({aluno:x.aluno,responsavel:x.responsavel,turma:x.turma,expira_em:x.expira_em,validavel:true,challenge,challenge_ttl_seconds:120});
}));
app.post('/api/confirmar',secured(['portaria','admin'],async(req,res)=>{
 if(!limitValidation(req,res))return;
 const code=String(req.body?.code||'').trim().toUpperCase();if(!/^[A-Z0-9_-]{12}$/.test(code)||req.body?.conferido!==true)return fail(res,400,'Conferência presencial obrigatória');
 const hash=sign(code),claim=proof.read(req.body.challenge,{org:req.organization,actor:req.user.id,hash});
 if(!claim||!uuid.test(String(claim.id||'')))return fail(res,409,'Validação presencial expirada ou inválida. Consulte novamente.');
 const c=req.db,l=(await c.query("SELECT id,autorizacao_id,conferencia_id FROM reception.liberacoes WHERE id=$1 AND codigo_hash=$2",[claim.id,hash])).rows[0];if(!l)return fail(res,409,unavailable);
 const ar=await lockPolicy(c,null,null,l.autorizacao_id);
 if(!ar||String(ar.policy_revision)!==claim.revision)return fail(res,409,unavailable);
 if(ar.exige_conferencia){const cfg=await config(c,true);if(!cfg.enabled||!l.conferencia_id)return fail(res,409,unavailable)}
 if(!proof.read(req.body.challenge,{org:req.organization,actor:req.user.id,hash}))return fail(res,409,unavailable);
 const x=(await c.query("UPDATE reception.liberacoes l SET status='confirmada',confirmada_em=clock_timestamp(),confirmada_por=$2 FROM reception.autorizacoes_retirada ar WHERE l.id=$1 AND l.autorizacao_id=ar.id AND l.status='pendente' AND l.expira_em>clock_timestamp() AND l.authorization_revision=$3 AND ar.policy_revision=l.authorization_revision AND "+ticketPolicy+" RETURNING l.id,l.confirmada_em",[l.id,req.user.id,claim.revision])).rows[0];
 if(!x)return fail(res,409,unavailable);
 await c.query("INSERT INTO reception.historico_operacoes(liberacao_id,usuario_id,acao) VALUES($1,$2,'saida_confirmada')",[x.id,req.user.id]);res.json(x);
}));
async function cancelled(c,id,actor,admin,category){
 const x=(await c.query("UPDATE reception.liberacoes SET status='cancelada',cancelada_em=clock_timestamp() WHERE id=$1 AND status='pendente' AND ($3::boolean OR emitida_por=$2) RETURNING id",[id,actor,admin])).rows[0];
 if(!x)return null;
 await c.query("INSERT INTO reception.historico_operacoes(liberacao_id,usuario_id,acao,detalhes) VALUES($1,$2,'cancelamento',jsonb_build_object('motivo',$3::text))",[id,actor,category]);return x;
}
app.post('/api/liberacoes/:id/cancelar',secured(['admin','apoio'],async(req,res)=>{
 const category=req.body?.category;if(!uuid.test(req.params.id)||!occurrenceCategories.includes(category))return fail(res,400,'Informe o motivo do cancelamento');
 const id=req.params.id,x=await cancelled(req.db,id,req.user.id,req.user.perfil==='admin',category);
 if(!x)return fail(res,409,'Liberação indisponível para cancelamento');
 await req.db.query("INSERT INTO reception.ocorrencias(liberacao_id,actor_id,category,blocked) VALUES($1,$2,$3,true)",[id,req.user.id,category]);res.json({ok:true});
}));
app.post('/api/ocorrencias',secured(['admin','apoio','portaria','recepcao'],async(req,res)=>{
 const {category,code,challenge}=req.body||{};if(!occurrenceCategories.includes(category))return fail(res,400,'Selecione a ocorrência');
 let id=null;if(code!==undefined||challenge!==undefined){
  if(!['admin','portaria'].includes(req.user.perfil)||typeof code!=='string'||!/^[A-Z0-9_-]{12}$/.test(code))return fail(res,400,'Consulta presencial necessária');
  const hash=sign(code),claim=proof.read(challenge,{org:req.organization,actor:req.user.id,hash});
  if(!claim||!uuid.test(String(claim.id||'')))return fail(res,409,'Consulte o código novamente ou registre sem vínculo');
  const x=(await req.db.query("SELECT id FROM reception.liberacoes WHERE id=$1 AND codigo_hash=$2",[claim.id,hash])).rows[0];if(!x)return fail(res,409,'Liberação indisponível');
  if(!await cancelled(req.db,x.id,req.user.id,true,category))return fail(res,409,'Liberação não está pendente');
  id=x.id;
 }
 const x=(await req.db.query("INSERT INTO reception.ocorrencias(liberacao_id,actor_id,category,blocked) VALUES($1,$2,$3,$4) RETURNING id",[id,req.user.id,category,!!id])).rows[0];res.status(201).json({id:x.id,blocked:!!id});
}));
app.get('/api/ocorrencias',secured(['admin','apoio','portaria','recepcao'],async(req,res)=>{
 const offset=Number(req.query.offset||0);if(!Number.isSafeInteger(offset)||offset<0||offset>100000)return fail(res,400,'Página inválida');
 const x=await req.db.query("SELECT o.id,o.liberacao_id,o.category,o.blocked,o.created_at,u.nome actor,r.reason resolution,r.created_at resolved_at FROM reception.ocorrencias o JOIN reception.usuarios u ON u.id=o.actor_id LEFT JOIN reception.ocorrencia_resolucoes r ON r.ocorrencia_id=o.id WHERE $1::boolean OR o.actor_id=$2 ORDER BY o.created_at DESC,o.id DESC LIMIT 51 OFFSET $3",[req.user.perfil==='admin',req.user.id,offset]);res.json({items:x.rows.slice(0,50),hasMore:x.rows.length>50});
}));
app.post('/api/ocorrencias/:id/resolver',secured(['admin'],async(req,res)=>{
 const {reason}=req.body||{},id=req.params.id;if(!uuid.test(id)||!resolutionReasons.includes(reason))return fail(res,400,'Selecione o encaminhamento');
 const x=(await req.db.query("INSERT INTO reception.ocorrencia_resolucoes(ocorrencia_id,actor_id,reason) SELECT id,$2,$3 FROM reception.ocorrencias WHERE id=$1 ON CONFLICT(organization_id,ocorrencia_id) DO NOTHING RETURNING ocorrencia_id",[id,req.user.id,reason])).rows[0];if(!x)return fail(res,409,'Ocorrência já resolvida ou não encontrada');res.json({ok:true});
}));
app.get('/api/resumo',secured(['admin','recepcao','apoio','portaria'],async(req,res)=>{
 const x=await req.db.query(`SELECT
 count(*) FILTER (WHERE l.status='pendente' AND l.expira_em>now() AND l.authorization_revision=ar.policy_revision AND a.ativo AND ${ticketPolicy} AND l.criada_em >= (CURRENT_DATE AT TIME ZONE 'America/Fortaleza'))::int AS pendentes,
 count(*) FILTER (WHERE l.status='confirmada' AND l.confirmada_em >= (CURRENT_DATE AT TIME ZONE 'America/Fortaleza'))::int AS confirmadas,
 count(*) FILTER (WHERE l.criada_em >= (CURRENT_DATE AT TIME ZONE 'America/Fortaleza'))::int AS emitidas,
 count(*) FILTER (WHERE l.status='pendente' AND l.expira_em<=now() AND l.criada_em >= (CURRENT_DATE AT TIME ZONE 'America/Fortaleza'))::int AS expiradas,
 count(*) FILTER (WHERE l.status='cancelada' AND l.cancelada_em >= (CURRENT_DATE AT TIME ZONE 'America/Fortaleza'))::int AS canceladas
 FROM reception.liberacoes l JOIN reception.autorizacoes_retirada ar ON ar.id=l.autorizacao_id JOIN reception.alunos a ON a.id=l.aluno_id WHERE $1::boolean OR l.emitida_por=$2 OR l.confirmada_por=$2`,[req.user.perfil!=='apoio',req.user.id]);
 res.json(x.rows[0]);
}));
app.get('/api/historico',secured(['apoio','recepcao','admin'],async(req,res)=>{const x=await req.db.query(`SELECT l.id,l.status,l.conferencia_id IS NOT NULL AS adicional,CASE WHEN l.status='pendente' AND (l.authorization_revision IS NULL OR l.authorization_revision<>ar.policy_revision OR NOT a.ativo OR NOT (${ticketPolicy})) THEN 'autorizacao_invalidada' WHEN l.status='pendente' AND l.expira_em<=clock_timestamp() THEN 'expirada' ELSE l.status END status_operacional,l.criada_em,l.confirmada_em,l.cancelada_em,a.nome aluno,r.nome responsavel FROM reception.liberacoes l JOIN reception.alunos a ON a.id=l.aluno_id JOIN reception.responsaveis r ON r.id=l.responsavel_id JOIN reception.autorizacoes_retirada ar ON ar.id=l.autorizacao_id WHERE $1::boolean OR l.emitida_por=$2 ORDER BY l.criada_em DESC LIMIT 100`,[req.user.perfil!=='apoio',req.user.id]);res.json(x.rows)}));
// Reception-independent integration endpoints. School routes and data never enter a bridge payload.
const getBridge=()=>{if(!bridge)throw new AccessError(503,'Integração temporariamente indisponível');return bridge};
app.get('/api/integracoes',secured(['admin','recepcao','apoio'],async(req,res)=>res.json(await getBridge().management(req.centralId,req.organization))));
app.patch('/api/integracoes/politica',secured(['admin'],async(req,res)=>res.json({ok:await getBridge().policy(req.centralId,req.organization,req.body)})));
app.get('/api/integracoes/flow-unidades',secured(['admin','recepcao','apoio'],async(req,res)=>{const b=getBridge(),m=await b.management(req.centralId,req.organization);if(!m.policies.some(x=>x.kind==='flow'&&x.available))return fail(res,403,'Integração Flow não liberada');res.json({items:await b.flowTargets(req.organization)})}));
app.post('/api/integracoes/flow',secured(['admin','recepcao','apoio'],async(req,res)=>res.status(201).json({id:await getBridge().send(req.centralId,req.organization,req.body)})));
app.patch('/api/integracoes/flow',secured(['admin','recepcao','apoio'],async(req,res)=>res.json({ok:await getBridge().cancel(req.centralId,req.organization,req.body)})));
app.get('/api/integracoes/display-telas',secured(['admin'],async(req,res)=>{const b=getBridge(),m=await b.management(req.centralId,req.organization);if(!m.policies.some(x=>x.kind==='display'&&x.available))return fail(res,403,'Integração Display não liberada');res.json({items:await b.displayTargets(req.organization)})}));
app.post('/api/integracoes/display',secured(['admin'],async(req,res)=>res.status(201).json({id:await getBridge().publish(req.centralId,req.organization,req.body)})));
app.patch('/api/integracoes/display',secured(['admin'],async(req,res)=>res.json({ok:await getBridge().revoke(req.centralId,req.organization,req.body)})));
// Flow receiver can use its own Portal permission without any Reception role or school-data connection.
const flowScope=async(req,withUnit=false)=>{const actor=await authority.identity(req),b=getBridge(),contexts=await b.flowContext(actor),org=req.get('x-organization-id')?.toLowerCase();
 if(!withUnit&&!org)return {actor,b,contexts};const ctx=contexts.find(x=>x.id===org);if(!ctx)throw new AccessError(403,'Instituição Flow não autorizada');
 const units=await b.flowTargets(org,actor,ctx.role==='master',true),unit=new URL(req.originalUrl,'http://local').searchParams.get('unit');if(withUnit&&(!unitOk(unit)||!units.some(x=>x.id===unit)))throw new AccessError(403,'Unidade Flow não autorizada');
 return {actor,b,contexts,org,unit,units};
};
app.get('/api/flow-inbox/context',async(req,res)=>{try{const x=await flowScope(req);res.json({organizations:x.contexts,...(x.org?{units:x.units}:{})})}catch(e){return error(res,e)}});
app.get('/api/flow-inbox',async(req,res)=>{try{const x=await flowScope(req,true);res.json({items:await x.b.inbox(x.actor,x.org,x.unit)})}catch(e){return error(res,e)}});
app.patch('/api/flow-inbox',async(req,res)=>{try{const x=await flowScope(req,true);res.json({ok:await x.b.transition(x.actor,x.org,x.unit,req.body)})}catch(e){return error(res,e)}});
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
const makeTargetPool=url=>url?new pg.Pool({connectionString:url,ssl:{rejectUnauthorized:true},max:2,connectionTimeoutMillis:6000}):null;
const bridge=createBridge({central:centralPool,flow:makeTargetPool(process.env.RECEPTION_FLOW_TARGETS_DATABASE_URL),display:makeTargetPool(process.env.RECEPTION_DISPLAY_TARGETS_DATABASE_URL)});
createApp({pool,authority:createAuthority(centralPool),secret,bridge}).listen(Number(process.env.PORT||3000),'0.0.0.0');
}

