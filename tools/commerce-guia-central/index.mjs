import {neon} from '@neondatabase/serverless';
import {makeHandler,registryFromQuery} from './worker.mjs';
import {verifiedQuery} from './qa-connection.mjs';
// Private candidate: every request verifies the exact isolated database first.
export default makeHandler({async createRegistry(env){
 if(env.LINK_HOMOLOGATION_ENABLED!=='true') throw Error('homologação não configurada');
 return registryFromQuery(await verifiedQuery({url:env.LINK_DATABASE_URL,host:env.QA_DB_HOST,database:'commerce',role:'anna_guia_qa_master_login',marker:env.QA_DB_MARKER,connect:neon,schema:'anna_commerce_guia_link'}));
}});
