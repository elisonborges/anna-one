'use strict';
const {randomUUID}=require('node:crypto');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function ensure(ticket){if(!ticket||typeof ticket!=='object')throw Error('Senha inválida');if(!uuid.test(String(ticket.journeyId||'')))ticket.journeyId=randomUUID();return ticket.journeyId}
async function record(db,scope,kind,ticket,result,actor){
 const journeyId=ensure(ticket);
 await db.query('INSERT INTO flow_journey_events(journey_id,client_id,unit_id,kind,service_id,destination_id,target_service_id,actor_user_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[journeyId,scope.client_id,scope.id,kind,ticket.serviceId||null,ticket.destinationId||result.destinationId||null,result.toServiceId||null,actor?.id||null]);
 return journeyId;
}
module.exports={ensure,record};
