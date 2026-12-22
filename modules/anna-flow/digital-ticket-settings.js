(()=>{'use strict';
const $=id=>document.getElementById(id);let data=null,epoch=0,busy=false;
const note=t=>$('status').textContent=t;
function clear(){$('renewed').hidden=true;$('renewLink').removeAttribute('href');$('renewQR').width=$('renewQR').height=1}
async function api(path='',payload){const headers={'Content-Type':'application/json'};try{const token=JSON.parse(sessionStorage.getItem('flowProductionSession')||'null')?.token;if(token)headers.Authorization='Bearer '+token}catch{}const r=await fetch('/api/digital-ticket-settings'+path,{method:payload?'POST':'GET',headers,cache:'no-store',body:payload?JSON.stringify(payload):undefined});const j=await r.json();if(!r.ok)throw Error(j.error||'Consulta indisponível');return j}
const path=()=>'?unit='+encodeURIComponent($('unit').value);
const listPath=()=>path()+($('codeSearch').value.trim()?'&code='+encodeURIComponent($('codeSearch').value.trim()):'');
function printControl(){$('print').disabled=!$('enabled').checked;if(!$('enabled').checked)$('print').checked=false}
function draw(){
 const p=data.policy;$('enabled').checked=p.enabled;$('print').checked=p.print_qr;$('minutes').value=p.validity_minutes;printControl();$('save').disabled=false;
 const list=$('tickets');list.replaceChildren();
 for(const t of data.tickets){
  const row=document.createElement('article');row.className='row';const info=document.createElement('div'),name=document.createElement('strong'),expiry=document.createElement('small');name.textContent=t.code;expiry.textContent=' · válido até '+new Date(t.expires_at).toLocaleString('pt-BR');info.append(name,expiry);const actions=document.createElement('div');actions.className='actions';
  for(const [action,label] of [['revoke','Revogar'],['renew','Renovar QR']]){const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=()=>ticketAction(action,t);actions.append(b)}row.append(info,actions);list.append(row)
 }
 if(!list.children.length)list.textContent='Nenhum link ativo.';
}
async function load(){const n=++epoch;data=null;$('save').disabled=true;$('tickets').replaceChildren();if(!$('unit').value)return;try{const j=await api(listPath());if(n!==epoch)return;data=j;draw();note('Configuração carregada.')}catch(e){if(n===epoch)note(e.message)}}
async function ticketAction(action,t){if(busy||!data)return;if(!confirm(action==='revoke'?'Revogar o acesso digital sem alterar a senha?':'Renovar o QR? O link anterior será invalidado.'))return;const n=epoch,unit=$('unit').value;clear();busy=true;
 try{const j=await api(path(),{action,journeyId:t.journey_id});if(n!==epoch||unit!==$('unit').value)return;await load();if(unit!==$('unit').value)return;if(action==='renew'){const url=flowDigitalQR.url(j.token,location.origin);$('renewLink').href=url;flowDigitalQR.draw($('renewQR'),url);$('renewCode').textContent=j.code;$('renewed').hidden=false;}note(action==='revoke'?'Link revogado.':'Novo QR emitido; anterior inválido.')}catch(e){note(e.message)}finally{busy=false}}
$('save').onclick=async()=>{if(busy||!data)return;busy=true;const unit=$('unit').value;try{await api(path(),{action:'policy',enabled:$('enabled').checked,print_qr:$('print').checked,validity_minutes:Number($('minutes').value)});if(unit!==$('unit').value)return;await load();note('Política salva. Aplicada às próximas emissões.')}catch(e){note(e.message)}finally{busy=false}};
$('unit').onchange=()=>{clear();$('codeSearch').value='';load()};$('enabled').onchange=printControl;$('refresh').onclick=load;$('clear').onclick=clear;
(async()=>{try{const j=await api();$('unit').replaceChildren(...j.units.map(u=>new Option(u.name,u.id)));await load()}catch(e){note(e.message)}})();
})();
