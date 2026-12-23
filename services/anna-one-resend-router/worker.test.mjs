import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {handle} from './worker.mjs';
const key=Buffer.alloc(32,1),secret='whsec_'+key.toString('base64'),now=Date.now(),ts=String(Math.floor(now/1000));
function request(data,id='msg_test',valid=true){const raw=JSON.stringify(data);const signature=createHmac('sha256',key).update(id+'.'+ts+'.'+raw).digest('base64');return new Request('https://router.example.invalid/',{method:'POST',headers:{'Content-Type':'application/json','svix-id':id,'svix-timestamp':ts,'svix-signature':'v1,'+(valid?signature:Buffer.alloc(32).toString('base64'))},body:raw});}
test('recebimento existing route untouched, outbound only exact Service Desk sender, byte and headers unchanged',async()=>{
 const calls=[];const mk=name=>({fetch:async req=>{calls.push({name,url:req.url,body:await req.text(),id:req.headers.get('svix-id'),timestamp:req.headers.get('svix-timestamp')});return new Response(null,{status:name==='received'?202:200});}});
 const env={SD_RESEND_WEBHOOK_SECRET:secret,ATENDIMENTO:mk('received'),SERVICE_DESK:mk('service-desk')};
 const inbound={type:'email.received',data:{email_id:'inbound-fixture',from:'someone@example.invalid'}};
 assert.equal((await handle(request(inbound),env,now)).status,202);assert.equal(calls[0].name,'received');assert.equal(calls[0].body,JSON.stringify(inbound));assert.equal(calls[0].id,'msg_test');assert.equal(calls[0].timestamp,ts);
 const outgoing={type:'email.delivered',data:{email_id:'fixture-id',from:'AnnA Service Desk <servicedesk@annaone.com.br>'}};
 assert.equal((await handle(request(outgoing),env,now)).status,200);assert.equal(calls[1].name,'service-desk');assert.equal(calls[1].body,JSON.stringify(outgoing));
 assert.equal((await handle(request({type:'email.delivered',data:{from:'agenda@annaone.com.br'}}),env,now)).status,200);
 assert.equal((await handle(request(outgoing,'msg_invalid',false),env,now)).status,401);assert.equal(calls.length,2);
 assert.equal((await handle(request(inbound),env,now+301000)).status,401);
 assert.equal((await handle(request(inbound),{SD_RESEND_WEBHOOK_SECRET:secret},now)).status,503);
});
test('temporary downstream errors remain retryable and no configured secret fails closed',async()=>{
 const env={SD_RESEND_WEBHOOK_SECRET:secret,ATENDIMENTO:{fetch:async()=>new Response(null,{status:503})}};
 assert.equal((await handle(request({type:'email.received'}),env,now)).status,503);
 assert.equal((await handle(request({type:'email.received'}),{},now)).status,503);
});
