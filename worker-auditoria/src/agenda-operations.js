import {agendaEmailSender} from "./agenda-email-sender.js";
import {editorialAIProvider,suggestEditorialText} from "./agenda-editorial-ai.js";
const send=(data,status=200,cors={})=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...cors}});
export function operationStatus(env){
 const aiConfigured=!!editorialAIProvider({...env,AGENDA_AI_ENABLED:"true"});
 return {ai:{enabled:env.AGENDA_AI_ENABLED==="true",configured:aiConfigured,provider:aiConfigured?env.AGENDA_AI_PROVIDER||"openai":null},email:{notifications_enabled:env.AGENDA_NOTIFICATION_EMAIL_ENABLED==="true",distribution_enabled:env.AGENDA_DISTRIBUTION_ENABLED==="true",configured:!!(env.RESEND_API_KEY&&agendaEmailSender(env))}};
}
export async function handleAgendaOperations(request,sql,{institution,user,master,admin},cors,env){
 if(!master&&!admin)return send({error:"Diagnóstico restrito ao Master ou administrador institucional"},403,cors);
 const state=operationStatus(env);
 if(request.method==="GET")return send({...state,can_test:master},200,cors);
 if(request.method!=="POST")return send({error:"Método não permitido"},405,cors);
 if(!master)return send({error:"Teste externo reservado ao Master"},403,cors);
 const b=await request.json().catch(()=>null);
 if(!b||b.confirm!==true||!["ai-test","resend-test"].includes(b.action)||Object.keys(b).some(k=>!["action","confirm"].includes(k)))return send({error:"Confirme o teste sintético; destinatários arbitrários não são permitidos"},400,cors);
 if(!(await sql`SELECT EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id=${user}::uuid) AS ok`)[0]?.ok)return send({error:"Master não autorizado"},403,cors);
 if(b.action==="ai-test"){
  if(!state.ai.configured)return send({error:"IA não configurada; nenhum texto enviado"},503,cors);
  // Master-only synthetic pilot, independently of production activation.
  const r=await suggestEditorialText({...env,AGENDA_AI_ENABLED:"true"},{texto:"Os aluno realizam a atividade da página 12."},{texto:20000});
  return send(r.status===200?{ok:true,provider:state.ai.provider,synthetic:true,suggestion:r.suggestion.texto,requires_human_review:true}:{error:r.error},r.status,cors);
 }
 // Isolated diagnostic does not enable scheduled jobs. Only the Master authenticated account, never an arbitrary recipient.
 if(!state.email.configured)return send({error:"Credenciais de e-mail não configuradas; nenhum e-mail enviado"},503,cors);
 const row=(await sql`SELECT email FROM public.app_users WHERE id=${user}::uuid AND email IS NOT NULL`)[0];
 if(!row?.email||!/^\S+@\S+\.\S+$/.test(row.email))return send({error:"E-mail da própria conta Master indisponível"},409,cors);
 const day=new Date().toISOString().slice(0,10);
 const key=typeof env.RESEND_API_KEY==="string"?env.RESEND_API_KEY.trim():"";
 const from=agendaEmailSender(env);
 if(!key||/[^\x21-\x7e]/.test(key)||!from){
  return send({error:"Configuração Resend inválida (verifique chave e remetente); nenhuma solicitação enviada",diagnostic_code:"invalid_config"},503,cors);
 }
 // Use an explicit timer instead of AbortSignal.timeout for older Worker compatibility dates.
 let timer,phase="setup";
 try{
  const controller=new AbortController();
  timer=setTimeout(()=>controller.abort(),15000);
  phase="request";
  const r=await fetch("https://api.resend.com/emails",{method:"POST",redirect:"manual",signal:controller.signal,headers:{Authorization:"Bearer "+key,"Content-Type":"application/json","Idempotency-Key":"agenda-diagnostic-"+(env.AGENDA_RESEND_FROM_EMAIL!==undefined?"sender-v2-":"")+user+"-"+day},body:JSON.stringify({from,to:[row.email],subject:"AnnA Agenda — teste técnico",text:"Mensagem sintética de teste solicitada pelo Master. Nenhum dado pedagógico ou pessoal de terceiros foi incluído. Confirme o recebimento na caixa de entrada."})});
  if(!r.ok){console.warn("agenda_resend_diagnostic upstream_rejected",r.status);return send({error:"Resend não aceitou o teste (HTTP "+r.status+")",provider_status:r.status,diagnostic_code:"upstream_rejected"},502,cors);}
  phase="response";
  const result=await r.json();if(typeof result?.id!=="string"||!result.id)return send({error:"Resend não retornou protocolo de aceitação",diagnostic_code:"missing_receipt"},502,cors);
  return send({accepted:true,message_id:result.id,delivery_confirmed:false,synthetic:true},200,cors)
 }catch(e){
  // Never emit the raw exception, token, headers or recipient.
  const code=phase==="setup"?"runtime_setup":phase==="response"?"invalid_response":e?.name==="AbortError"||e?.name==="TimeoutError"?"timeout":"network_error";
  console.warn("agenda_resend_diagnostic",code);
  const explanation={runtime_setup:"falha ao preparar a solicitação",invalid_response:"resposta inválida",timeout:"tempo limite excedido",network_error:"falha de conexão"}[code];
  return send({error:"Não foi possível confirmar a aceitação ("+explanation+"); confira a entrega antes de repetir",diagnostic_code:code},502,cors)
 }finally{if(timer!==undefined)clearTimeout(timer)}
}
