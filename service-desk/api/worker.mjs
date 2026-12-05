import { httpServerHandler } from 'cloudflare:node';
import backend from './server.cjs';
export default httpServerHandler(backend.server);
