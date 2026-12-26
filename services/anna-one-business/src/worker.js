import { WorkerEntrypoint } from 'cloudflare:workers';
import api, {guiaFromBinding} from './index.js';

// HTTP cannot reach recordGuia; only an account-scoped Cloudflare service binding can.
export default class BusinessEntrypoint extends WorkerEntrypoint {
 fetch(request){return api.fetch(request,this.env);}
 recordGuia(input){return guiaFromBinding(input,this.env);}
}
