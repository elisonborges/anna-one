import {MODULES,SEGMENTS,createShowcaseDraft} from './guia-showcase-contract.mjs';
const same=(a,b)=>['source','scope','unit','name','description','phone','instagram','revision'].every(k=>(a[k]??'')===(b[k]??''));
function node(tag,text){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e}
let openDialog=null;
// getSnapshot revalida o acesso e a seleção usando a API já autorizada do módulo.
export async function reviewShowcase({getSnapshot,report,getToken}){
 if(openDialog)return;openDialog=true;
 try{
  const initial=await getSnapshot();
  if(!initial||!Object.hasOwn(MODULES,initial.source))throw Error('Selecione um estabelecimento salvo.');
  const dialog=node('dialog');openDialog=dialog;dialog.setAttribute('aria-labelledby','guia-draft-title');dialog.style.cssText='width:min(92vw,520px);max-height:85vh;border:1px solid #cbd5e1;border-radius:14px;padding:18px;color:#0c2646;background:white;overflow:auto;box-sizing:border-box';
  const title=node('h2','Prévia para o AnnA Guia');title.id='guia-draft-title';
  const hint=node('p','Etapa piloto: gere uma ficha de revisão, sem anúncio, vínculo comercial ou envio automático. Use somente informações fictícias durante a homologação.');
  const summary=node('p',initial.name+' · '+SEGMENTS[initial.source]);summary.style.fontWeight='bold';
  const form=node('form');form.style.display='grid';form.style.gap='11px';
  const opts={};
  for(const [key,label,value] of [['includeDescription','Incluir descrição',initial.description],['includePhone','Incluir telefone comercial',initial.phone],['includeInstagram','Incluir Instagram comercial',initial.instagram]]){
   if(!value){opts[key]=null;continue;}const l=node('label');l.style.display='flex';l.style.gap='8px';l.style.alignItems='flex-start';const input=node('input');input.type='checkbox';input.checked=false;opts[key]=input;const text=node('span',label+': '+String(value).slice(0,300));text.style.overflowWrap='anywhere';l.append(input,text);form.append(l);
  }
  const confirmLabel=node('label');confirmLabel.style.cssText='display:flex;gap:8px;align-items:flex-start';const approve=node('input');approve.type='checkbox';approve.required=true;confirmLabel.append(approve,node('span','Conferi os dados e autorizo somente gerar o rascunho local. Isto não autoriza publicação.'));
  const row=node('div');row.style.cssText='display:grid;grid-template-columns:1fr 1fr;gap:8px';const cancel=node('button','Cancelar');cancel.type='button';cancel.className='secondary';const save=node('button','Gerar ficha JSON');save.type='submit';save.className='primary';for(const b of [cancel,save])b.style.minHeight='44px';row.append(cancel,save);const status=node('p','');status.setAttribute('role','status');form.append(confirmLabel,row,status);dialog.append(title,hint,summary,form);document.body.append(dialog);
  const dispose=()=>{openDialog=null;dialog.remove()};dialog.addEventListener('close',dispose,{once:true});cancel.onclick=()=>dialog.close();
  form.onsubmit=async e=>{e.preventDefault();if(!approve.checked)return;save.disabled=true;try{
   // Consultar o módulo novamente; não reusar data antiga após trocar conta/unidade/revisão.
   const current=await getSnapshot();if(!same(initial,current))throw Error('O estabelecimento ou a sessão mudou. Feche e abra uma nova prévia.');
   const draft=await createShowcaseDraft(current,{confirmed:true,includeDescription:!!opts.includeDescription?.checked,includePhone:!!opts.includePhone?.checked,includeInstagram:!!opts.includeInstagram?.checked});
   const href=URL.createObjectURL(new Blob([JSON.stringify(draft,null,2)],{type:'application/json'})),a=node('a');a.href=href;a.download='anna-guia-previsao-'+draft.source+'-'+draft.reference.slice(0,8)+'.json';a.hidden=true;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(href),30000);
   status.textContent='Download solicitado. Confira o arquivo e importe no Guia, em Marketing e Divulgação. Nenhum anúncio foi criado.';report?.('Ficha de revisão gerada; publicação não autorizada.');
  }catch(err){status.textContent=err.message||'Não foi possível preparar a ficha.';report?.(status.textContent,true)}finally{save.disabled=false}};
  if(typeof getToken==='function'&&initial.source!=='commerce'&&initial.canLink===true){
   const linkBox=node('section');linkBox.style.cssText='border-top:1px solid #cbd5e1;padding-top:12px';
   const label=node('label'),consent=node('input');consent.type='checkbox';label.style.cssText='display:flex;gap:8px;align-items:flex-start';label.append(consent,node('span','Autorizo a revisão interna do vínculo piloto com os dados selecionados. Nenhum anúncio será publicado.'));
   const req=node('button','Solicitar vínculo piloto'),revoke=node('button','Retirar vínculo piloto');req.type=revoke.type='button';req.className=revoke.className='secondary';req.style.margin='6px 6px 0 0';
   const requestId=crypto.randomUUID();let working=false;
   async function command(action){if(working)return;if(action==='request'&&!consent.checked){status.textContent='Confirme a autorização do vínculo piloto.';return}if(action==='revoke'&&!confirm('Retirar apenas o vínculo interno, preservando o cadastro e o anúncio?'))return;working=true;req.disabled=revoke.disabled=true;try{
      const current=await getSnapshot();if(!same(initial,current)||current.canLink!==true)throw Error('O estabelecimento ou a sessão mudou. Abra nova prévia.');
      const token=await getToken();if(!token||!dialog.open||(action==='request'&&!consent.checked))throw Error('Sessão ou autorização não confirmada.');
      const choices={includeDescription:!!opts.includeDescription?.checked,includePhone:!!opts.includePhone?.checked,includeInstagram:!!opts.includeInstagram?.checked};
      const r=await fetch('https://guia.annaone.com.br/api/integrations/showcase',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({source:current.source,unit:current.unit,requestId:action==='request'?requestId:crypto.randomUUID(),action,consent:true,choices})});const d=await r.json();if(!r.ok)throw Error(d.error||'Solicitação não confirmada.');if(d.publicationAuthorized!==false)throw Error('Resposta não confirmada.');status.textContent=action==='revoke'?'Vínculo retirado, se existente. Cadastro e anúncio preservados.':'Solicitação registrada para revisão pelo AnnA Guia. Nenhuma publicação.';
   }catch(e){status.textContent=e.message||'Vínculo indisponível.'}finally{working=false;req.disabled=revoke.disabled=false}}
   req.onclick=()=>void command('request');revoke.onclick=()=>void command('revoke');linkBox.append(label,req,revoke);form.append(linkBox);
  }
  dialog.showModal();
 }catch(err){openDialog=null;report?.(err.message||'Prévia indisponível.',true)}
}
