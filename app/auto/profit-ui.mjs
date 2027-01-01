const $=id=>document.getElementById(id),e=(tag,t,cl)=>{const x=document.createElement(tag);if(t!==undefined)x.textContent=t;if(cl)x.className=cl;return x};
const money=c=>c===null||c===undefined?'Não informado':(c/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const decimal=c=>c===null||c===undefined?'':(c/100).toFixed(2);
export function profitUi({getUnit,submit,canWrite}){
 let result=null,state=null,inputs=[];
 const order=$('profit-order'),detail=$('profit-detail'),form=$('profit-form');
 const selected=()=>result?.orders.find(x=>x.intakeId===order.value);
 function controls(){form.querySelector('button').disabled=!canWrite()||!selected();for(const {x} of inputs)x.disabled=!canWrite();}
 function draw(){
  detail.replaceChildren();inputs=[];const row=selected();if(!row){detail.append(e('small','Nenhuma ordem de serviço aprovada disponível.'));controls();return;}
  const s=row.source,est=row.estimate;
  const summary=e('article',undefined,'auto-row');summary.append(e('strong',s.orderCode),e('small','Orçamento original aprovado: '+money(s.originalApprovedCents)+' · Adicionais aprovados: '+money(s.additionalApprovedCents)),e('small','Mão de obra concluída registrada: '+money(s.laborCompletedCents)));detail.append(summary);
  if(row.stale)detail.append(e('p','OS ou custos registrados mudaram. A estimativa anterior está no histórico; revise os valores.'));
  if(s.laborOpen)detail.append(e('p','Há mão de obra em aberto. A margem ficará indisponível até a conclusão.'));
  function field(title,c,kind,index){const label=e('label',title+' (R$)');const x=document.createElement('input');x.type='number';x.min='0';x.max='1000000';x.step='0.01';x.inputMode='decimal';x.placeholder='Não informado';x.value=decimal(c);label.append(x);detail.append(label);inputs.push({x,kind,index});}
  for(const p of s.parts)field('Aquisição — item '+(p.index+1)+' · '+p.label+' × '+p.qty,est?.partsCosts.find(x=>x.index===p.index)?.costCents,'part',p.index);
  field('Mão de obra não registrada (zero se nenhuma)',est?.laborExtraCents,'labor');
  field('Outros custos (zero se nenhum)',est?.additionalCostCents,'extra');
  const outcome=e('article',undefined,'auto-row');
  if(est?.complete)outcome.append(e('strong','Margem bruta projetada: '+money(est.grossMarginCents)+' ('+est.grossMarginPercent.toLocaleString('pt-BR')+'%)'),e('small','Custos projetados: '+money(est.totalCostCents)));
  else outcome.append(e('strong','Margem bruta ainda não calculada'),e('small','Custos não informados não são tratados como zero.'));
  outcome.append(e('small','Estimativa gerencial fictícia: não representa recebimento, lucro líquido ou escrituração fiscal.'));detail.append(outcome);
  const previous=result.history.filter(x=>x.intakeId===row.intakeId);if(previous.length){const h=e('details');h.append(e('summary','Histórico de estimativas ('+previous.length+')'));for(const x of previous.slice().reverse())h.append(e('p','Revisão '+x.revision+' · '+money(x.snapshot.grossMarginCents)+(x.snapshot.complete?' · estimativa completa':' · incompleta')));detail.append(h);}
  controls();
 }
 function clear(){result=null;state=null;order.replaceChildren();detail.replaceChildren();inputs=[];controls();}
 function render(next,_events,data){const prior=state?.unit?.id===next?.unit?.id?order.value:'';state=next;result=data&&Array.isArray(data.orders)&&Array.isArray(data.history)?data:null;order.replaceChildren(new Option('Selecione a OS',''),...(result?.orders||[]).map(x=>new Option(x.source.orderCode,x.intakeId)));if([...order.options].some(x=>x.value===prior))order.value=prior;draw();}
 order.onchange=draw;
 form.onsubmit=ev=>{ev.preventDefault();const row=selected();if(!row||!canWrite()||!form.reportValidity())return;const payload={id:crypto.randomUUID(),unitId:getUnit().id,intakeId:row.intakeId,revision:row.revision,workshopRevision:row.source.workshopRevision,partsCosts:[],laborExtraCents:null,additionalCostCents:null};for(const {x,kind,index} of inputs){const c=x.value===''?null:Math.round(Number(x.value)*100);if(kind==='part')payload.partsCosts.push({index,costCents:c});else if(kind==='labor')payload.laborExtraCents=c;else payload.additionalCostCents=c;}void submit('profit-save',payload);};
 return {render,clear,controls};
}
