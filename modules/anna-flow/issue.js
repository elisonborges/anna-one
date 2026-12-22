(()=>{'use strict';
const $=id=>document.getElementById(id);
let token='',deviceMode=false,deviceCredential='',deviceCatalog=null;
let receptionPolicy=null,policyEpoch=0,receiptTimer=null,pendingKey='',issuing=false;
let coverage={enabled:false,allowPrivate:true,providers:[]},paymentType='';
const note=(id,text)=>$(id).textContent=text;
function linked(){try{const x=JSON.parse(localStorage.getItem('annaFlowDevice')||'null');return x?.status==='active'&&typeof x.credential==='string'?x:null}catch{return null}}
function storedProduction(){try{const x=JSON.parse(sessionStorage.getItem('flowProductionSession')||'null');return x?.token&&x?.clientId?x:null}catch{return null}}
async function api(path,method='GET',body){
 const headers={'Content-Type':'application/json'};
 if(token)headers.Authorization='Bearer '+token;
 if(deviceMode)headers['X-Flow-Device']=deviceCredential;
 const response=await fetch(path,{method,headers,cache:'no-store',body:body?JSON.stringify(body):undefined});
 const data=await response.json();
 if(!response.ok)throw Object.assign(Error(data.error||'Falha no servidor'),{status:response.status});
 return data;
}
function pending(){try{return pendingKey?JSON.parse(sessionStorage.getItem(pendingKey)||'null'):null}catch{return null}}
function rememberRequest(x){if(!pendingKey)throw Error('Identidade de emissão ainda não reconhecida.');sessionStorage.setItem(pendingKey,JSON.stringify(x));refreshRecovery()}
function clearPending(){if(pendingKey)sessionStorage.removeItem(pendingKey);refreshRecovery()}
function refreshRecovery(){const open=!!pending();$('issueRecovery').hidden=!open;$('issue').disabled=issuing||open}
async function deviceKey(cred){const h=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(cred));return 'flowIssuePending:device:'+Array.from(new Uint8Array(h),b=>b.toString(16).padStart(2,'0')).join('')}
function deliver(d,p,priority=p.priority){
 clearPerson();note('ticket',d.result.code);showReceipt(d,p.serviceId,priority);$('receipt').dataset.sample='false';$('receiptSample').hidden=true;clearPending();
 note('message',d.replayed?'Emissão anterior recuperada; nenhuma nova senha foi criada.':d.result.digitalTicket&&!$('receiptDigital').hidden?'Senha emitida. Escaneie o QR ou imprima o comprovante.':'Senha emitida com sucesso. Utilize Imprimir senha se desejar um comprovante.');
}
async function recover(action){
 if(issuing)return;const p=pending();if(!p)return;
 if(action==='abandon_issue'&&!confirm('Encerrar tentativa pendente? Se a senha já tiver sido emitida, ela será recuperada e não será cancelada.'))return;
 issuing=true;refreshRecovery();try{
 const d=await api('/api/tenant?unit='+encodeURIComponent(p.unit),'POST',{type:action,requestId:p.requestId,serviceId:p.serviceId});
 if(d.status==='issued'){deliver({...d,replayed:true},p);return}
 if(d.status==='abandoned'){clearPending();note('message','Tentativa encerrada sem emissão. Uma nova senha poderá ser solicitada.');return}
 note('message','Ainda não existe emissão confirmada. Confira novamente ou encerre a tentativa antes de recomeçar.');
 }catch(e){note('message',e.message+' Preserve o comprovante, se houver.')}finally{issuing=false;refreshRecovery()}
}
function formatEmission(iso,zone){
 try{return new Intl.DateTimeFormat('pt-BR',{timeZone:zone||'America/Fortaleza',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(iso))}
 catch{return new Date(iso).toLocaleString('pt-BR')}
}
function showReceipt(data,serviceId,priority){
 const value=data.result||{},zone=value.timeZone||'America/Fortaleza';
 if(['58','80','a4'].includes(value.paperWidth))$('receiptWidth').value=value.paperWidth;
 const service=$('service').selectedOptions?.[0]?.textContent||'Serviço';
 const unit=$('unit').selectedOptions?.[0]?.textContent||'Unidade';
 const start=value.serviceStartLocal;
 const formattedStart=start?start.slice(8,10)+'/'+start.slice(5,7)+'/'+start.slice(0,4)+' às '+start.slice(11,16):'Não informado';
 note('receiptInstitution',value.institutionName||'Instituição');
 note('receiptUnit',value.unitName||unit);
 note('receiptCode',value.code);
 note('receiptType',priority==='preferencial'?'Atendimento preferencial':'Atendimento normal');
 note('receiptService',value.serviceName||service);
 const coverageText=value.paymentType==='particular'?'Particular':value.paymentType==='convenio'?'Convênio: '+value.providerName:'';
 $('receiptCoverageRow').hidden=!coverageText;note('receiptCoverage',coverageText);
 note('receiptIssued',value.issuedAt?formatEmission(value.issuedAt,zone):'Não informado');
 note('receiptStart',formattedStart);
 clearDigital();
 if(value.digitalTicket){try{const info=value.digitalTicket,url=window.flowDigitalQR.url(info.token,location.origin);$('digitalLink').href=url;window.flowDigitalQR.draw($('receiptQR'),url);$('receiptDigital').dataset.print=String(info.printQr===true);$('receiptDigital').hidden=false;note('digitalExpiry','Válido até '+formatEmission(info.expiresAt,zone));}catch(e){note('message','Senha emitida. A imagem QR não pôde ser renderizada.');}}
 $('receipt').hidden=false;$('receiptTools').hidden=false;$('hideReceipt').hidden=false;
 if(deviceMode){receiptTimer=setTimeout(()=>{clearReceipt();note('ticket','');},120000);}
 $('receipt').dataset.width=$('receiptWidth').value;
}
function sampleReceipt(){
 const now=new Date(),zone='America/Fortaleza';
 const local=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
 const p=Object.fromEntries(local.map(x=>[x.type,x.value]));
 const serviceName=$('service').selectedOptions?.[0]?.textContent||'Serviço de exemplo';
 const unitName=$('unit').selectedOptions?.[0]?.textContent||'Unidade de exemplo';
 showReceipt({result:{code:'A-001-001',institutionName:'INSTITUIÇÃO EXEMPLO',unitName,serviceName,issuedAt:now.toISOString(),serviceStartLocal:p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute,timeZone:zone,paperWidth:$('receiptWidth').value}},null,'normal');
 $('receipt').dataset.sample='true';
 $('receiptSample').hidden=false;
 $('receiptCoverageRow').hidden=true;
 try{const sampleUrl=new URL('/digital-ticket.html#AMOSTRA',location.origin).href;window.flowDigitalQR.draw($('receiptQR'),sampleUrl);$('receiptDigital').dataset.print='true';$('receiptDigital').hidden=false;note('digitalExpiry','QR de teste — não contém senha válida');$('digitalLink').href=sampleUrl;}catch{}
 note('message','AMOSTRA de impressão criada sem emissão de senha nem alteração na fila. Selecione o papel e clique em Imprimir senha para testar.');
}
function clearDigital(){clearTimeout(receiptTimer);receiptTimer=null;$('receiptDigital').hidden=true;$('digitalLink').removeAttribute('href');$('receiptQR').width=$('receiptQR').height=1;note('digitalExpiry','');}
function clearReceipt(){
 clearDigital();$('hideReceipt').hidden=true;
 $('receipt').hidden=true;$('receiptTools').hidden=true;$('receipt').dataset.sample='false';$('receiptSample').hidden=true;
}
function updatePriority(){const option=$('service').selectedOptions?.[0],off=option?.dataset.priority==='false';$('choosePriority').disabled=off;if(off&&$('priority').value==='preferencial')choosePriority('normal')}
function choosePriority(value){
 if(value==='preferencial'&&$('choosePriority').disabled)return;
 $('priority').value=value;
 for(const [id,key] of [['chooseNormal','normal'],['choosePriority','preferencial']]){
  const b=$(id),on=key===value;b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on));
 }
}
function chooseCoverage(value){
 paymentType=value;
 for(const [id,key] of [['choosePrivate','particular'],['chooseInsurance','convenio']]){
  const b=$(id),on=key===value;b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on));
 }
 $('providerField').hidden=value!=='convenio';
}
async function loadCoverage(){
 coverage={enabled:false,allowPrivate:true,providers:[]};paymentType='';
 $('coverageStep').hidden=true;$('providerField').hidden=true;
 const unit=$('unit').value;if(!unit)return;
 const d=await api('/api/coverage-options?unit='+encodeURIComponent(unit));
 const x=d.options||{};coverage={enabled:x.enabled===true,allowPrivate:x.allowPrivate!==false,providers:Array.isArray(x.providers)?x.providers:[]};
 $('coverageStep').hidden=!coverage.enabled;
 $('choosePrivate').hidden=!coverage.allowPrivate;
 $('chooseInsurance').hidden=!coverage.providers.length;
 $('providerSelect').replaceChildren(...coverage.providers.map(n=>new Option(n,n)));
 if(coverage.enabled){
  chooseCoverage(coverage.allowPrivate?'particular':'convenio');
  if(!coverage.allowPrivate&&!coverage.providers.length)throw Error('Não há modalidades ativas para esta unidade.');
 }else chooseCoverage('');
}
function fill(id,items){
 const sel=$(id);sel.replaceChildren(...items.map(item=>{const option=document.createElement('option');option.value=String(item.id);option.textContent=item.name;if(item.priority_enabled===false)option.dataset.priority='false';return option}));
}
function clearPerson(){for(const id of ['personName','socialName','documentKind','documentNumber','triage'])$(id).value=''}
async function loadReception(){
 const epoch=++policyEpoch;clearPerson();receptionPolicy=null;$('receptionFields').hidden=true;
 if(deviceMode||!token||!$('service').value)return;
 $('issue').disabled=true;
 try{const data=await api('/api/reception?unit='+encodeURIComponent($('unit').value)+'&service='+encodeURIComponent($('service').value));if(epoch!==policyEpoch)return;
 const p=receptionPolicy=data.policy;$('receptionFields').hidden=p.name_mode==='off'&&!p.triage_enabled;$('nameField').hidden=$('socialField').hidden=p.name_mode==='off';
 $('personName').required=p.name_mode==='required';$('documentFields').hidden=p.document_mode==='off';$('documentNumber').required=p.document_mode==='required';$('documentKind').required=p.document_mode==='required';$('triageField').hidden=!p.triage_enabled;
 }finally{if(epoch===policyEpoch)refreshRecovery()}
}
function personData(){if(!receptionPolicy||$('receptionFields').hidden)return null;return {name:$('personName').value,socialName:$('socialName').value,documentKind:$('documentKind').value,document:$('documentNumber').value,triage:$('triage').value}}
async function catalogForDevice(){await catalog()}
async function catalog(){
 const unit=$('unit').value;
 if(!unit)return;
 if(deviceMode&&deviceCatalog){
  const c=deviceCatalog;fill('service',String(c.unitId)===String(unit)?c.services:c.sharedServices.filter(s=>String(s.unit_id)===String(unit)));
 }else{const data=await api('/api/catalog?unit='+encodeURIComponent(unit));fill('service',data.services);}
 updatePriority();await loadCoverage();await loadReception();
}
function authorized(){
 $('auth').hidden=true;$('emit').hidden=false;refreshRecovery();
}
async function resume(){
 const device=linked();
 if(device&&!(device.kind==='recepcao'&&storedProduction())){
  try{
   deviceCredential=device.credential;deviceMode=true;pendingKey=await deviceKey(deviceCredential);
   const catalog=await api('/api/device/catalog');
   if(['totem','recepcao'].includes(catalog.kind)){
    deviceCatalog={...catalog,sharedServices:catalog.sharedServices||[]};
    const units=new Map([[String(catalog.unitId),{id:catalog.unitId,name:'Unidade vinculada'}]]);
    for(const s of deviceCatalog.sharedServices)if(!units.has(String(s.unit_id)))units.set(String(s.unit_id),{id:s.unit_id,name:s.client_name+' · '+s.unit_name});
    fill('unit',[...units.values()]);$('unit').disabled=units.size===1;await catalogForDevice();authorized();
    note('message','Equipamento autorizado para emissão de senhas.');return;
   }
  }catch(e){note('authStatus','O vínculo do dispositivo não está disponível. Verificando a sessão da Produção...')}
  deviceMode=false;deviceCredential='';
 }
 const saved=storedProduction();
 if(!saved){note('authStatus','Entre na Produção com sua conta de funcionário para emitir senhas, ou vincule um totem/recepção.');return}
 try{
  token=saved.token;
  const me=await api('/api/me');pendingKey='flowIssuePending:user:'+me.userId;
  if(!['admin','atendente'].includes(me.role)||Number(me.clientId)!==Number(saved.clientId))throw Error('Sessão operacional sem permissão');
  if(!me.units?.length)throw Error('Funcionário sem unidade autorizada');
  fill('unit',me.units);$('unit').disabled=false;await catalog();authorized();
  note('message','Sessão da Produção reconhecida. Escolha o serviço para emitir a senha.');refreshRecovery();
 }catch(e){
  token='';sessionStorage.removeItem('flowProductionSession');
  note('authStatus','Sessão da Produção expirada ou inválida. Faça login novamente.');
 }
}
$('service').onchange=()=>{clearReceipt();updatePriority();loadReception().catch(e=>note('message',e.message))};
$('unit').onchange=()=>{clearReceipt();$('ticket').textContent='';catalog().catch(e=>note('message',e.message))};
$('issue').onclick=async()=>{
 if(issuing||pending()){refreshRecovery();return}issuing=true;
 try{
  const unit=$('unit').value,serviceId=$('service').value;
  if(coverage.enabled&&(!paymentType||(paymentType==='convenio'&&!$('providerSelect').value)))throw Error('Selecione uma modalidade e um convênio válido.');
  if(!unit||!serviceId)throw Error('Selecione a unidade e o serviço');
  $('issue').disabled=true;
  const person=personData();
  if(!deviceMode&&!receptionPolicy)throw Error('Política de recepção não carregada. Selecione novamente o serviço.');
  const p={requestId:crypto.randomUUID(),unit,serviceId:Number(serviceId),priority:$('priority').value};rememberRequest(p);
  const payload={type:'issue',requestId:p.requestId,serviceId:Number(serviceId),priority:$('priority').value,...(coverage.enabled?{paymentType,providerName:paymentType==='convenio'?$('providerSelect').value:null}:{}),...(person?{reception:person}:{})};
  const path='/api/tenant?unit='+encodeURIComponent(unit);let d;
  try{d=await api(path,'POST',payload)}catch(e){if(!person||!e.message.startsWith('POSSIVEL_DUPLICIDADE:')||!confirm('Já existe atendimento aberto semelhante. Confirma uma nova senha após verificar com o cidadão?'))throw e;d=await api(path,'POST',{...payload,reception:{...person,confirmDuplicate:true}})}
  deliver(d,p);
 }catch(e){note('message',e.message+(pending()?' Confira a última emissão antes de tentar novamente.':''))}finally{issuing=false;refreshRecovery()}
};
$('recoverIssue').onclick=()=>recover('recover_issue');$('abandonIssue').onclick=()=>recover('abandon_issue');
$('chooseNormal').onclick=()=>choosePriority('normal');
$('choosePriority').onclick=()=>choosePriority('preferencial');
$('choosePrivate').onclick=()=>chooseCoverage('particular');
$('chooseInsurance').onclick=()=>chooseCoverage('convenio');
$('testPrint').onclick=sampleReceipt;
$('receiptWidth').addEventListener('change',()=>{$('receipt').dataset.width=$('receiptWidth').value});
$('hideReceipt').onclick=()=>{clearReceipt();note('ticket','');};
$('printTicket').onclick=()=>{if(!$('receipt').hidden)window.print()};
$('logout').onclick=async()=>{
 if(deviceMode){location.assign('/device.html');return}
 try{await api('/api/logout','POST',{})}catch{}
 clearPerson();token='';sessionStorage.removeItem('flowProductionSession');
 $('ticket').textContent='';clearReceipt();$('emit').hidden=true;$('auth').hidden=false;
 note('authStatus','Sessão encerrada. Entre novamente na Produção.');
};
resume().catch(e=>note('authStatus','Não foi possível consultar o acesso: '+e.message));
})();