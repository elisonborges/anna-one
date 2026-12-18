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
async function action(body){if(busy||!data||fmt(activeClient())!==loadedClient)return;busy=true;try{const target=activeClient();await api(body);if(fmt(activeClient())!==fmt(target)){data=null;status('Cadastro salvo. Atualize a instituição selecionada.');return true}data=await api();if(fmt(activeClient())!==fmt(target)){data=null;return true}draw();status('Cadastro salvo.');return true}catch(e){status(e.message);return false}finally{busy=false}}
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
