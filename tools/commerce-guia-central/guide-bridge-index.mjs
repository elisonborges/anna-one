import {neon} from '@neondatabase/serverless';
import {makeGuideBridge,queries} from './guide-bridge.mjs';
import {verifiedQuery} from './qa-connection.mjs';
async function connect(env,key,role){
 if(env.GUIDE_LINK_HOMOLOGATION!=='true')throw Error('disabled');
 return queries(await verifiedQuery({url:env[key],host:env.QA_DB_HOST,database:'commerce',role,marker:env.QA_DB_MARKER,connect:neon,schema:'anna_commerce_guia_link'}));
}
export default makeGuideBridge({consentRegistry:e=>connect(e,'GUIDE_CONSENT_DATABASE_URL','anna_guia_qa_consent_login'),readRegistry:e=>connect(e,'GUIDE_READ_DATABASE_URL','anna_guia_qa_reader_login')});
