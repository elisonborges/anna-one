// Contract-only sandbox: no provider API, credentials, card data, or sale effects.
const methods=new Set(['pix','debito','credito']),scenarios=new Set(['approved','declined','pending','timeout-approved','timeout-declined','timeout-pending']);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const rule=(x,m)=>{if(!x)throw Error(m)};
export function createPaymentSandbox(){
 const records=new Map(),refunds=new Map();
 function paymentRefunds(r){return [...refunds.values()].filter(x=>x.payment===r.id)}
 function visible(r){const related=paymentRefunds(r),refunded=related.filter(x=>x.status==='approved').reduce((n,x)=>n+x.amount,0),uncertain=related.some(x=>x.status==='uncertain');return {id:r.id,method:r.method,amount:r.amount,status:r.status,attempts:r.attempts,refunded,refundUncertain:uncertain,availableRefund:r.status==='approved'&&!uncertain?r.amount-refunded:0,simulated:true,canBookSale:false}}
 function locate(id){const r=records.get(id);rule(r,'Solicitação não encontrada.');return r}
 function submit({id,method,amount,scenario}){
  rule(typeof id==='string'&&uuid.test(id)&&methods.has(method)&&Number.isSafeInteger(amount)&&amount>0&&amount<=100000000&&scenarios.has(scenario),'Solicitação simulada inválida.');
  const prior=records.get(id);
  if(prior){rule(prior.method===method&&prior.amount===amount&&prior.scenario===scenario,'Mesmo código com dados diferentes. Não crie cobrança duplicada.');return visible(prior)}
  rule(records.size<100,'Limite de 100 simulações. Reinicie o laboratório.');
  const remote=scenario.startsWith('timeout-')?scenario.slice(8):scenario;
  const record={id,method,amount,scenario,providerStatus:remote,status:scenario.startsWith('timeout-')?'uncertain':remote,attempts:1};
  records.set(id,record);return visible(record)
 }
 function query(id){const r=locate(id);r.status=r.providerStatus;return visible(r)}
 function resolvePending(id,decision){
  const r=locate(id);rule(r.providerStatus==='pending'&&['approved','declined'].includes(decision),'Somente pagamento pendente pode receber decisão simulada.');
  r.providerStatus=decision;return visible(r)
 }
 function cancel(id){const r=locate(id);rule(r.status!=='uncertain','Confirme o status antes de cancelar.');rule(r.providerStatus==='pending'&&r.status==='pending','Somente solicitação pendente pode ser cancelada.');r.providerStatus='cancelled';r.status='cancelled';return visible(r)}
 function refundView(r){return {id:r.id,payment:r.payment,amount:r.amount,status:r.status,attempts:1,simulated:true,canBookRefund:false}}
 function submitRefund({id,payment,amount,scenario}){
  rule(typeof id==='string'&&uuid.test(id)&&Number.isSafeInteger(amount)&&amount>0&&['approved','declined','timeout-approved','timeout-declined'].includes(scenario),'Estorno fictício inválido.');
  const original=locate(payment),prior=refunds.get(id);
  if(prior){rule(prior.payment===payment&&prior.amount===amount&&prior.scenario===scenario,'Código de estorno já utilizado com outros dados.');return refundView(prior)}
  rule(original.status==='approved'&&original.providerStatus==='approved','Confirme a aprovação do pagamento original.');
  const related=paymentRefunds(original);rule(!related.some(x=>x.status==='uncertain'),'Consulte o estorno anterior antes de emitir outro.');
  rule(amount<=original.amount-related.filter(x=>x.status==='approved').reduce((a,x)=>a+x.amount,0),'Estorno maior que o valor disponível.');
  rule(refunds.size<100,'Limite de estornos simulados atingido.');
  const r={id,payment,amount,scenario,providerStatus:scenario.startsWith('timeout-')?scenario.slice(8):scenario,status:scenario.startsWith('timeout-')?'uncertain':scenario};refunds.set(id,r);return refundView(r)
 }
 function queryRefund(id){const r=refunds.get(id);rule(r,'Estorno não localizado.');r.status=r.providerStatus;return refundView(r)}
 return {submit,query,resolvePending,cancel,submitRefund,queryRefund};
}
