// Separate restricted database login. No table reads, no broad Portal role or grants.
export async function readInstitutionalContext(env,userId,org=null){
 if(!env?.INVENTORY_AUTHORITY_DATABASE_URL)throw Error('authority_not_configured');
 const {neon}=await import('@neondatabase/serverless');
 const sql=neon(env.INVENTORY_AUTHORITY_DATABASE_URL);
 return sql`SELECT organization_id,organization_name,role,can_write,can_admin
 FROM anna_inventory_authority.context_v1(${userId}::uuid,${org}::uuid)`;
}
