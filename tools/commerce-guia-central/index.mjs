import {neon} from '@neondatabase/serverless';
import {makeHandler,registryFromQuery} from './worker.mjs';
// Candidate adapter only; never deployed from the CI workflow.
// This credential must be a dedicated isolated role, never the issuer or schema owner.
export default makeHandler({createRegistry(env){
 if(env.LINK_HOMOLOGATION_ENABLED!=='true'||typeof env.LINK_DATABASE_URL!=='string'||!env.LINK_DATABASE_URL) throw Error('homologação não configurada');
 const sql=neon(env.LINK_DATABASE_URL);
 return registryFromQuery((q,args)=>sql.query(q,args));
}});
