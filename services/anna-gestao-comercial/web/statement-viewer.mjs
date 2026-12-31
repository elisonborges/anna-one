import {decryptStatement} from './private-statement.mjs';
const $=id=>document.getElementById(id),money=v=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(v/100),day=v=>v?v.split('-').reverse().join('/'):'não informado';
let generation=0;
function clear(){generation++;for(const id of ['statement-store','statement-customer','statement-balance','statement-date','statement-feedback'])$(id).textContent='';$('statement-items').replaceChildren();$('statement-content').hidden=true;$('statement-key').value='';$('statement-file').value=''}
$('statement-clear').onclick=clear;window.addEventListener('pagehide',clear);
$('statement-open').onclick=async()=>{const ticket=++generation,file=$('statement-file').files[0],key=$('statement-key').value;$('statement-content').hidden=true;for(const id of ['statement-store','statement-customer','statement-balance','statement-date'])$(id).textContent='';$('statement-items').replaceChildren();$('statement-key').value='';$('statement-feedback').textContent='';$('statement-open').disabled=true;
 try{if(!file||file.size>512*1024)throw Error('Selecione um arquivo de extrato válido.');const value=await decryptStatement(await file.text(),key);if(ticket!==generation)return;
 $('statement-store').textContent=value.store;$('statement-customer').textContent=value.customer;$('statement-balance').textContent=money(value.balance);$('statement-date').textContent='Emitido em '+new Date(value.at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'});
 for(const x of value.items){const row=document.createElement('p');row.textContent=(x.origin==='opening'?'Saldo anterior':'Compra')+' · '+day(x.date)+' · Vencimento: '+day(x.due)+' · '+money(x.balance);$('statement-items').append(row)}
 if(!value.items.length)$('statement-items').textContent='Nenhum valor pendente na emissão.';$('statement-content').hidden=false;
 }catch(e){if(ticket===generation)$('statement-feedback').textContent=e.message}finally{$('statement-open').disabled=false}};
