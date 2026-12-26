const VERSION='1.2.0-dev.119-r16';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLE_QUERY="SELECT current_user AS role, rolbypassrls, rolsuper, has_table_privilege(current_user,'business.tenants','SELECT') AS tenant_read, has_table_privilege(current_user,'business.tenant_memberships','SELECT') AS membership_read FROM pg_roles WHERE rolname=current_user";
export const businessRoleQuery=ROLE_QUERY;
const base=()=>({service:'anna-one-business',version:VERSION});
export function liveness(){return {...base(),status:'online',check:'liveness',database:'not_checked'};}
function classify(error){
 const code=error?.code;
 if(code==='28P01'||code==='28000')return 'authentication_failed';
 if(code==='42501'||code==='42P01'||code==='3F000')return 'schema_or_permissions_invalid';
 return 'unavailable';
}
export async function databaseHealth(env,openDatabase){
 const result={...base(),check:'database',status:'degraded',database:'unconfigured',portal_binding:env.MASTER_AUTH&&typeof env.MASTER_AUTH.fetch==='function'?'configured':'missing'};
 if(typeof env.DATABASE_URL!=='string'||!env.DATABASE_URL||!UUID.test(env.INTERNAL_TENANT_ID||''))return result;
 try{
  const db=openDatabase(env.DATABASE_URL,{fetchOptions:{signal:AbortSignal.timeout(8000)}});
  const [r]=await db.query(ROLE_QUERY);
  if(r?.role!=='anna_business_runtime'||r.rolbypassrls!==false||r.rolsuper!==false){result.database='credential_invalid';return result;}
  if(r.tenant_read!==true||r.membership_read!==true){result.database='schema_or_permissions_invalid';return result;}
  result.database='reachable';
  if(result.portal_binding==='configured')result.status='online';
 }catch(e){result.database=classify(e);}
 return result;
}
let cached=null,inFlight=null;
export async function cachedDatabaseHealth(env,openDatabase){
 const now=Date.now();
 if(cached&&now-cached.at<30000)return cached.result;
 if(inFlight)return inFlight;
 inFlight=databaseHealth(env,openDatabase).then(result=>{cached={at:Date.now(),result};return result;}).finally(()=>{inFlight=null;});
 return inFlight;
}
