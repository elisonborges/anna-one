// Connect/Display v1 — internal service-binding RPC, not an HTTP endpoint.
// Caller must authenticate the device in its own server-side registry before requesting a decision.
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export async function displayScreenDecision(input,sql){
 if(!input||![input.institution_id,input.channel_id,input.screen_id].every(uuid))return {version:1,allowed:false,reason:'invalid_scope'};
 const {institution_id,channel_id,screen_id}=input;
 const rows=await sql`SELECT business.master_display_screen_allowed(${institution_id}::uuid,${channel_id}::uuid,${screen_id}::uuid) AS allowed`;
 return {version:1,allowed:rows[0]?.allowed===true,ttl_seconds:60};
}
