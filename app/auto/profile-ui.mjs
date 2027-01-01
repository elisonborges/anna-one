const $=id=>document.getElementById(id),labels={owner:'Proprietário / administrador',reception:'Recepcionista',mechanic:'Mecânico',cashier:'Caixa'},statuses={received:'Recebido',waiting:'Aguardando box',working:'Em execução',ready:'Pronto para retirada',delivered:'Entregue',awaiting:'Aguardando aceite',approved:'Orçamento aprovado',rejected:'Orçamento recusado',scheduled:'Agendado',arrived:'Recebido',canceled:'Cancelado',assigned:'Atribuído',paused:'Pausado',completed:'Concluído',cancelled:'Cancelado'},cat={evaluation:'Avaliação',preventive:'Preventiva',tires:'Pneus',electrical:'Elétrica',parts:'Peças',other:'Outro'};
const el=(tag,text)=>{const x=document.createElement(tag);x.textContent=text;return x},currency=x=>(x/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}),day=x=>String(x).slice(0,10).split('-').reverse().join('/');
const time=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
export function renderProfile(root,p){
 root.replaceChildren();root.append(el('h3',p.roleLabel+' · '+p.unitName),el('p',p.preview?'Prévia de consulta para o Master. Nenhuma conta foi liberada.':p.operationsEnabled?'Área de trabalho fictícia: funções conforme seu perfil.':'Consulta autorizada. Alterações operacionais permanecem desabilitadas.'));
 const groups=[['reception','Recepção',x=>[x.code+' · '+x.plate,cat[x.category]+' · '+statuses[x.status]]],['appointments','Agenda',x=>[x.plate+' · '+day(x.service_day),time(x.start_minute)+'–'+time(x.end_minute)+' · Box '+x.box+' · '+statuses[x.status]]],['mechanics','Serviços atribuídos',x=>[x.code+' · '+x.title,statuses[x.status]]],['cashier','Conferência de valores',x=>[x.code+' · '+statuses[x.status],currency(x.totalCents)+' · valor aprovado, não pagamento']]];
 const allowed={owner:['reception','appointments','cashier'],reception:['reception','appointments'],mechanic:['mechanics'],cashier:['cashier']}[p.role]||[];
 for(const [k,title,format] of groups)if(allowed.includes(k)){root.append(el('h4',title));const list=el('div','');list.className='auto-list';for(const x of p.data[k]){const a=el('article','');a.className='auto-row';const [a1,a2]=format(x);a.append(el('strong',a1),el('p',a2));list.append(a)}if(!list.childNodes.length)list.append(el('p','Nenhum registro para este perfil.'));root.append(list)}
}
export function profileUi({getUnit,requestPreview,requestGrants,submitGrant,canRead}){
 let unit=null,staff=[],busy=false,epoch=0;
 $('profile-role').replaceChildren(...Object.entries(labels).map(([v,l])=>new Option(l,v)));
 function clear(){epoch++;unit=null;staff=[];$('profile-result').replaceChildren();$('profile-grants').replaceChildren();$('profile-grant-status').textContent='';$('profile-professional').replaceChildren(new Option('Selecione…',''));controls()}
 function controls(){const mech=$('profile-role').value==='mechanic';$('profile-professional-label').hidden=!mech;$('profile-professional').disabled=busy||!canRead();$('profile-role').disabled=busy||!canRead();$('profile-preview').disabled=busy||!canRead()||!getUnit()||(mech&&!$('profile-professional').value);}
 function refresh(){epoch++;$('profile-result').replaceChildren();$('profile-grants').replaceChildren();const mech=$('profile-role').value==='mechanic';$('profile-professional-label').hidden=!mech;controls()}
 $('profile-role').onchange=refresh;$('profile-professional').onchange=refresh;
 $('profile-preview').onclick=async()=>{if(!canRead()||busy)return;busy=true;const e=epoch,u=getUnit()?.id,r=$('profile-role').value,f=$('profile-professional').value;controls();$('profile-feedback').textContent='';$('profile-result').replaceChildren();try{const d=await requestPreview(u,r,r==='mechanic'?f:null),g=await requestGrants(u);if(epoch!==e||getUnit()?.id!==u)return;if(d.preview!==true||d.readOnly!==true||d.staffWrites!==false||d.role!==r||d.unitId!==u)throw Error('Prévia do perfil não confirmada.');renderProfile($('profile-result'),d);renderGrants(g,u,r,f);$('profile-grant-status').textContent=g.enabled?'Vínculos individuais disponíveis sob controle Master.':'Acesso individual real ainda desabilitado. Nenhum vínculo efetivo foi concedido.';}catch(x){if(epoch===e)$('profile-feedback').textContent=x.message}finally{busy=false;controls()}};
 function renderGrants(g,u,r,f){
 const root=$('profile-grants');root.replaceChildren();
 if(g.enabled&&getUnit()?.active&&submitGrant){
 const form=el('form',''),label=el('label','E-mail da conta autorizada no Portal'),email=el('input','');email.type='email';email.required=true;email.autocomplete='off';label.append(email);
 const b=el('button','Vincular '+labels[r]);b.type='submit';form.append(label,b);form.onsubmit=e=>{e.preventDefault();if(!canRead()||getUnit()?.id!==u||!confirm('Conceder acesso individual ao piloto fictício para esta conta já liberada no Portal?'))return;const id=crypto.randomUUID();submitGrant({id,grantId:id,unitId:u,revision:0,email:email.value.trim().toLowerCase(),role:r,professionalId:r==='mechanic'?f:null})};root.append(form);
 }
 for(const x of Object.values(Object.fromEntries((g.grants||[]).map(y=>[y.grantId,y]))).filter(x=>x.active)){
 const row=el('article','');row.className='auto-row';row.append(el('strong',labels[x.role]),el('p','Identificação Portal: '+x.subjectId.slice(0,8)+'…'));
 const b=el('button','Revogar vínculo');b.type='button';b.onclick=()=>{if(canRead()&&getUnit()?.id===u&&confirm('Revogar este acesso ao piloto?'))submitGrant({id:crypto.randomUUID(),grantId:x.grantId,unitId:u,revision:1})};row.append(b);root.append(row);
 }
 }
 function render(s,t){if(unit!==s?.unit?.id){clear();unit=s?.unit?.id}staff=Object.values(Object.fromEntries((t?.staff||[]).map(x=>[x.professionalId,x]))).filter(x=>x.active);const old=$('profile-professional').value;$('profile-professional').replaceChildren(new Option('Selecione…',''),...staff.map(x=>new Option(x.label,x.professionalId)));if(staff.some(x=>x.professionalId===old))$('profile-professional').value=old;refresh()}
 return {render,clear,controls};
}
