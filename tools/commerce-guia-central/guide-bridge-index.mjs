import {neon} from '@neondatabase/serverless';
import {makeGuideBridge,queries} from './guide-bridge.mjs';
function connect(env,key){if(env.GUIDE_LINK_HOMOLOGATION!=='true'||!env[key])throw Error('disabled');const sql=neon(env[key]);return queries((q,a)=>sql.query(q,a))}
export default makeGuideBridge({consentRegistry:e=>connect(e,'GUIDE_CONSENT_DATABASE_URL'),readRegistry:e=>connect(e,'GUIDE_READ_DATABASE_URL')});
