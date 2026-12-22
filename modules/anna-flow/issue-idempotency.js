'use strict';
const crypto=require('node:crypto'),digital=require('./digital-ticket-api');
const uuid=v=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v||''));
const fail=(status,message)=>{throw Object.assign(Error(message),{status})};
function secret(){const s=process.env.FLOW_ISSUE_KEY||process.env.FLOW_ADMIN_TOKEN;if(typeof s!=='string'||s.length<24)fail(503,'Emissão temporariamente indisponível.');return s}
function stable(v){if(v===null||typeof v!=='object')return v;if(Array.isArray(v))return v.map(stable);return Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])]))}
function hmac(domain,parts,encoding='hex',key=secret()){return crypto.createHmac('sha256',key).update(JSON.stringify([domain,...parts])).digest(encoding)}
function actor(req,user,linked){
 if(linked&&['totem','recepcao'].includes(linked.kind))return 'device:'+linked.id;
 if(user)return 'user:'+user.id+(linked?':device:'+linked.id:'');
 return 'master:'+hmac('master-issue-session',[req.headers.authorization||'',req.headers.cookie||'']);
}
function requestHash(unit,ref,a){return hmac('anna-flow-issue-input-v1',[String(unit),ref,a.requestId.toLowerCase(),stable({serviceId:Number(a.serviceId),priority:a.priority||'normal',paymentType:a.paymentType||null,providerName:a.providerName||null,reception:a.reception||null})])}
const derivedToken=(unit,ref,requestId)=>hmac('anna-flow-issue-qr-v1',[String(unit),ref,requestId.toLowerCase()],'base64url');
async function get(db,unit,requestId,ref){
 const q=await db.query('SELECT status,actor_ref,request_hash,journey_id,receipt FROM flow_issue_requests WHERE unit_id=$1 AND request_id=$2',[unit,requestId]);const row=q.rows[0];
 if(row&&row.actor_ref!==ref)fail(404,'Solicitação não encontrada para este equipamento ou usuário.');
 return row||null
}
async function replay(db,unit,ref,requestId,row){
 if(!row||row.status!=='issued')fail(409,'Solicitação encerrada sem emissão. Gere uma nova somente se necessário.');
 const result={...row.receipt},t=(await db.query('SELECT token_hash,expires_at,revoked_at FROM flow_digital_tickets WHERE journey_id=$1 AND origin_unit_id=$2',[row.journey_id,unit])).rows[0];
 if(t&&!t.revoked_at&&new Date(t.expires_at)>new Date()){
  const token=derivedToken(unit,ref,requestId);if(digital.hash(token)===t.token_hash){const p=await digital.policy(db,unit);result.digitalTicket={token,expiresAt:t.expires_at,printQr:p.print_qr===true}}
 }
 return result
}
async function save(db,unit,ref,a,issued){
 await db.query("INSERT INTO flow_issue_requests(unit_id,request_id,actor_ref,request_hash,status,journey_id,receipt) VALUES($1,$2,$3,$4,'issued',$5,$6::jsonb)",[unit,a.requestId,ref,requestHash(unit,ref,a),issued.eventTicket.journeyId,JSON.stringify(issued.result)])
}
// All calls occur under the same unit runtime row lock as ordinary issuance.
// An absent abandoned request is tombstoned, so a delayed original POST cannot issue later.
async function recover(db,unit,ref,a){
 const row=await get(db,unit,a.requestId,ref);
 if(row?.status==='issued')return {status:'issued',result:await replay(db,unit,ref,a.requestId,row)};
 if(row?.status==='abandoned')return {status:'abandoned'};
 if(a.type==='abandon_issue'){
  await db.query("INSERT INTO flow_issue_requests(unit_id,request_id,actor_ref,status) VALUES($1,$2,$3,'abandoned')",[unit,a.requestId,ref]);return {status:'abandoned'}
 }
 return {status:'not_found'}
}
function assertExpected(ticket,a){
 if(!ticket)fail(409,'Nenhuma chamada ativa neste guichê.');
 if(typeof a.expectedCode!=='string'||!(typeof a.expectedCalledAt==='string'||a.expectedCalledAt===null)||ticket.code!==a.expectedCode||(ticket.calledAt??null)!==a.expectedCalledAt||a.expectedJourneyId&&ticket.journeyId!==a.expectedJourneyId)fail(409,'A chamada mudou. Atualize a tela antes de agir.');
}
module.exports={uuid,actor,requestHash,derivedToken,get,replay,save,recover,assertExpected};
