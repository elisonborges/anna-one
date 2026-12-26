import {portalDate,portalTimestamp} from './portal-display.js?v=119-r19';
export async function renderPartnerCommercial({host,request,active}){
 const n=(tag,txt,cls)=>{const e=document.createElement(tag);if(txt!==undefined)e.textContent=String(txt);if(cls)e.className=cls;return e;};
 const input=(name,type='text',max=100)=>{const e=n('input');e.name=name;e.type=type;e.required=true;if(type==='text')e.maxLength=max;return e;};
 const field=(label,e)=>{const l=n('label',label);e.setAttribute('aria-label',label);l.append(e);return l;};
 const money=v=>{const s=String(v??'0').padStart(3,'0');return 'R$ '+s.slice(0,-2).replace(/\B(?=(\d{3})+(?!\d))/g,'.')+','+s.slice(-2);};
 let busy=false;
 function form(parent,title,fields,path,convert){
  const f=n('form',undefined,'corporate-box'),grid=n('div',undefined,'filters finance-fields'),actions=n('div',undefined,'marketing-actions'),confirm=input('confirmed','checkbox'),b=n('button','Consultar e registrar','btn'),msg=n('p');b.type='submit';msg.setAttribute('role','status');
  for(const [label,e] of fields)grid.append(field(label,e));actions.append(field('Confirmo consulta ou simulação sem efeito financeiro',confirm),b);f.append(n('h4',title),grid,actions,msg);parent.append(f);let id=null,key=null;
  f.addEventListener('input',e=>{if(e.target!==confirm)confirm.checked=false;});f.addEventListener('submit',async e=>{e.preventDefault();if(!active()||busy||!confirm.checked)return;busy=true;b.disabled=true;try{const p=convert(Object.fromEntries(new FormData(f))),k=JSON.stringify(p);if(k!==key){key=k;id=crypto.randomUUID();}const d=await request(path,'POST',{...p,confirmed:true,request_id:id});if(!d?.item?.id||d.financial_posting!==false||d.settlement_authorized!==false)throw Error('Recibo não confirmado.');if(active())await renderPartnerCommercial({host,request,active});}catch(e){if(active())msg.textContent=e.message;}finally{busy=false;b.disabled=false;}});
 }
 host.replaceChildren(n('h3','Integração comercial · Guia e Media Network'),n('p','Piloto exclusivo AnnA One. Consulta fatos da origem com autorização Master e registra evidência mínima no Business. Não cria pedido, anúncio, licença, comissão devida, obrigação ou repasse.','notice'));
 const status=n('p','Consultando referências...');status.setAttribute('role','status');host.append(status);
 try{
  const d=await request('/v1/partner-commercial');if(!active())return;if(d.financial_posting!==false||d.settlement_authorized!==false||!d.pilot_exclusive||!Array.isArray(d.items)||!Array.isArray(d.previews))throw Error('Resposta não confirmada.');
  form(host,'AnnA Guia · pedido de publicidade',[['Identificador do pedido na origem',input('order_id','text',36)]],'/v1/partner-commercial',p=>({source:'guia',order_id:p.order_id.trim()}));
  const campaign=input('campaign_id','number'),partner=input('partner_id','number');for(const e of [campaign,partner]){e.min=1;e.max=2147483647;e.step=1;}
  form(host,'Media Network · campanha e parceiro',[['Código da campanha',campaign],['Código do parceiro',partner]],'/v1/partner-commercial',p=>({source:'media',campaign_id:Number(p.campaign_id),partner_id:Number(p.partner_id)}));
  const labels={pending:'Pendente',paid:'Pago na origem',cancelled:'Cancelado',expired:'Expirado',refunded:'Estornado',active:'Ativo',paused:'Pausado',draft:'Rascunho',review:'Em revisão',approved:'Aprovado'};
  for(const x of d.items){const s=x.snapshot,card=n('article',undefined,'business-card');card.append(n('h4',x.source==='guia'?'Guia · '+s.order_id:'Media · campanha '+s.campaign_id+' / parceiro '+s.partner_id),n('p','Consulta da origem: '+portalTimestamp(x.last_check||x.checked_at)));
   if(x.source==='guia'){card.append(n('p','Plano '+(s.plan==='featured'?'Destaque':'Catálogo')+' · '+s.duration_days+' dias · '+money(s.amount_cents)),n('p',(labels[s.payment_status]||s.payment_status)+' · '+(s.applied&&s.ad_status&&s.ad_starts_at&&s.ad_ends_at?'Vigência aplicada na origem':s.applied?'Aplicação registrada sem anúncio compatível; conferir':'Vigência não aplicada')));if(s.ad_starts_at&&s.ad_ends_at)card.append(n('p','Vigência vinculada: '+portalTimestamp(s.ad_starts_at)+' a '+portalTimestamp(s.ad_ends_at)+' · '+(labels[s.ad_status]||s.ad_status)));card.append(n('p','Não confirma receita contabilizada no Business.'));}
   else {card.append(n('p',portalDate(s.start_date)+' a '+portalDate(s.end_date)+' · '+(labels[s.campaign_status]||s.campaign_status)),n('p',s.pilot_screens+' telas vinculadas ao piloto · '+s.verified_plays+' registros de reprodução verificados pela origem · '+(s.partner_active?'Parceiro ativo':'Parceiro inativo')));
    if(x.verified_net_cents&&Number(x.verified_net_cents)>0){card.append(n('p','Base máxima conciliada do pedido vinculado: '+money(x.verified_net_cents)+'. Apenas simulação; nenhuma comissão devida ou pagamento.'));
     const base=input('base_cents','number'),rate=input('rate_bps','number');base.min='1';base.max=x.verified_net_cents;base.step='1';base.value=x.verified_net_cents;rate.min='0';rate.max='10000';rate.step='1';
     form(card,'Simular comissão (1000 = 10%)',[['Base hipotética (centavos)',base],['Taxa hipotética (pontos-base)',rate],['Premissas',input('assumptions','text',500)]],'/v1/partner-commercial/preview',p=>({evidence_id:x.id,base_cents:Number(p.base_cents),rate_bps:Number(p.rate_bps),assumptions:p.assumptions}));
    }else card.append(n('p','Origem Business, direito comercial Media, evidência de reprodução ou recebimento conciliado ainda não confirmado. Nenhum repasse autorizado.'));
   }host.append(card);
  }
  if(!d.items.length)host.append(n('p','Nenhuma referência comercial consultada.'));
  host.append(n('h4','Histórico de simulações — sem repasse'));for(const p of d.previews)host.append(n('p',portalTimestamp(p.created_at)+' · '+money(p.base_cents)+' × '+p.rate_bps/100+'% = '+money(p.commission_cents)+' · '+p.assumptions));if(!d.previews.length)host.append(n('p','Nenhuma simulação registrada.'));
  status.textContent='Consulta concluída. '+d.items.length+' referências; nenhum lançamento ou repasse.';
 }catch(e){if(active())status.textContent=e.message;}
}
