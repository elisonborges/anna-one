'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{createHmac}=require('node:crypto');
const {verifyWebhook,envelope}=require('./resend-webhook.cjs');
test('webhook signature raw bytes, replay window and exact sender plus tags',()=>{
 const now=Date.now(),stamp=String(Math.floor(now/1000)),id='msg_fixture',key=Buffer.alloc(32,17),secret='whsec_'+key.toString('base64'),provider='11111111-1111-4111-8111-111111111111',event='22222222-2222-4222-8222-222222222222';
 const raw=Buffer.from(JSON.stringify({type:'email.delivered',created_at:new Date(now).toISOString(),data:{email_id:provider,from:'AnnA Service Desk <servicedesk@annaone.com.br>',to:['someone@example.invalid'],tags:{sd_event:event,sd_attempt:'1'}}}));
 const sig=createHmac('sha256',key).update(id+'.'+stamp+'.').update(raw).digest('base64');
 const heads={'svix-id':id,'svix-timestamp':stamp,'svix-signature':'v1,'+sig};
 assert.equal(verifyWebhook(raw,heads,secret,now),true);assert.equal(verifyWebhook(Buffer.concat([raw,Buffer.from(' ')]),heads,secret,now),false);assert.equal(verifyWebhook(raw,heads,secret,now+301000),false);assert.equal(verifyWebhook(raw,heads,'wrong',now),false);
 const e=envelope(raw,'AnnA Service Desk <servicedesk@annaone.com.br>');assert.deepEqual(e,{provider,event,attempt:1,status:'delivered',at:new Date(now).toISOString()});assert.ok(!JSON.stringify(e).includes('someone@'));
 assert.equal(envelope(raw,'Agenda <agenda@annaone.com.br>'),null);
});
