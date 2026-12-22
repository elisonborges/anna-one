(()=>{'use strict';
const $=x=>document.getElementById(x);let token='',clientId=null,master=false,data=null,busy=false,loadedClient=null;
const fmt=x=>String(x??'');
const node=(tag,t)=>{const el=document.createElement(tag);el.textContent=fmt(t);return el};
const activeClient=()=>master?$('client').value:clientId;
const status=x=>$('fcStatus').textContent=x;
async function api(body){const cid=activeClient();if(!cid)throw Error('Selecione uma instituição');const r=await fetch('/api/centers?client='+encodeURIComponent(cid),{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store'});const d=await r.json();if(!r.ok)throw Error(d.error||'Falha na consulta');return d}
const select=(id,rows)=>{const e=$(id),old=e.value;e.replaceChildren(...rows.map(r=>new Option(r.name,String(r.id))));if(rows.some(r=>fmt(r.id)===old))e.value=old;e.disabled=!rows.length};
const button=(label,fn)=>{const b=node('button',label);b.type='button';b.onclick=fn;return b};
const participantName=id=>data.participants.find(p=>fmt(p.id)===fmt(id))?.name||'Instituição vinculada';
const centerName=id=>data.centers.find(c=>fmt(c.id)===fmt(id))?.name||'Central';
function row(root,title,subtitle,actions){const e=node('article','');e.className='fc-record';const a=node('div','');a.append(node('strong',title),node('small',subtitle));const b=node('div','');b.className='fc-actions';b.append(...actions);e.append(a,b);root.append(e)}
let sharingData=null;
const sharingPanel=node('section','');sharingPanel.className='fc-record';sharingPanel.hidden=true;
const sharingBody=node('div','');sharingBody.style.width='100%';
sharingBody.append(node('h3','Infraestrutura e rotas compartilhadas'),node('p','Apenas Master: habilite os serviços permitidos em cada central. Nenhum vínculo libera automaticamente outras filas.'));
function sharedField(label,id){const l=node('label',label),s=node('select','');s.id=id;l.append(s);sharingBody.append(l);return s}
const sharedCenter=sharedField('Central','fcSharedCenter'),sharedSource=sharedField('Serviço de origem','fcSharedSource'),sharedTarget=sharedField('Serviço de destino','fcSharedTarget');
const acceptance=node('input','');acceptance.type='checkbox';const acceptanceLabel=node('label','Exigir aceite administrativo antes da chamada ');acceptanceLabel.append(acceptance);sharingBody.append(acceptanceLabel);
const routeSave=button('Autorizar encaminhamento',()=>sharedSave({type:'route',sourceServiceId:sharedSource.value,targetServiceId:sharedTarget.value,requireAcceptance:acceptance.checked,active:true}));
sharingBody.append(routeSave);
const sharedDevice=sharedField('Equipamento vinculado','fcSharedDevice'),sharedService=sharedField('Serviço adicional','fcSharedService');
sharingBody.append(button('Autorizar serviço no equipamento',()=>sharedSave({type:'device',deviceId:sharedDevice.value,serviceId:sharedService.value,active:true})));
const sharedList=node('div','');sharingBody.append(sharedList);sharingPanel.append(sharingBody);$('fcLinks').parentElement.after(sharingPanel);
async function sharedApi(body){const cid=activeClient();const r=await fetch('/api/center-sharing?client='+encodeURIComponent(cid),{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store'});const d=await r.json();if(!r.ok)throw Error(d.error||'Falha na consulta de compartilhamento');if(fmt(activeClient())!==fmt(cid))throw Error('Instituição alterada');return d}
function drawSharing(){
 if(!sharingData)return;
 const cid=sharedCenter.value,ss=sharingData.services.filter(s=>fmt(s.center_id)===cid),ds=sharingData.devices.filter(d=>fmt(d.center_id)===cid);
 const options=ss.map(s=>({...s,name:s.client_name+' · '+s.unit_name+' · '+s.name}));
 for(const id of ['fcSharedSource','fcSharedTarget','fcSharedService'])select(id,options);
 select('fcSharedDevice',ds.map(d=>({...d,name:d.name+' · '+d.kind})));
 sharedList.replaceChildren();
 const serviceName=id=>options.find(s=>fmt(s.id)===fmt(id))?.name||'Serviço '+id;
 for(const r of sharingData.routes.filter(r=>fmt(r.center_id)===cid))row(sharedList,serviceName(r.source_service_id)+' → '+serviceName(r.target_service_id),r.active?'Rota autorizada'+(r.require_acceptance?' · aceite obrigatório':''):'Rota inativa',[button(r.active?'Revogar':'Reativar',()=>sharedSave({type:'route',sourceServiceId:r.source_service_id,targetServiceId:r.target_service_id,requireAcceptance:r.require_acceptance,active:!r.active}))]);
 for(const g of sharingData.grants.filter(g=>fmt(g.center_id)===cid))row(sharedList,ds.find(d=>fmt(d.id)===fmt(g.device_id))?.name||'Equipamento',serviceName(g.service_id)+' · '+(g.active?'Autorizado':'Inativo'),[button(g.active?'Revogar':'Reativar',()=>sharedSave({type:'device',deviceId:g.device_id,serviceId:g.service_id,active:!g.active}))]);
}
async function loadSharing(){sharingPanel.hidden=!master;sharingData=null;sharedList.replaceChildren();if(!master){window.flowSharedDesksLoad?.(null,null,'',false);return}try{sharingData=await sharedApi();select('fcSharedCenter',sharingData.centers);drawSharing();window.flowSharedDesksLoad?.(activeClient(),sharedCenter.value,token,master)}catch(e){status(e.message)}}
let sharedBusy=false;
async function sharedSave(body){if(sharedBusy||!sharingData||fmt(activeClient())!==loadedClient||!sharedCenter.value)return;sharedBusy=true;try{await sharedApi({...body,centerId:sharedCenter.value});await loadSharing();status('Permissão atualizada.')}catch(e){status(e.message)}finally{sharedBusy=false}}
sharedCenter.onchange=()=>{drawSharing();window.flowSharedDesksLoad?.(activeClient(),sharedCenter.value,token,master)};

function draw(){
 $('fcInstitution').textContent=data.institution.name;
 select('fcCenter',data.centers.filter(x=>x.active));select('fcParticipant',data.participants);
 if(!master)$('fcParticipant').closest('label').hidden=true;
 select('fcOrgan',data.organs.filter(x=>x.active&&(master||fmt(x.participant_client_id)===fmt(clientId))));drawUnits();
 const c=$('fcCenters'),o=$('fcOrgans'),l=$('fcLinks');for(const e of [c,o,l])e.replaceChildren();
 for(const x of data.centers)row(c,x.name,x.active?'Ativa':'Inativa',[button('Editar',()=>edit('center',x)),button(x.active?'Inativar':'Reativar',()=>action({type:'center_update',centerId:x.id,name:x.name,active:!x.active}))]);
 for(const x of data.organs){const can=master||fmt(x.participant_client_id)===fmt(clientId);row(o,x.name,centerName(x.center_id)+' · '+participantName(x.participant_client_id)+' · '+(x.active?'Ativo':'Inativo'),can?[button('Editar',()=>edit('organ',x)),button(x.active?'Inativar':'Reativar',()=>action({type:'organ_update',organId:x.id,name:x.name,active:!x.active}))]:[])}
 for(const x of data.links.filter(x=>x.active)){const org=data.organs.find(o=>fmt(o.id)===fmt(x.organ_id)),unit=data.units.find(u=>fmt(u.id)===fmt(x.unit_id));row(l,unit?.name||'Unidade vinculada',org?.name||'Órgão',[button('Desvincular',()=>action({type:'unit_link',organId:x.organ_id,unitId:x.unit_id,active:false}))])}
 for(const e of [c,o,l])if(!e.children.length)e.append(node('p','Nenhum cadastro.'));
}
function drawUnits(){const o=data?.organs.find(o=>fmt(o.id)===$('fcOrgan').value);select('fcUnit',o?data.units.filter(u=>fmt(u.client_id)===fmt(o.participant_client_id)):[])}
async function load(){if(busy)return;busy=true;try{const target=activeClient();const next=await api();if(fmt(activeClient())!==fmt(target)){data=null;status('Instituição alterada. Atualize os cadastros.');return}data=next;loadedClient=fmt(target);draw();status('Cadastros atualizados.')}catch(e){status(e.message);data=null;for(const n of ['fcCenters','fcOrgans','fcLinks'])$(n).replaceChildren();for(const n of ['fcCenter','fcParticipant','fcOrgan','fcUnit'])select(n,[])}finally{busy=false}}
async function action(body){if(busy||!data||fmt(activeClient())!==loadedClient)return;busy=true;try{const target=activeClient();await api(body);if(fmt(activeClient())!==fmt(target)){data=null;status('Cadastro salvo. Atualize a instituição selecionada.');return true}data=await api();if(fmt(activeClient())!==fmt(target)){data=null;return true}draw();status('Cadastro salvo.');await loadSharing();return true}catch(e){status(e.message);return false}finally{busy=false}}
function edit(kind,x){$('fcEdit').hidden=false;$('fcEditName').value=x.name;$('fcEditName').focus();$('fcEditSave').onclick=async()=>{const saved=await action({type:kind+'_update',[kind+'Id']:x.id,name:$('fcEditName').value,active:x.active});if(saved)$('fcEdit').hidden=true}}
$('fcEditCancel').onclick=()=>$('fcEdit').hidden=true;
$('fcRefresh').onclick=load;
$('fcCreateCenter').onclick=async()=>{if(await action({type:'center_create',name:$('fcCenterName').value}))$('fcCenterName').value=''};
$('fcCreateOrgan').onclick=async()=>{if(await action({type:'organ_create',centerId:$('fcCenter').value,name:$('fcOrganName').value,participantId:master?$('fcParticipant').value:clientId}))$('fcOrganName').value=''};
$('fcLinkUnit').onclick=()=>action({type:'unit_link',organId:$('fcOrgan').value,unitId:$('fcUnit').value,active:true});
$('fcOrgan').onchange=drawUnits;
$('client').addEventListener('change',()=>{if(master){data=null;$('fcEdit').hidden=true;load()}});
document.querySelector('[data-view-btn="centers"]').addEventListener('click',load);
window.flowCentersLogin=(value,cid,isMaster=false)=>{token=value||'';clientId=cid;master=isMaster;if(!master)load()};
})();
