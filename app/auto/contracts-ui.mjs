const $=id=>document.getElementById(id),el=(tag,text)=>{const x=document.createElement(tag);x.textContent=text;return x},money=x=>(x/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}),civil=x=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Fortaleza',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(x)),date=x=>x.split('-').reverse().join('/'),addDays=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
export function contractsUi({getUnit,submit,canWrite}){
 let state,events=[],data=null;
 const options=(id,arr,label,value)=>{const s=$(id),old=s.value;s.replaceChildren(new Option('Selecione…',''),...arr.map(x=>new Option(label(x),value(x))));if([...s.options].some(x=>x.value===old))s.value=old};
 const latest=()=>Object.values(Object.fromEntries((data?.contracts||[]).map(x=>[x.contractId,x]))),orderEvents=()=>Object.values(Object.fromEntries(events.map(x=>[x.intakeId,x]))),chosen=()=>latest().find(x=>x.contractId===$('contract-select').value);
 function services(){const c=chosen();return (data?.services||[]).filter(x=>x.contractId===c?.contractId)}
 function detail(){
  const c=chosen(),list=$('contract-detail'),maintenance=$('contract-maintenance');list.replaceChildren();maintenance.replaceChildren();
  options('contract-order',c?.active?orderEvents().filter(x=>{const i=state?.intakes.find(i=>i.id===x.intakeId),v=state?.vehicles.find(v=>v.id===i?.vehicleId);return x.snapshot.order?.status==='delivered'&&v?.fleetId===c.fleetId&&civil(x.createdAt)>=c.startsOn&&civil(x.createdAt)<=c.endsOn&&!data.services.some(s=>s.intakeId===x.intakeId)}):[],x=>x.snapshot.order.code+' · '+money(x.snapshot.quote.totalCents+(x.snapshot.supplements||[]).reduce((a,i)=>a+i.qty*i.unitCents,0)),x=>x.intakeId);
  if(!c){controls();return}
  const used=services().reduce((s,x)=>s+x.totalCents,0),today=civil(Date.now()),f=state.fleets.find(x=>x.id===c.fleetId);
  list.append(el('h3',c.label+' · '+(!c.active?'Encerrado':today<c.startsOn?'Aguardando vigência':today>c.endsOn?'Vigência encerrada':'Vigente')),el('p',f?.label+' · '+f?.costCenter+' · '+date(c.startsOn)+' a '+date(c.endsOn)),el('p','Limite '+money(c.ceilingCents)+' · OS vinculadas '+money(used)+' · Saldo estimado '+money(c.ceilingCents-used)));
  for(const r of services())list.append(el('p',r.orderCode+' · '+date(r.deliveredOn)+' · '+money(r.totalCents)));
  for(const v of state.vehicles.filter(x=>x.fleetId===c.fleetId)){
   const ins=state.intakes.filter(i=>i.vehicleId===v.id),km=Math.max(v.odometer,...ins.map(i=>i.odometer));
   const last=services().map(r=>({r,i:ins.find(i=>i.id===r.intakeId)})).filter(x=>x.i?.category==='preventive').sort((a,b)=>b.r.deliveredOn.localeCompare(a.r.deliveredOn)||b.i.odometer-a.i.odometer)[0];
   const due=addDays(last?.r.deliveredOn||c.startsOn,c.intervalDays),dueKm=(last?.i.odometer??v.odometer)+c.intervalKm,warning=km>=dueKm||today>=due;
   const a=el('article','');a.className='auto-row';a.append(el('strong',v.plate+' · '+(warning?'Revisão prevista vencida':'Revisão prevista')),el('p','Último km: '+km+' · próxima: '+date(due)+' ou '+dueKm+' km'));maintenance.append(a);
  }
  controls();
 }
 function controls(){const writable=!!data&&canWrite();for(const x of $('contract-form').querySelectorAll('input,select,button'))x.disabled=!writable;$('contract-save').disabled=!writable||!$('contract-fleet').value;$('contract-service').disabled=!writable||!chosen()?.active||!$('contract-order').value;$('contract-close').disabled=!writable||!chosen()?.active;}
 $('contract-fleet').onchange=controls;$('contract-select').onchange=detail;$('contract-order').onchange=controls;
 $('contract-form').onsubmit=e=>{e.preventDefault();if(!canWrite()||!data)return;const id=crypto.randomUUID();submit('contract-save',{id,contractId:id,unitId:getUnit().id,fleetId:$('contract-fleet').value,label:'Contrato fictício '+Number($('contract-number').value),startsOn:$('contract-start').value,endsOn:$('contract-end').value,ceilingCents:Math.round(Number($('contract-ceiling').value)*100),intervalDays:Number($('contract-days').value),intervalKm:Number($('contract-km').value)})};
 $('contract-service').onclick=()=>{const c=chosen(),w=orderEvents().find(x=>x.intakeId===$('contract-order').value);if(c?.active&&w&&canWrite())submit('contract-service',{id:crypto.randomUUID(),unitId:getUnit().id,contractId:c.contractId,intakeId:w.intakeId,workshopRevision:w.revision})};
 $('contract-close').onclick=()=>{const c=chosen();if(c?.active&&canWrite()&&confirm('Encerrar contrato fictício? O histórico permanecerá disponível.'))submit('contract-close',{id:crypto.randomUUID(),unitId:getUnit().id,contractId:c.contractId})};
 function render(s,w,d){state=s;events=w;data=d;$('contract-unavailable').hidden=!!d||!s;options('contract-fleet',s?.fleets||[],x=>x.label+' · '+x.costCenter,x=>x.id);options('contract-select',latest(),x=>x.label,x=>x.contractId);if(!$('contract-start').value){$('contract-start').value=civil(Date.now());$('contract-end').value=addDays(civil(Date.now()),365)}detail();}
 return {render,controls,clear:()=>render(null,[],null)};
}
