'use strict';
// Only short-lived credentials in this browser tab; no secrets in URLs or persistent storage.
const displayProtocol=t=>t?.client_protocol||t?.public_protocol||'';
window.annaSdDisplayProtocol=displayProtocol;
function techProtocolDetail(t){const box=document.createElement('details');box.className='technical-code';const summary=document.createElement('summary');summary.textContent='Código interno (técnico)';const code=document.createElement('code');code.textContent=t.public_protocol||'—';const button=document.createElement('button');button.type='button';button.className='secondary';button.textContent='Copiar código interno';const status=document.createElement('span');status.setAttribute('role','status');button.onclick=async()=>{try{await navigator.clipboard.writeText(t.public_protocol);status.textContent='Copiado.';}catch(_){status.textContent='Selecione e copie o código.';}};box.append(summary,code,button,status);return box;}
window.annaSdTechnicalCode=techProtocolDetail;
const initialProtocol=(new URLSearchParams(location.search).get('protocolo')||'').trim().toUpperCase();
const deepProtocol=/^[A-Z0-9_-]{1,80}$/.test(initialProtocol)?initialProtocol:'';
const SESSION_KEY='anna_sd_session';
const API='https://anna-service-desk-api.elisonborg.workers.dev/api/v1/tickets';
function session(){
 try{
  const value=JSON.parse(sessionStorage.getItem(SESSION_KEY)||'null');
  return value&&typeof value.token==='string'&&typeof value.portalToken==='string'&&value.portalToken.split('.').length===3&&value.expiresAt>Date.now()?value:null;
 }catch(_){return null;}
}
function logout(revoked=false){
 sessionStorage.removeItem(SESSION_KEY);sessionStorage.removeItem('anna_sd_scope');
 const login=new URLSearchParams();if(revoked)login.set('revoked','1');if(deepProtocol)login.set('protocolo',deepProtocol);window.location.replace('login.html'+(login.size?'?'+login:''));
}
const SCOPE_KEY='anna_sd_scope';
let selectedScope=sessionStorage.getItem(SCOPE_KEY)||'';
const BASE='https://anna-service-desk-api.elisonborg.workers.dev/api/v1/';
const names={master:'Administrador Master',manager:'Administrador institucional',requester:'Solicitante',technician:'Técnico',supervisor:'Supervisor'};
let activeProfile=null;
async function sdFetch(url,options={}){
 const headers=new Headers(options.headers||{});
 if(selectedScope)headers.set('X-Unit-Id',selectedScope);
 const r=await fetch(url,{...options,headers});
 if(r.status===401||r.status===403){
  const d=await r.clone().json().catch(()=>null);
  if(r.status===401||['central_authorization_required','identity_mismatch'].includes(d?.error))logout(true);
  else if(d?.error==='scope_forbidden'&&(url===API||url.startsWith(API+'?'))){sessionStorage.removeItem(SCOPE_KEY);location.reload();}
 }
 return r;
}
window.annaSdFetch=sdFetch;
window.annaSdScope=()=>selectedScope;
const current=session();
function showView(view){
 if(view!=='relatorios-institucionais'){const token=document.getElementById('connect-token');if(token){token.value='';document.getElementById('connect-credential').hidden=true;}}
 const nav=document.querySelector('.sidebar [data-view="'+view+'"]');
 if(!nav||nav.hidden||!activeProfile)return;
 document.querySelectorAll('.view').forEach(s=>s.hidden=s.id!==view);
 document.querySelectorAll('.sidebar [data-view]').forEach(b=>b.classList.toggle('active',b===nav));
 document.getElementById('page-title').textContent=nav.textContent.trim();
 document.querySelector('.main').scrollTo({top:0});
}
for(const nav of document.querySelectorAll('.sidebar [data-view]'))nav.addEventListener('click',()=>showView(nav.dataset.view));
async function initScope(){
 const select=document.getElementById('sd-scope'),notice=document.getElementById('sd-scope-status');
 const auth=session();if(!auth){logout();return null;}
 const request=async()=>{const r=await sdFetch(BASE+'auth/profile',{headers:{Authorization:'Bearer '+auth.token,'X-Portal-Authorization':'Bearer '+auth.portalToken},cache:'no-store'});if(!r.ok)throw Error('Acesso indisponível');return r.json();};
 try{
  let data=await request();
  if(!Array.isArray(data.scopes)||typeof data.master!=='boolean')throw Error('Resposta inválida');
  const options=data.scopes.map(o=>({id:o.unit_id,label:o.tenant_name===o.name?o.name:o.tenant_name+' · '+o.name,role:o.role}));
  if(data.master)options.unshift({id:'all',label:'Todas as organizações · Master',role:'master'});
  if(!options.some(o=>o.id===selectedScope))selectedScope=data.master?'all':options.length===1?options[0].id:'';
  if(selectedScope&&data.profile!==options.find(o=>o.id===selectedScope)?.role){data=await request();}
  if(!names[data.profile]||!selectedScope){activeProfile=null;selectedScope='';sessionStorage.removeItem(SCOPE_KEY);}else{activeProfile=data.profile;sessionStorage.setItem(SCOPE_KEY,selectedScope);}
  select.replaceChildren(new Option('Selecione a organização',''),...options.map(o=>new Option(o.label,o.id)));select.value=selectedScope;select.disabled=options.length===0;
  select.options[0].disabled=true;
  select.addEventListener('change',()=>{
   const next=select.value;
   if(document.getElementById('real-title')?.value.trim()||document.getElementById('real-description')?.value.trim()){
    if(!confirm('Trocar de organização? O rascunho não salvo será descartado.')){select.value=selectedScope;return;}
   }
   sessionStorage.setItem(SCOPE_KEY,next);location.reload();
  });
  document.documentElement.dataset.sdAuthorized='true';
  const user=document.getElementById('session-user');user.replaceChildren();
  const email=document.createElement('span');email.textContent=current.email||'Conta autenticada';const profile=document.createElement('strong');profile.textContent=activeProfile?'Perfil: '+names[activeProfile]:'Selecione a organização';profile.style.display='block';user.append(email,profile);
  for(const n of document.querySelectorAll('.sidebar [data-view]'))n.hidden=true;
  if(!activeProfile){notice.textContent=options.length?'Escolha uma organização para consultar os seus chamados.':'Nenhuma unidade operacional autorizada. Solicite a liberação ao administrador do Portal.';return null;}
  for(const v of ['reais','painel-institucional','relatorios-institucionais'])document.querySelector('[data-view="'+v+'"]').hidden=false;
  const all=selectedScope==='all';
  notice.textContent=all?'Visão global Master: consulta de todas as organizações e do histórico. Selecione uma unidade para operar.':'';
  document.querySelector('.real-create').hidden=all;document.getElementById('new-top').hidden=all;
  if(activeProfile==='master')document.getElementById('master-companies-nav').hidden=false;
  if(activeProfile!=='requester')document.getElementById('technical-nav').hidden=false;
  return data;
 }catch(_){const status=document.getElementById('sd-access-status');status.replaceChildren(document.createTextNode('Não foi possível verificar seu acesso. '));const link=document.createElement('a');link.href='login.html';link.textContent='Acessar novamente pelo Portal';status.append(link);return null;}
}
window.annaSdScopeReady=current?initScope():Promise.resolve(null);
if(!current){logout();}else{
 document.getElementById('session-logout')?.addEventListener('click',()=>logout());
 const masterNav=document.getElementById('master-companies-nav');
 const masterForm=document.getElementById('master-company-form');
 const masterStatus=document.getElementById('master-company-status');
 const masterList=document.getElementById('master-company-list');
 const masterCount=document.getElementById('master-company-count');
 const masterApi='https://anna-service-desk-api.elisonborg.workers.dev/api/v1/master/companies';
 let masterBusy=false;
 let editingCompany=null;
 let cachedCompanies=[];
 let cachedAdmins=[];
 async function editAdmin(admin){
  const name=prompt('Nome completo:',admin.name||'');if(name===null)return;
  const position=prompt('Função:',admin.position||'');if(position===null)return;
  const phone=prompt('Telefone com DDD:',admin.phone||'');if(phone===null)return;
  const whatsapp=prompt('WhatsApp com DDD:',admin.whatsapp||'');if(whatsapp===null)return;
  if(name.trim().length<2){alert('Informe o nome completo.');return;}
  for(const [value,label] of [[phone,'Telefone'],[whatsapp,'WhatsApp']])if(value&&![10,11].includes(digits(value).length)){alert(label+' deve ter DDD e 10 ou 11 dígitos.');return;}
  try{
   await masterRequest('PUT',{tenant_id:admin.tenant_id,user_id:admin.user_id,name:name.trim(),position:position.trim(),phone:maskBrazil(phone,'phone'),whatsapp:maskBrazil(whatsapp,'phone')});
   await loadMasterCompanies();
  }catch(error){alert(error.message);}
 }
 function renderAdminRows(){
  const list=document.getElementById('master-admin-list');list.replaceChildren();
  const q=document.getElementById('master-admin-search').value.trim().toLowerCase();
  for(const admin of cachedAdmins){
   const company=cachedCompanies.find(c=>c.id===admin.tenant_id);
   if(!(admin.name+' '+admin.email+' '+(company?.name||'')).toLowerCase().includes(q))continue;
   const tr=document.createElement('tr');
   for(const value of [company?.name||'—',admin.name||admin.email,admin.status==='active'?'Ativo':'Suspenso']){
    const td=document.createElement('td');td.textContent=value;tr.append(td);
   }
   const td=document.createElement('td');const manage=document.createElement('a');manage.href='/app/gestao-usuarios.html';manage.textContent='Gerenciar no Portal';td.append(manage);
   tr.append(td);list.append(tr);
  }
 }
 document.getElementById('master-admin-search').addEventListener('input',renderAdminRows);

 const digits=value=>String(value||'').replace(/\D/g,'');
 function maskBrazil(value,kind){
  const d=digits(value).slice(0,kind==='cnpj'?14:kind==='cep'?8:11);
  if(kind==='cep')return d.replace(/^(\d{5})(\d)/,'$1-$2');
  if(kind==='cnpj')return d.replace(/^(\d{2})(\d)/,'$1.$2').replace(/^(\d{2}\.\d{3})(\d)/,'$1.$2').replace(/\.(\d{3})(\d)/,'.$1/$2').replace(/(\d{4})(\d)/,'$1-$2');
  return d.length>10?d.replace(/^(\d{2})(\d)/,'($1) $2').replace(/(\d{5})(\d{4})$/,'$1-$2'):d.replace(/^(\d{2})(\d)/,'($1) $2').replace(/(\d{4})(\d{4})$/,'$1-$2');
 }
 function validCnpj(value){
  const d=digits(value);if(!d)return true;if(d.length!==14||/^(\d)\1+$/.test(d))return false;
  for(let size=12;size<=13;size++){
   const weights=size===12?[5,4,3,2,9,8,7,6,5,4,3,2]:[6,5,4,3,2,9,8,7,6,5,4,3,2];
   const sum=weights.reduce((a,w,i)=>a+Number(d[i])*w,0);
   if(Number(d[size])!==(sum%11<2?0:11-sum%11))return false;
  }return true;
 }
 const companyFields=[...masterForm.querySelectorAll('[data-company-field]')];
 for(const input of companyFields){
  const kind=({tax_id:'cnpj',zip_code:'cep',phone:'phone',whatsapp:'phone'})[input.dataset.companyField];
  if(kind)input.addEventListener('input',()=>{input.value=maskBrazil(input.value,kind);});
 }
 for(const id of ['master-invite-phone','master-invite-whatsapp']){
  const input=document.getElementById(id);input?.addEventListener('input',()=>{input.value=maskBrazil(input.value,'phone');});
 }
 const cepInput=masterForm.querySelector('[data-company-field="zip_code"]');
 cepInput.addEventListener('blur',async()=>{
  const cep=digits(cepInput.value);if(cep.length!==8)return;
  const before=cep;
  try{
   const response=await fetch('https://viacep.com.br/ws/'+cep+'/json/',{cache:'no-store'});
   if(!response.ok)throw Error('CEP indisponível');
   const address=await response.json();
   if(address.erro||digits(cepInput.value)!==before){masterStatus.textContent='CEP não encontrado.';return;}
   for(const [key,value] of Object.entries({street:address.logradouro,district:address.bairro,city:address.localidade,state:address.uf})){
    const input=masterForm.querySelector('[data-company-field="'+key+'"]');if(input&&value)input.value=value;
   }
   masterStatus.textContent='Endereço localizado pelo CEP. Confira o número e complemento.';
  }catch(_){masterStatus.textContent='Não foi possível consultar o CEP. Preencha o endereço manualmente.';}
 });
 function resetCompanyEdit(){
  editingCompany=null;masterForm.reset();
  document.getElementById('master-company-save').textContent='Cadastrar empresa';
  document.getElementById('master-company-cancel').hidden=true;
 }
 document.getElementById('master-company-cancel').addEventListener('click',()=>{resetCompanyEdit();masterStatus.textContent='Edição cancelada.';});
 function editCompany(company){
  editingCompany=company.id;
  document.getElementById('master-company-name').value=company.name;
  for(const input of companyFields)input.value=company.details?.[input.dataset.companyField]||'';
  document.getElementById('master-company-save').textContent='Salvar alterações';
  document.getElementById('master-company-cancel').hidden=false;
  masterStatus.textContent='Editando '+company.name;
  masterForm.scrollIntoView({behavior:'smooth',block:'start'});
 }
 function renderCompanyRows(){
  const q=document.getElementById('master-company-search').value.trim().toLowerCase();
  masterList.replaceChildren();
  for(const company of cachedCompanies.filter(c=>(c.name+' '+c.code+' '+(c.details?.tax_id||'')).toLowerCase().includes(q))){
   const tr=document.createElement('tr');
   const labels={active:'Ativa',suspended:'Suspensa',closed:'Encerrada'};
   for(const value of [company.name,company.code,labels[company.status]||company.status]){
    const td=document.createElement('td');td.textContent=String(value||'');tr.append(td);
   }
   const td=document.createElement('td');
   for(const [status,label] of [['active','Ativar'],['suspended','Suspender'],['closed','Encerrar']]){
    if(company.status===status||company.status==='closed')continue;
    const b=document.createElement('button');b.type='button';b.className='secondary';b.textContent=label;
    b.onclick=()=>changeMasterStatus(company.id,null,status,company.name);td.append(b);
   }
   tr.append(td);masterList.append(tr);
  }
 }
 document.getElementById('master-company-search').addEventListener('input',renderCompanyRows);

 async function masterRequest(method,body){
  const auth=session();if(!auth){logout();throw Error('Sessão expirada');}
  const response=await sdFetch(masterApi,{method,headers:{Authorization:'Bearer '+auth.token,...(auth.portalToken?{'X-Portal-Authorization':'Bearer '+auth.portalToken}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store'});
  if(response.status===401){logout();throw Error('Sessão expirada');}
  if(response.status===403)throw Error('Acesso exclusivo do Administrador Master.');
  if(response.status===409)throw Error('Já existe uma empresa com esse código.');
  if(response.status===400)throw Error('Confira o nome e o código da empresa.');
  if(!response.ok)throw Error('Não foi possível concluir a operação (HTTP '+response.status+').');
  return response.json();
 }
 async function changeMasterStatus(tenant_id,user_id,status,label){
  const reason=prompt('Motivo da alteração para '+label+' (mínimo 5 caracteres):');
  if(reason===null)return;
  if(reason.trim().length<5){alert('Informe um motivo com pelo menos 5 caracteres.');return;}
  if(!confirm('Confirma a alteração de '+label+' para '+status+'?'))return;
  try{await masterRequest('PATCH',{tenant_id,user_id,status,reason:reason.trim()});await loadMasterCompanies();}
  catch(error){alert(error.message);}
 }
 async function loadMasterCompanies(){
  if(masterBusy)return;
  masterBusy=true;masterCount.textContent='Consultando empresas...';
  try{
   const data=await masterRequest('GET');
   if(!Array.isArray(data.companies))throw Error('Resposta inválida da API.');
   masterNav.hidden=false;masterList.replaceChildren();
   const labels={active:'Ativa',suspended:'Suspensa',closed:'Encerrada'};
   cachedCompanies=data.companies;renderCompanyRows();
   cachedAdmins=data.administrators||[];
   renderAdminRows();
   const events=document.getElementById('master-events-list');events.replaceChildren();
   for(const item of data.events||[]){
    const p=document.createElement('p');p.textContent=new Date(item.created_at).toLocaleString('pt-BR')+' · '+item.kind+' · '+item.new_status+' · '+item.reason;events.append(p);
   }
   masterCount.textContent=data.companies.length+' empresa(s) cadastrada(s).';
  }catch(e){masterCount.textContent=e.message;}
  finally{masterBusy=false;}
 }
 masterForm?.addEventListener('submit',async event=>{
  event.preventDefault();
  if(masterBusy)return;
  const name=document.getElementById('master-company-name').value.trim();
  const details=Object.fromEntries([...masterForm.querySelectorAll('[data-company-field]')].map(input=>[input.dataset.companyField,input.value.trim()]));
  if(name.length<2){masterStatus.textContent='Confira os dados da empresa.';return;}
  const button=document.getElementById('master-company-save');button.disabled=true;masterStatus.textContent='Cadastrando empresa...';
  try{
   if(!validCnpj(details.tax_id))throw Error('CNPJ inválido. Confira os dígitos verificadores.');
   if(details.zip_code&&digits(details.zip_code).length!==8)throw Error('CEP deve ter 8 dígitos.');
   for(const key of ['phone','whatsapp'])if(details[key]&&![10,11].includes(digits(details[key]).length))throw Error('Telefone e WhatsApp precisam de DDD e 10 ou 11 dígitos.');
   const created=await masterRequest(editingCompany?'PUT':'POST',{...(editingCompany?{tenant_id:editingCompany}:{}),name,details});
   masterStatus.textContent=editingCompany?'Cadastro atualizado com sucesso.':'Empresa cadastrada. Código: '+created.code+'.';
   resetCompanyEdit();
   await loadMasterCompanies();
  }catch(e){masterStatus.textContent=e.message;}
  finally{button.disabled=false;}
 });
 const organizationApi='https://anna-service-desk-api.elisonborg.workers.dev/api/v1/master/portal-organizations';
 async function loadPortalOrganizations(){
  const list=document.getElementById('portal-org-list');if(!list)return;
  const auth=session();if(!auth)return;list.textContent='Consultando organizações do Portal…';
  try{
   const headers={Authorization:'Bearer '+auth.token,'X-Portal-Authorization':'Bearer '+auth.portalToken};
   const response=await sdFetch(organizationApi,{headers,cache:'no-store'});
   if(!response.ok)throw Error('Não foi possível consultar os vínculos.');
   const data=await response.json();list.replaceChildren();
   for(const o of data.organizations){
    const row=document.createElement('div');row.className='portal-org-row';const info=document.createElement('div');
    const title=document.createElement('strong');title.textContent=o.name;const detail=document.createElement('small');
    const parent=data.organizations.find(x=>x.id===o.parent_id);
    detail.textContent=(parent?'Unidade de '+parent.name:'Matriz / organização')+' · '+(o.effective?'Módulo liberado':'Aguardando liberação no Portal')+' · '+(o.link?.operational?'Vinculada':o.link?'Vínculo inativo':'Não vinculada');
    info.append(title,detail);row.append(info);
    const b=document.createElement('button');b.type='button';b.className='secondary';const disable=o.link?.active===true;
    b.textContent=disable?'Desativar vínculo':o.link?'Reativar vínculo':'Vincular';
    b.disabled=!disable&&!!o.parent_id&&!parent?.link?.operational;
    b.addEventListener('click',async()=>{
     if(!confirm((disable?'Desativar':'Vincular')+' '+o.name+' ao Service Desk? Nenhum histórico será excluído.'))return;
     b.disabled=true;
     try{
      const r=await sdFetch(organizationApi,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({id:o.id,action:disable?'disable':'link',confirm:true}),cache:'no-store'});
      if(!r.ok)throw Error(r.status===409?'Vincule a matriz antes da unidade.':'Não foi possível alterar o vínculo.');
      await loadPortalOrganizations();await loadMasterCompanies();location.reload();
     }catch(e){alert(e.message);b.disabled=false;}
    });row.append(b);list.append(row);
   }
   if(!data.organizations.length)list.textContent='Nenhuma organização ativa no Portal.';
   if(data.orphaned?.length){const p=document.createElement('p');p.textContent=data.orphaned.length+' vínculo(s) preservado(s) de organizações indisponíveis no Portal.';list.append(p);}
  }catch(e){list.textContent=e.message;}
 }
 document.getElementById('portal-org-reload')?.addEventListener('click',loadPortalOrganizations);
 masterNav?.addEventListener('click',loadPortalOrganizations);
  document.getElementById('master-reload')?.addEventListener('click',loadMasterCompanies);
 window.annaSdScopeReady.then(d=>{if(d?.master)loadMasterCompanies();});

 const brandingNav=document.getElementById('branding-nav');
 const brandingTenant=document.getElementById('branding-tenant');
 const brandingForm=document.getElementById('branding-form');
 const brandingStatus=document.getElementById('branding-status');
 const brandingApi='https://anna-service-desk-api.elisonborg.workers.dev/api/v1/admin/branding';
 const brandingLogo=document.getElementById('branding-logo');
 const brandingPreview=document.getElementById('branding-logo-preview');
 const brandingEmpty=document.getElementById('branding-logo-empty');
 function updateBrandingPreview(){
  const url=brandingLogo.value.trim();
  const valid=/^https:\/\//i.test(url);
  brandingPreview.hidden=!valid;brandingEmpty.hidden=valid;
  if(valid)brandingPreview.src=url;else brandingPreview.removeAttribute('src');
 }
 brandingLogo?.addEventListener('input',updateBrandingPreview);
 brandingPreview?.addEventListener('error',()=>{brandingPreview.hidden=true;brandingEmpty.hidden=false;brandingEmpty.textContent='Não foi possível carregar a imagem';});
 document.getElementById('branding-logo-upload')?.addEventListener('click',async()=>{
  const file=document.getElementById('branding-logo-file').files[0];
  if(!file||!['image/png','image/jpeg'].includes(file.type)||file.size>1048576||file.size<32){brandingStatus.textContent='Selecione um arquivo JPG ou PNG de até 1 MB.';return;}
  if(!brandingTenant.value){brandingStatus.textContent='Selecione uma instituição.';return;}
  const button=document.getElementById('branding-logo-upload');button.disabled=true;brandingStatus.textContent='Enviando logotipo...';
  try{
   const base64=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onerror=()=>reject(Error('Falha ao ler imagem'));reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.readAsDataURL(file);});
   const auth=session();if(!auth){logout();return;}
   const response=await sdFetch('https://anna-service-desk-api.elisonborg.workers.dev/api/v1/branding-logo/'+brandingTenant.value,{method:'POST',headers:{Authorization:'Bearer '+auth.token,...(auth.portalToken?{'X-Portal-Authorization':'Bearer '+auth.portalToken}:{}),'Content-Type':'application/json'},body:JSON.stringify({mime:file.type,base64})});
   if(response.status===401){logout();return;}
   if(!response.ok)throw Error(response.status===403?'Sem permissão para enviar o logotipo.':'Falha no envio (HTTP '+response.status+').');
   const result=await response.json();brandingLogo.value=result.logo_url;updateBrandingPreview();
   brandingStatus.textContent='Logotipo enviado. Clique em Salvar personalização para vinculá-lo à instituição.';
  }catch(e){brandingStatus.textContent=e.message;}
  finally{button.disabled=false;}
 });
 const brandingFields={display_name:'branding-name',logo_url:'branding-logo',signature:'branding-signature',contact_email:'branding-email',contact_phone:'branding-phone'};
 async function brandingRequest(method,tenant,body){
  const auth=session();if(!auth){logout();throw Error('Sessão expirada');}
  const headers={Authorization:'Bearer '+auth.token,...(auth.portalToken?{'X-Portal-Authorization':'Bearer '+auth.portalToken}:{})};
  if(tenant)headers['X-Tenant-Id']=tenant;
  if(body){headers['Content-Type']='application/json';}
  const response=await sdFetch(brandingApi,{method,headers,body:body?JSON.stringify(body):undefined,cache:'no-store'});
  if(response.status===401){logout();throw Error('Sessão expirada');}
  if(!response.ok)throw Error(response.status===403?'Sem permissão para esta instituição.':'Falha na operação (HTTP '+response.status+').');
  return response.json();
 }
 async function loadBranding(){
  if(!brandingTenant.value)return;
  brandingStatus.textContent='Carregando configurações...';
  try{
   const data=await brandingRequest('GET',brandingTenant.value);
   for(const [key,id] of Object.entries(brandingFields))document.getElementById(id).value=data.branding?.[key]||'';
   updateBrandingPreview();
   brandingStatus.textContent='Configurações carregadas.';
  }catch(e){brandingStatus.textContent=e.message;}
 }
 brandingTenant?.addEventListener('change',loadBranding);
 brandingForm?.addEventListener('submit',async event=>{
  event.preventDefault();
  if(!brandingTenant.value)return;
  const body=Object.fromEntries(Object.entries(brandingFields).map(([key,id])=>[key,document.getElementById(id).value.trim()]));
  const button=document.getElementById('branding-save');button.disabled=true;brandingStatus.textContent='Salvando...';
  try{await brandingRequest('PUT',brandingTenant.value,body);brandingStatus.textContent='Personalização salva com sucesso.';}
  catch(e){brandingStatus.textContent=e.message;}
  finally{button.disabled=false;}
 });
 async function initBranding(){
  try{
   const data=await brandingRequest('GET');
   if(!Array.isArray(data.tenants)||!data.tenants.length)return;
   brandingNav.hidden=false;
   brandingTenant.replaceChildren(...data.tenants.map(t=>new Option(t.name,t.id)));
   await loadBranding();
  }catch(_){/* Non-managers never see the editor. */}
 }
 window.annaSdScopeReady.then(d=>{if(d&&['manager','master'].includes(d.profile)&&selectedScope!=='all')initBranding();});
 window.annaSdScopeReady.then(d=>{document.getElementById('email-diagnostic-panel').hidden=d?.profile!=='master'||selectedScope==='all';});
 document.getElementById('email-diagnostic-send').addEventListener('click',async()=>{const button=document.getElementById('email-diagnostic-send'),status=document.getElementById('email-diagnostic-status'),a=session();if(!a)return;if(!confirm('Enviar um e-mail de teste para sua própria conta verificada do Portal? Nenhum chamado será criado.'))return;button.disabled=true;status.textContent='Enviando diagnóstico...';try{const r=await sdFetch(BASE+'email/test',{method:'POST',headers:{Authorization:'Bearer '+a.token,'X-Portal-Authorization':'Bearer '+a.portalToken},cache:'no-store'});const d=await r.json();status.textContent=d.status==='sent'?'E-mail aceito pelo Resend. Confira sua caixa de entrada.':d.status==='not_configured'?'Credencial de envio não configurada.':'Não foi possível confirmar o envio.';}catch(_){status.textContent='Falha de conexão.';}finally{button.disabled=false;}});


 const unitSelect=document.getElementById('real-unit');
 const createForm=document.getElementById('real-create-form');
 const createStatus=document.getElementById('real-create-status');
 const modeControls=document.getElementById('real-mode-controls'),testMode=document.getElementById('real-is-test'),testEmail=document.getElementById('real-test-email'),testEmailLabel=document.getElementById('real-test-email-label');
 window.annaSdScopeReady.then(d=>{modeControls.hidden=!d||!['master','manager','supervisor'].includes(d.profile)||selectedScope==='all';});
 testMode.onchange=()=>{testEmailLabel.hidden=!testMode.checked;if(!testMode.checked)testEmail.checked=false;};
 const createButton=document.getElementById('real-submit');
 const success=document.getElementById('real-success');
 const successProtocol=document.getElementById('real-success-protocol');
 const copyFeedback=document.getElementById('real-copy-feedback');
 document.getElementById('real-copy-protocol')?.addEventListener('click',async()=>{
  try{await navigator.clipboard.writeText(successProtocol.textContent);copyFeedback.textContent='Protocolo copiado!';}
  catch(_){copyFeedback.textContent='Selecione o número acima para copiar.';}
 });
 let unitsLoaded=false;
 async function loadUnits(){
  const auth=session();if(!auth){logout();return;}
  unitSelect.replaceChildren(new Option('Carregando unidades...',''));
  try{
   const response=await sdFetch('https://anna-service-desk-api.elisonborg.workers.dev/api/v1/units',{headers:{Authorization:'Bearer '+auth.token,...(auth.portalToken?{'X-Portal-Authorization':'Bearer '+auth.portalToken}:{})},cache:'no-store'});
   if(response.status===401){logout();return;}
   if(!response.ok)throw Error('HTTP '+response.status);
   const data=await response.json();if(!Array.isArray(data.units))throw Error('invalid units');
   unitSelect.replaceChildren(new Option(data.units.length?'Selecione a unidade':'Nenhuma unidade autorizada',''));
   for(const unit of data.units){
    if(typeof unit.id==='string'&&typeof unit.name==='string')unitSelect.add(new Option(unit.tenant_code+' · '+unit.name,unit.id));
   }
   if(data.units.length===1)unitSelect.value=data.units[0].id;
   unitsLoaded=true;
  }catch(_){unitSelect.replaceChildren(new Option('Não foi possível carregar unidades',''));unitsLoaded=false;}
 }
 // A retry with the same form content keeps its key, even across a page reload.
 const requestStorage='anna_sd_ticket_request_v9';
 async function getRequestKey(data,auth){
  const value=JSON.stringify([auth.email||'',data.unit_id,data.category_code,data.title,data.description,data.priority,data.is_test,data.allow_test_email]);
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),b=>b.toString(16).padStart(2,'0')).join('');
  let previous=null;try{previous=JSON.parse(sessionStorage.getItem(requestStorage)||'null');}catch(_){}
  if(previous?.hash===hash&&typeof previous.key==='string')return previous.key;
  const key=crypto.randomUUID();sessionStorage.setItem(requestStorage,JSON.stringify({hash,key}));return key;
 }
 createForm?.addEventListener('submit',async event=>{
  event.preventDefault();
  if(!unitsLoaded||!unitSelect.value||document.getElementById('real-category').dataset.ready!=='true'){createStatus.textContent='Selecione uma unidade autorizada.';return;}
  const auth=session();if(!auth){logout();return;}
  createButton.disabled=true;createStatus.textContent='Registrando chamado...';
  const category=document.getElementById('real-category');
  const data={unit_id:unitSelect.value,category_code:category.value,category_label:category.selectedOptions[0].textContent,title:document.getElementById('real-title').value.trim(),description:document.getElementById('real-description').value.trim(),priority:document.getElementById('real-priority').value,is_test:testMode.checked,allow_test_email:testMode.checked&&testEmail.checked};
  try{
   data.request_key=await getRequestKey(data,auth);
   const response=await sdFetch(API,{method:'POST',headers:{Authorization:'Bearer '+auth.token,...(auth.portalToken?{'X-Portal-Authorization':'Bearer '+auth.portalToken}:{}),'Content-Type':'application/json'},body:JSON.stringify(data),cache:'no-store'});
   if(response.status===401){logout();return;}
   if(!response.ok){createStatus.textContent=response.status===403?'Sem permissão para registrar nesta unidade.':response.status===409?'Chave de tentativa conflitante; confira o chamado antes de registrar novamente.':'Falha no cadastro (HTTP '+response.status+').';return;}
   const result=await response.json();
   const protocol=displayProtocol(result.ticket);
   if(protocol)sessionStorage.removeItem(requestStorage);
   if(protocol){successProtocol.textContent=protocol;success.hidden=false;copyFeedback.textContent='';success.scrollIntoView({behavior:'smooth',block:'start'});}
   const routingInfo=result.routing_status==='test_manual'?' Homologação, fora dos indicadores reais.':result.routing_status==='assigned'?' Encaminhado automaticamente à equipe técnica.':' Disponível na fila manual.';
   const emailInfo=result.email_status==='sent'?' Confirmação aceita pelo serviço de e-mail.':result.email_status==='disabled_or_unavailable'?' E-mail não enviado (configuração ou destinatário indisponível).':result.email_status==='failed'?' Chamado salvo, mas não foi possível confirmar o envio do e-mail.':result.email_status==='not_configured'?' Envio por e-mail aguardando configuração do servidor.':' E-mail do solicitante indisponível.';
   createStatus.textContent=result.replayed?'Chamado já registrado. Protocolo recuperado sem gerar duplicidade.':(protocol?'Cadastro concluído. Protocolo destacado acima.':'Cadastro concluído. Consulte o protocolo na lista.')+emailInfo+routingInfo+(result.coverage_status==='verified'?' Cobertura contratual registrada.':result.coverage_status==='unavailable'?' Cobertura não confirmada; chamado registrado.':'');window.annaSdRefreshNotifications?.();
   createForm.reset();testEmailLabel.hidden=true;unitSelect.value=selectedScope;realPage=1;document.getElementById('real-category').dispatchEvent(new Event('change'));
   await loadTickets();
  }catch(_){createStatus.textContent='Falha de conexão ao registrar. Tente novamente com os mesmos dados para recuperar o protocolo sem duplicar.';}
  finally{createButton.disabled=document.getElementById('real-category').dataset.ready!=='true';}
 });
 const reportStatus=document.getElementById('institutional-report-status');
 const dashboardStatus=document.getElementById('institutional-dashboard-status');
 let institutionalTickets=[],reportPage=1,reportTotal=0,reportGeneration=0,lastReportQuery=null;
 const slaLabels={not_configured:'Sem meta',pending:'No prazo',overdue:'Vencido',met:'Cumprido',late:'Fora do prazo'};
 const formatDate=value=>{const date=value?new Date(value):null;return date&&!Number.isNaN(date.valueOf())?date.toLocaleString('pt-BR',{timeZone:'America/Fortaleza'}):'—';};
 const brazilDay=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Fortaleza',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const shiftDay=(day,n)=>{const d=new Date(day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
 function reportQuery(report){
  const p=new URLSearchParams();
  if(report){for(const k of ['from','to','status','priority','protocol','mode']){const v=document.getElementById('report-'+k).value;if(v)p.set(k,v);}p.set('page',String(reportPage));}
  else{const focus=document.getElementById('institutional-monitor-focus').value,period=document.getElementById('institutional-monitor-period').value;p.set('focus',focus);if(period!=='all'){p.set('from',shiftDay(brazilDay(),1-Number(period)));p.set('to',brazilDay());}}
  return p;
 }
 async function reportRequest(query){
  const auth=session();if(!auth){logout();throw Error('session');}
  const r=await sdFetch(BASE+'reports?'+query.toString(),{headers:{Authorization:'Bearer '+auth.token,'X-Portal-Authorization':'Bearer '+auth.portalToken},cache:'no-store'});
  if(!r.ok)throw Error(r.status===422?'Limite de exportação: 1.000 registros. Reduza o período ou use a exportação por página.':r.status===400?'Confira as datas e filtros.':'Não foi possível consultar os dados.');
  return r.json();
 }
 async function loadInstitutionalReports(){
  const g=++reportGeneration,report=!document.getElementById('relatorios-institucionais').hidden;
  dashboardStatus.textContent='Consultando indicadores autorizados...';
  reportStatus.textContent='Consultando registros autorizados...';
  document.getElementById('institutional-report-export').disabled=true;
  document.getElementById('report-export-page').disabled=true;
  document.getElementById('report-previous').disabled=true;document.getElementById('report-next').disabled=true;
  try{
   const query=reportQuery(report),data=await reportRequest(query);
   if(g!==reportGeneration)return;
   if(!Array.isArray(data.tickets)||!Number.isInteger(data.total))throw Error('Resposta inválida.');
   const total=data.total,count=status=>data.status[status]||0;
   const put=(id,value)=>document.getElementById(id).textContent=String(value);
   for(const [id,value] of [['institutional-total',total],['institutional-open',count('open')],['institutional-progress',count('in_progress')],['institutional-resolved',count('resolved')],['institutional-pending',count('pending')],['institutional-closed',count('closed')],['sla-response-overdue',data.response_sla.overdue||0],['sla-resolution-overdue',data.resolution_sla.overdue||0],['institutional-critical',data.critical],['institutional-completion',total?Math.round(100*(count('resolved')+count('closed'))/total)+'%':'—']])put(id,value);
   for(const [kind,counts] of [['response',data.response_sla],['resolution',data.resolution_sla]]){put('sla-'+kind+'-detail',Object.entries(slaLabels).map(([k,v])=>v+': '+(counts[k]||0)).join(' · '));}
   put('sla-response-average',data.response_avg_minutes==null?'—':data.response_avg_minutes.toLocaleString('pt-BR')+' min');
   put('sla-resolution-average',data.resolution_avg_minutes==null?'—':data.resolution_avg_minutes.toLocaleString('pt-BR')+' min');
   document.querySelector('.institutional-priority-alert').dataset.alert=String(data.critical>0);
   function renderBreakdown(elementId,entries){
    const root=document.getElementById(elementId);root.replaceChildren();
    if(!total){root.textContent='Nenhum chamado no filtro selecionado.';return;}
    for(const [label,n] of entries){const row=document.createElement('div');row.className='institutional-bar-row';const name=document.createElement('span');name.textContent=label;name.title=label;const track=document.createElement('div');track.className='institutional-bar-track';const fill=document.createElement('div');fill.className='institutional-bar-fill';fill.style.width=(100*n/total)+'%';track.append(fill);const number=document.createElement('span');number.className='institutional-bar-count';number.textContent=String(n);row.append(name,track,number);root.append(row);}
   }
   renderBreakdown('institutional-status-breakdown',Object.entries({open:'Abertos',in_progress:'Em atendimento',pending:'Pendentes',resolved:'Resolvidos',closed:'Fechados'}).map(([k,label])=>[label,count(k)]));
   renderBreakdown('institutional-priority-breakdown',[['Alta',data.priority.high||0],['Normal',data.priority.normal||0],['Baixa',data.priority.low||0]]);
   renderBreakdown('institutional-category-breakdown',Object.entries(data.categories).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'pt-BR')));
   const weekly=document.getElementById('institutional-weekly-breakdown');weekly.replaceChildren();const days=Array.from({length:7},(_,i)=>shiftDay(brazilDay(),i-6));const maximum=Math.max(1,...days.map(d=>data.week[d]||0));
   for(const day of days){const col=document.createElement('div');col.className='institutional-weekly-day';const number=document.createElement('strong');number.textContent=String(data.week[day]||0);const track=document.createElement('div');track.className='institutional-weekly-track';const fill=document.createElement('div');fill.className='institutional-weekly-fill';fill.style.height=(100*(data.week[day]||0)/maximum)+'%';track.append(fill);const label=document.createElement('span');label.textContent=day.slice(8)+'/'+day.slice(5,7);col.append(number,track,label);weekly.append(col);}
   dashboardStatus.textContent='Dados reais autorizados · '+total+' registro(s) no filtro selecionado.';
   put('institutional-monitor-updated','Última atualização: '+formatDate(new Date()));
   if(report){
    institutionalTickets=data.tickets;reportTotal=total;lastReportQuery=query;
    const body=document.getElementById('institutional-report-body');body.replaceChildren();
    for(const t of institutionalTickets){const tr=document.createElement('tr');for(const value of [displayProtocol(t)||'—',[t.tenant_name,t.unit_name].filter(Boolean).join(' · '),(t.title||'—')+(t.is_test?' · HOMOLOGAÇÃO':''),statusNames[t.status]||t.status,priorityNames[t.priority]||t.priority,slaLabels[t.response_sla]||'Sem meta',slaLabels[t.resolution_sla]||'Sem meta',formatDate(t.created_at)]){const td=document.createElement('td');td.textContent=value;tr.append(td);}body.append(tr);}
    reportStatus.textContent=total+' registro(s) · Página '+reportPage+' de '+Math.max(1,Math.ceil(total/50))+(total>1000?' · Exportação integral disponível após reduzir os filtros para até 1.000 registros.':'');
    document.getElementById('report-previous').disabled=reportPage<=1;document.getElementById('report-next').disabled=reportPage*50>=total;
    document.getElementById('institutional-report-export').disabled=!total||total>1000;document.getElementById('report-export-page').disabled=!institutionalTickets.length;
   }
  }catch(e){if(g!==reportGeneration)return;institutionalTickets=[];lastReportQuery=null;for(const id of ['institutional-report-body','institutional-status-breakdown','institutional-priority-breakdown','institutional-category-breakdown','institutional-weekly-breakdown'])document.getElementById(id).replaceChildren();for(const id of ['institutional-total','institutional-open','institutional-progress','institutional-resolved','institutional-pending','institutional-closed','institutional-critical','institutional-completion','sla-response-overdue','sla-resolution-overdue','sla-response-detail','sla-resolution-detail','sla-response-average','sla-resolution-average'])document.getElementById(id).textContent='—';dashboardStatus.textContent='Não foi possível carregar os indicadores.';reportStatus.textContent=e.message;}
 }
 document.getElementById('report-filters').addEventListener('submit',e=>{e.preventDefault();reportPage=1;loadInstitutionalReports();});
 document.getElementById('report-previous').addEventListener('click',()=>{if(reportPage>1){reportPage--;loadInstitutionalReports();}});
 document.getElementById('report-next').addEventListener('click',()=>{if(reportPage*50<reportTotal){reportPage++;loadInstitutionalReports();}});
 const monitorFocus=document.getElementById('institutional-monitor-focus');
 const params=new URLSearchParams(location.search);
 const requestedFocus=params.get('monitor');
 const requestedPeriod=params.get('period');
 const monitorPeriod=document.getElementById('institutional-monitor-period');
 if(['all','7','30'].includes(requestedPeriod)&&monitorPeriod)monitorPeriod.value=requestedPeriod;
 if(['all','active','high'].includes(requestedFocus)&&monitorFocus){
  monitorFocus.value=requestedFocus;
  // Navigation module is loaded separately; use the existing view button.

 }
 document.getElementById('institutional-monitor-focus')?.addEventListener('change',loadInstitutionalReports);
 monitorPeriod?.addEventListener('change',loadInstitutionalReports);
 for(const [view,button] of [['painel-institucional','institutional-dashboard-refresh'],['relatorios-institucionais','institutional-report-refresh']]){
  document.querySelector('.sidebar [data-view="'+view+'"]')?.addEventListener('click',loadInstitutionalReports);
  document.getElementById(button)?.addEventListener('click',loadInstitutionalReports);
 }
 let monitorTimer=null;
 const monitorButton=document.getElementById('institutional-monitor-toggle');
 function stopMonitoring(){
  if(monitorTimer!==null){clearInterval(monitorTimer);monitorTimer=null;}
  document.body.classList.remove('institutional-monitor-mode');
  monitorButton.textContent='Modo Monitoramento';
  if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});
 }
 async function activateMonitoring(){
  if(document.body.classList.contains('institutional-monitor-mode'))return;
  document.body.classList.add('institutional-monitor-mode');
  monitorButton.textContent='Sair do monitoramento';
  await loadInstitutionalReports();
  // Fullscreen may require a direct user gesture in the new tab.
  if(document.documentElement.requestFullscreen)document.documentElement.requestFullscreen().catch(()=>{});
  monitorTimer=setInterval(()=>{
   if(!session()){stopMonitoring();logout();return;}
   if(document.visibilityState==='visible')loadInstitutionalReports();
  },60000);
 }
 monitorButton?.addEventListener('click',()=>{
  if(document.body.classList.contains('institutional-monitor-mode')){stopMonitoring();return;}
  if(!new URLSearchParams(location.search).has('monitor')){
   const url=new URL(location.href);
   url.searchParams.set('monitor',monitorFocus?.value||'all');
   url.searchParams.set('period',monitorPeriod?.value||'all');
   const separate=window.open(url.href,'_blank');
   if(!separate)alert('O navegador bloqueou a nova guia. Permita pop-ups deste site e tente novamente.');
   return;
  }
  activateMonitoring();
 });
 if(['all','active','high'].includes(requestedFocus)){
  // Open directly in branded monitoring mode; fullscreen depends on browser permission.
  window.annaSdScopeReady.then(d=>{if(d){document.querySelector('[data-view="painel-institucional"]').click();activateMonitoring();}});
 }
 document.addEventListener('fullscreenchange',()=>{
  if(!document.fullscreenElement&&document.body.classList.contains('institutional-monitor-mode'))stopMonitoring();
 });
 document.querySelectorAll('.sidebar [data-view]').forEach(button=>button.addEventListener('click',()=>{
  if(document.body.classList.contains('institutional-monitor-mode'))stopMonitoring();
 }));
 function exportReport(tickets){
  if(!tickets.length)return;
  const quote=value=>{let v=String(value??'');if(/^[\s]*[=+@-]/.test(v))v="'"+v;return '"'+v.replace(/"/g,'""')+'"';};
  const technical=activeProfile!=='requester';const rows=[['Protocolo do cliente','Tipo','Organização / unidade','Assunto','Categoria','Situação','Prioridade','SLA resposta','Prazo resposta','SLA solução','Prazo solução','Criado em',...(technical?['Código interno']:[])],...tickets.map(t=>[displayProtocol(t),t.is_test?'Homologação':'Operacional',[t.tenant_name,t.unit_name].filter(Boolean).join(' · '),t.title,t.category_label,statusNames[t.status]||t.status,priorityNames[t.priority]||t.priority,slaLabels[t.response_sla]||'Sem meta',formatDate(t.response_due_at),slaLabels[t.resolution_sla]||'Sem meta',formatDate(t.resolution_due_at),formatDate(t.created_at),...(technical?[t.public_protocol]:[])])];
  const csv='\uFEFF'+rows.map(row=>row.map(quote).join(';')).join('\r\n');
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download='anna-service-desk-relatorio.csv';link.hidden=true;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 document.getElementById('report-export-page').addEventListener('click',()=>exportReport(institutionalTickets));
 document.getElementById('institutional-report-export').addEventListener('click',async()=>{if(!lastReportQuery)return;const button=document.getElementById('institutional-report-export'),generation=reportGeneration;button.disabled=true;try{const p=new URLSearchParams(lastReportQuery);p.set('page','1');p.set('export','1');const data=await reportRequest(p);if(generation===reportGeneration)exportReport(data.tickets);}catch(e){if(generation===reportGeneration)reportStatus.textContent=e.message;}finally{if(generation===reportGeneration)button.disabled=false;}});
 const alertForm=document.getElementById('sla-alert-form'),alertStatus=document.getElementById('sla-alert-status');
 async function alertSettings(body){
  const auth=session();if(!auth)return;
  const r=await sdFetch(BASE+'sla-alerts',{method:body?'PUT':'GET',headers:{Authorization:'Bearer '+auth.token,'X-Portal-Authorization':'Bearer '+auth.portalToken,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store'});
  if(!r.ok)throw Error('Não foi possível consultar ou salvar a configuração.');
  return r.json();
 }
 async function loadAlertSettings(){alertForm.hidden=true;if(selectedScope==='all'||activeProfile==='requester')return;try{const d=await alertSettings();if(!d.can_manage)return;document.getElementById('sla-alert-enabled').checked=d.enabled;document.getElementById('sla-alert-minutes').value=d.warning_minutes;alertForm.hidden=false;alertStatus.textContent='Configuração da unidade selecionada.';}catch(_){alertForm.hidden=true;}}
 document.querySelector('[data-view="relatorios-institucionais"]').addEventListener('click',loadAlertSettings);
 alertForm.addEventListener('submit',async e=>{e.preventDefault();const button=alertForm.querySelector('button');button.disabled=true;try{await alertSettings({enabled:document.getElementById('sla-alert-enabled').checked,warning_minutes:Number(document.getElementById('sla-alert-minutes').value)});alertStatus.textContent='Configuração salva. Histórico preservado.';}catch(e){alertStatus.textContent=e.message;}finally{button.disabled=false;}});
 const incidentPanel=document.getElementById('connect-incidents'),incidentForm=document.getElementById('connect-incident-form'),incidentStatus=document.getElementById('connect-incident-status');let incidentConfig=null;
 const $i=id=>document.getElementById(id);
 function clearConnectToken(){$i('connect-token').value='';$i('connect-credential').hidden=true;}
 function renderIncident(){const route=incidentConfig?.routes?.find(x=>x.source===$i('connect-source').value);if(!route)return;$i('connect-category').replaceChildren(...incidentConfig.services.map(s=>new Option(s.label,s.code)));if(!incidentConfig.services.some(s=>s.code===route.category_code))$i('connect-category').add(new Option(route.category_code+' (inativo)',route.category_code));$i('connect-category').value=route.category_code;$i('connect-priority').value=route.priority;$i('connect-enabled').checked=route.enabled;$i('connect-rotate').checked=false;incidentStatus.textContent=route.enabled?'Recebimento habilitado nesta unidade.':'Recebimento desabilitado nesta unidade.';}
 async function incidentRequest(body){const a=session();if(!a)throw Error('Sessão expirada.');const r=await sdFetch(BASE+'connect/settings',{method:body?'PUT':'GET',headers:{Authorization:'Bearer '+a.token,'X-Portal-Authorization':'Bearer '+a.portalToken,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store'});if(!r.ok)throw Error(r.status===403?'Sem liberação institucional da origem ou permissão administrativa.':'Não foi possível salvar/consultar a integração.');return r.json();}
 async function loadIncidentConfig(){incidentPanel.hidden=true;clearConnectToken();if(selectedScope==='all'||!['master','manager','supervisor'].includes(activeProfile))return;try{incidentConfig=await incidentRequest();renderIncident();incidentPanel.hidden=false;}catch(_){incidentPanel.hidden=true;}}
 document.querySelector('[data-view="relatorios-institucionais"]').addEventListener('click',loadIncidentConfig);
 $i('connect-source').addEventListener('change',()=>{clearConnectToken();renderIncident();});
 $i('connect-clear').addEventListener('click',clearConnectToken);
 $i('connect-copy').addEventListener('click',async()=>{try{await navigator.clipboard.writeText($i('connect-token').value);incidentStatus.textContent='Chave copiada; armazene no produtor autorizado.';}catch(_){incidentStatus.textContent='Não foi possível copiar. Use a chave no campo protegido.';}});
 incidentForm.addEventListener('submit',async e=>{e.preventDefault();clearConnectToken();const route=incidentConfig?.routes?.find(x=>x.source===$i('connect-source').value),enabled=$i('connect-enabled').checked,rotate=enabled&&($i('connect-rotate').checked||!route?.has_key),button=incidentForm.querySelector('button');button.disabled=true;try{const d=await incidentRequest({source:$i('connect-source').value,enabled,rotate,category_code:$i('connect-category').value,priority:$i('connect-priority').value});incidentConfig=d;renderIncident();if(d.credential){$i('connect-token').value=d.credential;$i('connect-credential').hidden=false;}incidentStatus.textContent='Integração salva. Nenhum chamado anterior alterado.';}catch(e){incidentStatus.textContent=e.message;}finally{button.disabled=false;}});
 const lifecycleForm=document.getElementById('lifecycle-settings');
 const lifeLabels={created:'Abertura',assigned:'Encaminhado',open:'Reaberto',in_progress:'Em atendimento',pending:'Pendente',resolved:'Resolvido',closed:'Encerrado'};
 const deliveryLabels={waiting:'Não confirmado',pending:'Preparando envio',sending:'Enviando',disabled:'Desativado',sent:'Aceito pelo Resend',accepted:'Aceito pelo Resend',delivered:'Entregue',delivery_delayed:'Entrega atrasada',bounced:'Rejeitado pelo destinatário',failed:'Falha / sem confirmação',complained:'Marcado como spam',suppressed:'Bloqueado pelo provedor',payload_changed:'Reenvio bloqueado: dados divergentes',recipient_unavailable:'Destinatário indisponível',not_configured:'Envio não configurado'};
 async function lifecycleRequest(path,body){const a=session();if(!a)throw Error('Sessão expirada.');const r=await sdFetch(BASE+path,{method:body?'PUT':'GET',headers:{Authorization:'Bearer '+a.token,'X-Portal-Authorization':'Bearer '+a.portalToken,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store'});if(!r.ok)throw Error('Comunicação indisponível neste acesso.');return r.json();}
 function lifeText(tag,value){const node=document.createElement(tag);node.textContent=value;return node;}
 function showLifecycleSettings(data){for(const k of ['opening','progress','closing'])document.getElementById('lifecycle-'+k).checked=data[k]===true;const log=document.getElementById('lifecycle-log');log.replaceChildren();for(const e of data.recent||[]){const row=lifeText('p',displayProtocol(e)+' · '+lifeLabels[e.kind]+' · '+(deliveryLabels[e.delivery_status||e.email_status]||e.email_status)+' · '+formatDate(e.created_at)+(e.is_test?' · HOMOLOGAÇÃO':''));if(e.can_retry){const retry=lifeText('button','Tentar reenvio');retry.type='button';retry.className='secondary';retry.onclick=async()=>{if(!confirm('Tentar reenvio da atualização? O sistema verifica destinatário, estado e duplicidade.'))return;retry.disabled=true;try{const a=session();const r=await sdFetch(BASE+'email/retry',{method:'POST',headers:{Authorization:'Bearer '+a.token,'X-Portal-Authorization':'Bearer '+a.portalToken,'Content-Type':'application/json'},body:JSON.stringify({event_id:e.id}),cache:'no-store'});const d=await r.json();document.getElementById('lifecycle-settings-status').textContent=d.status==='sent'?'Reenvio aceito pelo Resend.':d.status==='payload_changed'?'Reenvio bloqueado: informações ou destinatário não compatíveis. Corrija no Portal.':d.status==='retry_unavailable'?'Reenvio indisponível para este evento.':'Não foi possível confirmar o reenvio.';await loadLifecycleSettings();}catch(_){document.getElementById('lifecycle-settings-status').textContent='Falha de conexão.';}finally{retry.disabled=false;}};row.append(' ',retry);}log.append(row);}if(!log.children.length)log.append(lifeText('p','Nenhuma comunicação nova registrada.'));const ratings=data.ratings||{},test=data.test_ratings||{};document.getElementById('lifecycle-rating-summary').textContent='Avaliações operacionais: '+(ratings.count||0)+(ratings.average!=null?' · Média '+Number(ratings.average).toLocaleString('pt-BR')+'/5':'')+' · Homologação (separada): '+(test.count||0);document.getElementById('lifecycle-webhook-status').textContent=data.webhook_configured?'Retorno de entrega do Resend configurado.':'Retorno de entrega aguardando configuração; aceite não equivale à entrega.';lifecycleForm.hidden=false;}
 async function loadLifecycleSettings(){lifecycleForm.hidden=true;if(selectedScope==='all'||!['manager','supervisor','master'].includes(activeProfile))return;try{showLifecycleSettings(await lifecycleRequest('email/settings'));}catch(_){}}
 document.querySelector('[data-view="relatorios-institucionais"]').addEventListener('click',loadLifecycleSettings);
 lifecycleForm.addEventListener('submit',async e=>{e.preventDefault();const btn=lifecycleForm.querySelector('button'),status=document.getElementById('lifecycle-settings-status');btn.disabled=true;try{const settings=Object.fromEntries(['opening','progress','closing'].map(k=>[k,document.getElementById('lifecycle-'+k).checked]));showLifecycleSettings(await lifecycleRequest('email/settings',settings));status.textContent='Comunicação salva. Nenhum envio retroativo.';}catch(e){status.textContent=e.message;}finally{btn.disabled=false;}});
 async function showLifecycle(ticket){const host=document.getElementById('real-lifecycle');const target=document.createElement('section');host.replaceChildren(target);if(selectedScope==='all')return;target.append(lifeText('h3','Acompanhamento do atendimento'));try{const d=await lifecycleRequest('tickets/'+ticket.id+'/lifecycle');if(!target.isConnected)return;const render=data=>{target.replaceChildren(lifeText('h3','Acompanhamento do atendimento'));const timeline=[...(data.events||[]),...(data.replies||[]).map(r=>({...r,kind:'requester_reply',public_message:r.message}))].sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));for(const e of timeline)target.append(lifeText('p',formatDate(e.created_at)+' · '+(e.kind==='requester_reply'?'Solicitante':lifeLabels[e.kind])+(e.public_message?' — '+e.public_message:'')));if(!timeline.length)target.append(lifeText('p','Nenhuma atualização pública nova.'));if(data.can_reply){const input=document.createElement('textarea');input.maxLength=2000;input.rows=3;input.setAttribute('aria-label','Informação complementar ao chamado');input.placeholder='Responda à solicitação ou informe novos detalhes';const reply=lifeText('button','Enviar informação complementar');reply.type='button';reply.className='secondary';let key=null,last='';reply.onclick=async()=>{const val=input.value.trim();if(!val)return;if(val!==last||!key){key=crypto.randomUUID();last=val;}reply.disabled=true;try{const result=await lifecycleRequest('tickets/'+ticket.id+'/lifecycle',{reply:val,request_key:key});render(result);}catch(e){target.append(lifeText('p',e.message+' Tente novamente com o mesmo texto.'));reply.disabled=false;}};target.append(input,reply);}if(data.rating!=null)target.append(lifeText('p','Avaliação registrada: '+data.rating+'/5.'));if(data.can_rate){const select=document.createElement('select');select.setAttribute('aria-label','Nota de satisfação');select.add(new Option('Selecione uma nota',''));for(let i=1;i<=5;i++)select.add(new Option(i+' / 5',String(i)));const button=lifeText('button','Avaliar atendimento');button.type='button';button.className='secondary';button.onclick=async()=>{if(!select.value)return;button.disabled=true;try{render(await lifecycleRequest('tickets/'+ticket.id+'/lifecycle',{score:Number(select.value)}));}catch(e){target.append(lifeText('p',e.message));button.disabled=false;}};target.append(select,button);}};render(d);}catch(e){if(target.isConnected)target.append(lifeText('p',e.message));}}
 const status=document.getElementById('real-tickets-status');
 const tbody=document.getElementById('real-tickets-body');
 const detail=document.getElementById('real-ticket-detail');
 const detailContent=document.getElementById('real-ticket-detail-content');
 const statusNames={open:'Aberto',in_progress:'Em atendimento',pending:'Pendente',resolved:'Resolvido',closed:'Fechado'};
 const priorityNames={low:'Baixa',normal:'Normal',high:'Alta'};
 document.getElementById('real-detail-close')?.addEventListener('click',()=>{detail.hidden=true;detailContent.replaceChildren();document.getElementById('real-lifecycle').replaceChildren();document.getElementById('real-evidence').replaceChildren();document.getElementById('real-coverage').replaceChildren();});
 function showTicketDetail(ticket){
  detailContent.replaceChildren();
  const date=ticket.created_at?new Date(ticket.created_at):null;
  const fields=[['Protocolo do cliente',displayProtocol(ticket)],['Tipo',ticket.is_test?'Homologação':'Operacional'],['Organização / unidade',[ticket.tenant_name,ticket.unit_name].filter(Boolean).join(' · ')],['Assunto',ticket.title],['Descrição',ticket.description],['Categoria',ticket.category_label],['Situação',statusNames[ticket.status]||ticket.status],['Prioridade',priorityNames[ticket.priority]||ticket.priority],['SLA de resposta',(slaLabels[ticket.response_sla]||'Sem meta')+(ticket.response_due_at?' · '+formatDate(ticket.response_due_at):'')],['SLA de solução',(slaLabels[ticket.resolution_sla]||'Sem meta')+(ticket.resolution_due_at?' · '+formatDate(ticket.resolution_due_at):'')],['Criado em',date&&!Number.isNaN(date.valueOf())?date.toLocaleString('pt-BR',{timeZone:'America/Fortaleza'}):'']];
  for(const [label,value] of fields){const dt=document.createElement('dt');dt.textContent=label;const dd=document.createElement('dd');dd.textContent=value||'—';detailContent.append(dt,dd);}
  if(activeProfile!=='requester'&&ticket.public_protocol){const dt=document.createElement('dt');dt.textContent='Identificação técnica';const dd=document.createElement('dd');dd.append(techProtocolDetail(ticket));detailContent.append(dt,dd);}showLifecycle(ticket);document.getElementById('real-coverage').replaceChildren(window.annaSdCoveragePanel(ticket));document.getElementById('real-evidence').replaceChildren(window.annaSdEvidencePanel(ticket));detail.hidden=false;detail.scrollIntoView({behavior:'smooth',block:'nearest'});
 }
 let pending=false,realPage=1,realTotal=0,realProtocol=deepProtocol,autoOpen=!!deepProtocol;
 if(deepProtocol)document.getElementById('real-protocol').value=deepProtocol;
 document.getElementById('real-search-form').addEventListener('submit',e=>{e.preventDefault();if(pending)return;autoOpen=false;realProtocol=document.getElementById('real-protocol').value.trim();realPage=1;loadTickets();});
 document.getElementById('real-mode-filter').onchange=()=>{if(!pending){realPage=1;loadTickets();}};
 document.getElementById('real-search-clear').addEventListener('click',()=>{if(pending)return;autoOpen=false;document.getElementById('real-protocol').value='';realProtocol='';realPage=1;loadTickets();});
 async function loadTickets(){
  if(pending)return;
  const auth=session();
  if(!auth){logout();return;}
  pending=true;status.textContent='Consultando chamados autorizados...';document.getElementById('real-prev').disabled=true;document.getElementById('real-next').disabled=true;
  tbody.replaceChildren();
  detail.hidden=true;detailContent.replaceChildren();document.getElementById('real-lifecycle').replaceChildren();document.getElementById('real-evidence').replaceChildren();document.getElementById('real-coverage').replaceChildren();
  try{
   const response=await sdFetch(API+'?'+new URLSearchParams({page:String(realPage),protocol:realProtocol,mode:document.getElementById('real-mode-filter').value}),{headers:{Authorization:'Bearer '+auth.token,...(auth.portalToken?{'X-Portal-Authorization':'Bearer '+auth.portalToken}:{})},cache:'no-store',mode:'cors'});
   if(response.status===401){logout();return;}
   if(!response.ok){status.textContent='Não foi possível consultar os chamados (HTTP '+response.status+').';return;}
   const data=await response.json();
   if(!Array.isArray(data.tickets))throw Error('invalid response');
   realTotal=Number.isInteger(data.total)?data.total:data.tickets.length;status.textContent=realTotal?realTotal+' chamado(s) autorizado(s) · Página '+realPage+' de '+Math.max(1,Math.ceil(realTotal/50))+'.':'Nenhum chamado real disponível para esta conta.';document.getElementById('real-prev').disabled=realPage<=1;document.getElementById('real-next').disabled=realPage*50>=realTotal;
   for(const ticket of data.tickets){
    const tr=document.createElement('tr');
    const date=ticket.created_at?new Date(ticket.created_at):null;
    const first=document.createElement('td');const open=document.createElement('button');open.type='button';open.className='real-protocol-button';open.textContent=displayProtocol(ticket)||'Consultar';open.title='Consultar detalhes do chamado';open.addEventListener('click',()=>showTicketDetail(ticket));first.append(open);if(ticket.is_test){const badge=document.createElement('span');badge.className='test-badge';badge.textContent='TESTE';first.append(badge);}tr.append(first);
    for(const value of [[ticket.tenant_name,ticket.unit_name].filter(Boolean).join(' · '),ticket.title||'',statusNames[ticket.status]||ticket.status||'',priorityNames[ticket.priority]||ticket.priority||'',slaLabels[ticket.resolution_sla]||'Sem meta',date&&!Number.isNaN(date.valueOf())?date.toLocaleString('pt-BR',{timeZone:'America/Fortaleza'}):'']){
     const td=document.createElement('td');td.textContent=String(value);tr.append(td);
    }
    tbody.append(tr);
   }
   if(autoOpen){autoOpen=false;if(data.tickets.length===1)showTicketDetail(data.tickets[0]);}
  }catch(_){status.textContent='Falha ao consultar a API. Tente novamente.';}
  finally{pending=false;}
 }
 document.getElementById('real-prev').addEventListener('click',()=>{if(!pending&&realPage>1){realPage--;loadTickets();}});
 document.getElementById('real-next').addEventListener('click',()=>{if(!pending&&realPage*50<realTotal){realPage++;loadTickets();}});
 document.getElementById('reload-real-tickets')?.addEventListener('click',loadTickets);
 document.querySelector('[data-view="reais"]')?.addEventListener('click',()=>{loadTickets();loadUnits();});
 document.getElementById('new-top').addEventListener('click',()=>{document.querySelector('[data-view="reais"]').click();document.querySelector('.real-create').open=true;document.getElementById('real-title').focus();});
 window.annaSdScopeReady.then(d=>{if(d&&!new URLSearchParams(location.search).has('monitor'))document.querySelector('[data-view="reais"]').click();});
}
