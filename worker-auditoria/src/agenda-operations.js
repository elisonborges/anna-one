import {editorialAIProvider,suggestEditorialText} from "./agenda-editorial-ai.js";
const send=(data,status=200,cors={})=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...cors}});
export function operationStatus(env){
 return {ai:{enabled:env.AGENDA_AI_ENABLED==="true",configured:!!editorialAIProvider(env),provider:editorialAIProvider(env)?env.AGENDA_AI_PROVIDER||"openai":null},email:{notifications_enabled:env.AGENDA_NOTIFICATION_EMAIL_ENABLED==="true",distribution_enabled:env.AGENDA_DISTRIBUTION_ENABLED==="true",configured:!!(env.RESEND_API_KEY&&env.RESEND_FROM_EMAIL)}};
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
  if(!state.ai.configured)return send({error:"IA não configurada ou desativada; nenhum texto enviado"},503,cors);
  const r=await suggestEditorialText(env,{texto:"Os aluno realizam a atividade da página 12."},{texto:20000});
  return send(r.status===200?{ok:true,provider:state.ai.provider,synthetic:true,suggestion:r.suggestion.texto,requires_human_review:true}:{error:r.error},r.status,cors);
 }
 // Only the Master authenticated account, never a manually entered email or a student's address.
 if(!state.email.configured||!(state.email.notifications_enabled||state.email.distribution_enabled))return send({error:"Envio Agenda desativado ou não configurado; nenhum e-mail enviado"},503,cors);
 const row=(await sql`SELECT email FROM public.app_users WHERE id=${user}::uuid AND email IS NOT NULL`)[0];
 if(!row?.email||!/^\S+@\S+\.\S+$/.test(row.email))return send({error:"E-mail da própria conta Master indisponível"},409,cors);
 const day=new Date().toISOString().slice(0,10);
 try{
  const r=await fetch("https://api.resend.com/emails",{method:"POST",redirect:"error",signal:AbortSignal.timeout(15000),headers:{Authorization:"Bearer "+env.RESEND_API_KEY,"Content-Type":"application/json","Idempotency-Key":"agenda-diagnostic-"+user+"-"+day},body:JSON.stringify({from:env.RESEND_FROM_EMAIL,to:[row.email],subject:"AnnA Agenda — teste técnico",text:"Mensagem sintética de teste solicitada pelo Master. Nenhum dado pedagógico ou pessoal de terceiros foi incluído. Confirme o recebimento na caixa de entrada."})});
  if(!r.ok)return send({error:"Resend não aceitou o teste",provider_status:r.status},502,cors);
  const result=await r.json();if(!result.id)return send({error:"Resend não retornou protocolo de aceitação"},502,cors);
  return send({accepted:true,message_id:result.id,delivery_confirmed:false,synthetic:true},200,cors)
 }catch{return send({error:"Não foi possível confirmar a aceitação; confira a entrega antes de repetir"},502,cors)}
}
