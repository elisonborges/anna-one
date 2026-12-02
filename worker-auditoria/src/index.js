import { WorkerEntrypoint } from "cloudflare:workers";
import { neon } from "@neondatabase/serverless";
import { displayScreenDecision } from "./display-entitlement.js";
import handlers from "./http-handler.js";
// Preserve the existing HTTP and scheduled handlers; RPC is private to service bindings.
export default class extends WorkerEntrypoint {
  async fetch(request) { return handlers.fetch(request,this.env); }
  async scheduled(event) { return handlers.scheduled(event,this.env,this.ctx); }
  async displayScreenEntitlementV1(input) {
    if(!this.env.DATABASE_URL)throw Error('Central authorization unavailable');
    return displayScreenDecision(input,neon(this.env.DATABASE_URL));
  }
}
