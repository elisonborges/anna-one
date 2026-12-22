(()=>{'use strict';
const $=id=>document.getElementById(id),entryToken=location.hash.slice(1),valid=/^[A-Za-z0-9_-]{43}$/;
let catalog=null,deviceId=null,requestId=null,busy=false,completed=false;
const note=t=>$('status').textContent=t;
const newId=()=>{const bytes=crypto.getRandomValues(new Uint8Array(32));return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')};
const requestKey='annaFlowEntryRequest:'+entryToken,deviceKey='annaFlowEntryDeviceV1',submittedKey=requestKey+':submitted';
function identity(){
 try{deviceId=localStorage.getItem(deviceKey);if(!valid.test(deviceId||'')){deviceId=newId();localStorage.setItem(deviceKey,deviceId)}
 requestId=sessionStorage.getItem(requestKey);if(!valid.test(requestId||'')){requestId=newId();sessionStorage.setItem(requestKey,requestId)}return true}
 catch{return false}
}
async function api(payload){
 const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),15000);
 try{const r=await fetch('/api/queue-entry',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,entryToken}),referrerPolicy:'no-referrer',cache:'no-store',signal:controller.signal});const j=await r.json();if(!r.ok)throw Object.assign(Error(j.error||'Solicitação indisponível'),{status:r.status});return j}finally{clearTimeout(timeout)}
}
function options(id,rows){$(id).replaceChildren(...rows.map(x=>new Option(x.name,String(x.id))))}
function priority(){const s=catalog?.services.find(s=>String(s.id)===$('service').value);$('priority').options[1].disabled=!s?.priorityEnabled;if(!s?.priorityEnabled)$('priority').value='normal'}
function payment(){$('providerField').hidden=$('payment').value!=='convenio'}
function draw(j){
 catalog=j;$('info').hidden=false;$('institution').textContent=j.institution;$('unit').textContent=j.unit;$('hours').textContent='Emissão web: '+j.opensAt+' às '+j.closesAt+' · '+(j.weekdays||[]).map(d=>['Seg','Ter','Qua','Qui','Sex','Sáb','Dom'][d-1]).filter(Boolean).join(', ')+' ('+j.timezone+')';
 options('service',j.services);priority();const c=j.coverage||{};$('coverage').hidden=!c.enabled;
 const choices=[];if(c.allowPrivate)choices.push({id:'particular',name:'Particular'});if(c.providers?.length)choices.push({id:'convenio',name:'Convênio'});options('payment',choices);options('provider',(c.providers||[]).map(n=>({id:n,name:n})));payment();
 $('presence').hidden=j.mode!=='onsite';$('present').checked=false;$('entry').hidden=!j.open||completed;$('retry').hidden=false;$('issue').disabled=!j.open||completed;
 note(j.open?(j.mode==='onsite'?'Confirme sua presença e selecione o serviço.':'Selecione o serviço para emitir uma senha.'):'Emissão web indisponível neste momento. Verifique os horários ou procure a recepção.');
}
function showReceipt(j){
 completed=true;$('receipt').hidden=false;$('entry').hidden=true;$('code').textContent=j.code;$('receiptNote').textContent=j.alreadyIssued?'Esta solicitação já foi registrada. A senha não foi duplicada.':'Senha emitida. Acompanhe a chamada.';
 if(j.digitalTicket?.token){$('track').href=flowDigitalQR.url(j.digitalTicket.token,location.origin);$('track').hidden=false}else{$('track').hidden=true;$('track').removeAttribute('href');$('receiptNote').textContent+=' Link indisponível: procure a recepção.'}
 $('another').hidden=false;note('Senha registrada com sucesso.');
}
async function load(){if(busy)return;busy=true;$('retry').disabled=true;try{
 if(sessionStorage.getItem(submittedKey)==='1'){try{const j=await api({action:'recover',deviceId,requestId});showReceipt(j);return}catch(e){if(e.status!==404)throw e}}
 draw(await api({action:'catalog'}))}catch(e){$('entry').hidden=true;note(e.status?e.message:'Não foi possível consultar. Tente novamente ou procure a recepção.');$('retry').hidden=false}finally{busy=false;$('retry').disabled=false}}
$('service').onchange=priority;$('payment').onchange=payment;$('retry').onclick=load;
$('entry').onsubmit=async e=>{e.preventDefault();if(busy||completed||!catalog?.open)return;
 if(catalog.mode==='onsite'&&!$('present').checked){note('Confirme que está no local.');return}
 if(!confirm('Emitir uma senha para o serviço selecionado?'))return;
 busy=true;$('issue').disabled=true;note('Registrando na fila…');
 try{sessionStorage.setItem(submittedKey,'1');const j=await api({action:'issue',deviceId,requestId,serviceId:Number($('service').value),priority:$('priority').value,present:$('present').checked,paymentType:$('payment').value,providerName:$('provider').value});showReceipt(j);
 }catch(e){note(e.status?e.message:'Não foi possível confirmar. Tente novamente nesta mesma página para recuperar a senha sem duplicá-la.');}
 finally{busy=false;$('issue').disabled=completed}
};
$('another').onclick=()=>{if(!completed||busy||!confirm('Você realmente precisa de outro atendimento? O limite diário continua valendo.'))return;try{requestId=newId();sessionStorage.setItem(requestKey,requestId);sessionStorage.removeItem(submittedKey)}catch{note('Não foi possível iniciar outra solicitação.');return}completed=false;$('receipt').hidden=true;$('track').removeAttribute('href');$('track').hidden=true;load()};
if(!valid.test(entryToken))note('Abra o QR Code de entrada fornecido pela unidade. O QR da senha individual é apenas para acompanhar.');
else if(!identity())note('O navegador não permitiu guardar a solicitação com segurança. Use a recepção ou o totem.');
else load();
})();
