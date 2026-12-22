(()=>{'use strict';
const $=id=>document.getElementById(id);
let token='',statusData=null,busy=false,seq=0,alertEnabled=false,last=null,link='';
const note=t=>$('experienceStatus').textContent=t;
async function api(action,payload={}){const r=await fetch('/api/journey-experience',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,action,...payload}),cache:'no-store',referrerPolicy:'no-referrer'});const j=await r.json();if(!r.ok)throw Error(j.error||'Indisponível');return j}
function clearLink(){link='';$('companionLinkBox').hidden=true;$('companionLink').removeAttribute('href')}
function clear(){seq++;statusData=null;last=null;alertEnabled=false;$('experience').hidden=true;clearLink()}
function localAlert(text){
 $('alertLive').textContent=text;
 try{navigator.vibrate?.([160,100,160])}catch{}
 try{if(typeof Notification!=='undefined'&&Notification.permission==='granted')new Notification('AnnA Flow · Atendimento',{body:text})}catch{}
}
function draw(j){
 statusData=j;
 if(!j.alerts)alertEnabled=false;
 $('alertBox').hidden=!j.alerts;$('alertToggle').textContent=alertEnabled?'Desativar alertas nesta página':'Ativar alertas nesta página';
 if(alertEnabled&&last){
  if(j.status==='chamada'&&(last.status!=='chamada'||last.updatedAt!==j.updatedAt))localAlert('Sua senha foi chamada. Confira a página e o painel.');
  else if(j.position?.ahead<=2&&(last.position?.ahead??Infinity)>2)localAlert('Seu atendimento está se aproximando. Permaneça atento ao painel.');
  else if(j.status==='encaminhada'&&last.status!==j.status)localAlert('Há uma atualização no seu atendimento.');
 }
 last=j;
 $('estimateBox').hidden=!j.position;
 if(j.position){$('positionText').textContent='Pessoas à frente nesta fila agora: '+j.position.ahead;$('estimateText').textContent=j.position.estimate?'Estimativa aproximada: '+j.position.estimate.min+'–'+j.position.estimate.max+' min. Não é garantia; prioridades e disponibilidade podem alterar a espera.':'Ainda não há dados operacionais suficientes para estimar a espera. Prioridades e encaminhamentos podem alterar a posição.'}
 $('actionBox').hidden=!j.canCancel&&!j.canTime&&!j.timeRequested;
 $('cancelWaiting').hidden=!j.canCancel;$('moreTime').hidden=!j.canTime;$('timeInfo').hidden=!j.timeRequested;
 $('companionBox').hidden=!j.canShare;$('revokeCompanion').hidden=!j.companionExpiresAt;
 if(!j.canShare||!j.companionExpiresAt)clearLink();
 $('surveyBox').hidden=!j.canSurvey;
 $('experience').hidden=!j.alerts&&!j.position&&!j.canCancel&&!j.canTime&&!j.timeRequested&&!j.canShare&&!j.canSurvey&&!j.surveyed;
 if(j.surveyed&&!$('experienceStatus').textContent)note('Obrigado pela sua avaliação.');
}
async function refresh(){const cur=++seq;try{const j=await api('status');if(cur===seq)draw(j)}catch{if(cur===seq)clear()}}
window.flowExperienceRender=(_,t)=>{token=t;if(!busy)refresh()};
window.flowExperienceClear=clear;
async function action(name,payload,onSuccess){if(busy||!statusData)return;busy=true;seq++;try{const j=await api(name,payload);onSuccess?.(j);await refresh();if(name==='cancel')$('refresh').click()}catch(e){note(e.message)}finally{busy=false}}
$('alertToggle').onclick=async()=>{if(!statusData?.alerts)return;alertEnabled=!alertEnabled;$('alertToggle').textContent=alertEnabled?'Desativar alertas nesta página':'Ativar alertas nesta página';if(alertEnabled){try{if(typeof Notification!=='undefined'&&Notification.permission==='default')await Notification.requestPermission()}catch{}$('alertInfo').textContent='Alertas locais ativados. Avisos visuais e, se suportado, vibração/notificação do navegador. Não funciona com a página fechada.';$('alertLive').textContent='Alertas ativos.'}else{$('alertLive').textContent='Alertas desativados.'}};
$('cancelWaiting').onclick=()=>{if(statusData?.canCancel&&confirm('Cancelar sua senha em espera? Você perderá a posição nesta fila.'))action('cancel',{},()=>note('Senha cancelada.'))};
$('moreTime').onclick=()=>{if(statusData?.canTime&&confirm('Solicitar mais tempo ao atendente, sem adiar automaticamente sua chamada?'))action('more_time',{},()=>note('Pedido de mais tempo enviado ao atendimento.'))};
$('shareCompanion').onclick=()=>{if(statusData?.canShare&&confirm('Gerar link separado para acompanhamento? Um link anterior será revogado.'))action('share',{},j=>{link=location.origin+'/companion.html#'+j.token;$('companionLink').href=link;$('companionLinkBox').hidden=false;note('Link válido por até duas horas. Entregue apenas ao acompanhante.')})};
$('copyCompanion').onclick=async()=>{if(link)try{await navigator.clipboard.writeText(link);note('Link copiado.')}catch{note('Use o link acima para compartilhar manualmente.')}};
$('revokeCompanion').onclick=()=>{if(statusData?.companionExpiresAt&&confirm('Revogar o acesso do acompanhante?'))action('revoke_companion',{},()=>{clearLink();note('Acesso revogado.')})};
$('sendSurvey').onclick=()=>{const rating=Number($('rating').value);if(!statusData?.canSurvey||rating<1||rating>5){note('Selecione uma avaliação de 1 a 5.');return}action('survey',{rating},()=>note('Obrigado pela sua avaliação.'))};
})();
