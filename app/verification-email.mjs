import {CENTRAL_AUTH,normalizeEmail,validEmail} from './identity-flow-policy.mjs?v=3.0';
const $=id=>document.getElementById(id);
const state={phase:'email',email:'',busy:false,cooldown:0};
let timer;
function say(message,error=false){const el=$('status');el.hidden=!message;el.textContent=message;el.classList.toggle('error',error)}
function sync(){
 const done=state.phase==='done',code=state.phase==='code',waiting=Date.now()<state.cooldown;
 $('send-form').hidden=code||done;$('verify-form').hidden=!code;$('success').hidden=!done;
 $('send').disabled=state.busy||waiting;$('verify').disabled=state.busy;$('change').disabled=state.busy;
 $('resend').disabled=state.busy||waiting;$('resend').textContent=waiting?'Aguarde para reenviar':'Reenviar código';
 $('step').textContent=done?'Concluído':code?'Etapa 2 de 2':'Etapa 1 de 2';
 $('title').textContent=done?'Confirmação concluída':code?'Digite o código':'Confirmar seu e-mail';
 $('intro').hidden=done;
 $('intro').textContent=code?'Insira o código recebido por e-mail para concluir a confirmação.':'Informe o e-mail cadastrado no AnnA One para receber o código de confirmação.';
}
function cooldown(){state.cooldown=Date.now()+60000;clearTimeout(timer);timer=setTimeout(sync,60050)}
async function request(path,data){
 const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),15000);
 try{
  const r=await fetch(CENTRAL_AUTH+path,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:controller.signal,redirect:'error'});
  let body;try{body=await r.json()}catch{throw Object.assign(Error('Resposta não confirmada'),{status:r.status||503})}
  if(!r.ok||!body||typeof body!=='object'||body.error||body.status===false||body.success===false)throw Object.assign(Error('Operação não confirmada'),{status:r.status,code:body?.code||body?.error?.code});
  return body;
 }finally{clearTimeout(timeout)}
}
function feedback(error,verification){
 if(error?.status===429)return 'Muitas tentativas. Aguarde antes de tentar novamente.';
 if(verification&&[400,401,403,422].includes(error?.status))return 'Código inválido ou expirado. Confira o mais recente ou solicite outro.';
 return 'Não foi possível confirmar a operação. Confira sua caixa de entrada ou tente novamente em instantes.';
}
async function send(email){
 if(state.busy||Date.now()<state.cooldown)return;
 if(!validEmail(email)){say('Informe um e-mail válido.',true);return}
 state.busy=true;sync();say('Solicitando código…');
 try{
  await request('/email-otp/send-verification-otp',{email,type:'email-verification'});
  state.email=email;state.phase='code';$('otp').value='';$('email-hint').textContent='Enviado para '+email+'. Confira também o spam.';
  cooldown();say('Solicitação aceita. Confira sua caixa de entrada.');sync();$('otp').focus();
 }catch(e){cooldown();say(feedback(e,false),true)}
 finally{state.busy=false;sync()}
}
$('send-form').addEventListener('submit',e=>{e.preventDefault();send(normalizeEmail($('email').value))});
$('resend').addEventListener('click',()=>send(state.email));
$('change').addEventListener('click',()=>{if(state.busy)return;state.phase='email';state.email='';$('otp').value='';say('Informe o e-mail que deseja verificar.');sync();$('email').focus()});
$('verify-form').addEventListener('submit',async e=>{
 e.preventDefault();if(state.busy||state.phase!=='code')return;
 const otp=$('otp').value.trim();if(!/^\d{4,12}$/.test(otp)){say('Informe o código numérico recebido.',true);return}
 state.busy=true;sync();say('Confirmando e-mail…');
 try{
  const result=await request('/email-otp/verify-email',{email:state.email,otp});
  // Service is authoritative; do not mark success on an explicit negative state.
  if(result.user?.emailVerified===false||result.data?.user?.emailVerified===false)throw Object.assign(Error('Verificação não confirmada'),{status:409});
  state.phase='done';state.email='';$('email').value='';$('otp').value='';$('email-hint').textContent='';clearTimeout(timer);say('');sync();$('success').focus();
 }catch(e){$('otp').value='';say(feedback(e,true),true);$('otp').focus()}
 finally{state.busy=false;sync()}
});
sync();
