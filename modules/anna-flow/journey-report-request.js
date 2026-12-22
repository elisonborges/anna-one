(()=>{'use strict';
const $=id=>document.getElementById(id);let token='',requestId=null,email='',busy=false,completed=false;
const note=t=>$('reportStatus').textContent=t;
async function call(payload){const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),15000);try{const r=await fetch('/api/journey-report',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',referrerPolicy:'no-referrer',signal:ctl.signal,body:JSON.stringify({...payload,ticketToken:token})});const j=await r.json();if(!r.ok)throw Object.assign(Error(j.error||'Solicitação indisponível.'),{status:r.status});return j}finally{clearTimeout(timer)}}
function controls(){$('reportEmail').disabled=busy||completed||!!requestId;$('reportStart').disabled=busy||completed;$('reportConfirm').disabled=busy||completed;$('reportReset').disabled=busy||completed;$('reportReset').hidden=!requestId||completed;}
window.flowReportRender=(data,t)=>{
 token=t;$('protocolSection').hidden=!data.protocol;
 if(!data.protocol)return;
 $('protocolCode').textContent=data.protocol;$('protocolTime').textContent='Concluído em '+new Date(data.completedAt).toLocaleString('pt-BR');$('reportUnavailable').hidden=data.reportAvailable===true;$('reportRequest').hidden=data.reportAvailable!==true
};
$('reportStart').onclick=async()=>{if(busy||completed)return;
 if(!requestId){const value=$('reportEmail').value.trim();if(!value||!$('reportEmail').validity.valid){note('Informe um e-mail válido.');return}if(!confirm('Enviar código de confirmação para '+value+'?'))return;try{requestId=crypto.randomUUID()}catch{note('O navegador não oferece geração segura de código. Procure a unidade.');return}email=value}
 busy=true;controls();note('Solicitando código…');
 try{const j=await call({action:'request',requestId,email});$('reportVerify').hidden=false;note('Código solicitado. Confira o e-mail e informe os oito dígitos. Válido até '+new Date(j.expiresAt).toLocaleTimeString('pt-BR')+'.');$('reportStart').textContent='Repetir solicitação (mesmo código)'}catch(e){if(e.status===404){requestId=null;email='';$('reportVerify').hidden=true;$('reportStart').textContent='Solicitar código de confirmação';}note(e.status?e.message:'Não consegui confirmar o envio. Repita a mesma solicitação nesta página.')}finally{busy=false;controls()}
};
$('reportReset').onclick=()=>{if(busy||completed||!requestId)return;if(!confirm('Iniciar nova solicitação? O limite diário continuará valendo.'))return;requestId=null;email='';$('reportVerify').hidden=true;$('reportCode').value='';$('reportStart').textContent='Solicitar código de confirmação';controls();note('Informe o endereço correto.')};
$('reportConfirm').onclick=async()=>{if(busy||completed||!requestId)return;const code=$('reportCode').value.trim();if(!/^\d{8}$/.test(code)){note('Informe os oito dígitos.');return}
 busy=true;controls();note('Verificando e solicitando relatório…');
 try{const j=await call({action:'verify',requestId,email,code});completed=true;$('reportCode').value='';$('reportVerify').hidden=true;$('reportStart').hidden=true;$('reportEmail').value='';email='';note('Solicitação de relatório aceita pelo serviço de e-mail. O link privado é válido até '+new Date(j.expiresAt).toLocaleTimeString('pt-BR')+'.')}catch(e){if(e.status===404){requestId=null;email='';$('reportVerify').hidden=true;$('reportStart').textContent='Solicitar outro código de confirmação';}note(e.status?e.message:'Não consegui confirmar o envio. Repita a confirmação com o mesmo código.')}finally{busy=false;controls()}
};
})();
