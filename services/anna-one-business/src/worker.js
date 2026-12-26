import { WorkerEntrypoint } from 'cloudflare:workers';
import api, {guiaFromBinding} from './index.js';

// The public/default Worker is unchanged. Bind only this named private entrypoint from Guia.
export class GuiaProjectionEntrypoint extends WorkerEntrypoint {
 recordGuia(input){return guiaFromBinding(input,this.env);}
}
export default api;
