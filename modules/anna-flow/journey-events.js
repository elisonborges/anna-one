'use strict';
const {randomUUID}=require('node:crypto');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function ensure(ticket){if(!ticket||typeof ticket!=='object')throw Error('Senha inválida');if(!uuid.test(String(ticket.journeyId||'')))ticket.journeyId=randomUUID();return ticket.journeyId}
async function record(db,scope,kind,ticket,result,actor){
 const journeyId=ensure(ticket);
 await db.query('INSERT INTO flow_journey_events(journey_id,client_id,unit_id,kind,service_id,destination_id,target_service_id,actor_user_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[journeyId,scope.client_id,scope.id,kind,ticket.serviceId||null,ticket.destinationId||result.destinationId||null,result.toServiceId||null,actor?.id||null]);
 if(kind==='finish')await db.query("INSERT INTO flow_journey_protocols(journey_id,protocol_code,completed_at) SELECT journey_id,'FL-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,20)),now() FROM flow_digital_tickets WHERE journey_id=$1 ON CONFLICT(journey_id) DO NOTHING",[journeyId]);
 return journeyId;
}
module.exports={ensure,record};
