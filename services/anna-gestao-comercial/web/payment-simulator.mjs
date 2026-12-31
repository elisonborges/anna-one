// Contract-only sandbox: no provider API, credentials, card data, or sale effects.
const methods=new Set(['pix','debito','credito']),scenarios=new Set(['approved','declined','pending','timeout-approved','timeout-declined','timeout-pending']);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const rule=(x,m)=>{if(!x)throw Error(m)};
export function createPaymentSandbox(){
 const records=new Map();
 function visible(r){return {id:r.id,method:r.method,amount:r.amount,status:r.status,attempts:r.attempts,simulated:true,canBookSale:false}}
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
 return {submit,query,resolvePending,cancel};
}
