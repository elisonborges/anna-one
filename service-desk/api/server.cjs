// AnnA Service Desk — API foundation (Node.js 20+).
// Server-side database access; ticket listing is gated by JWT and RLS.
'use strict';
const http = require('node:http');
const { URL } = require('node:url');
const { AsyncLocalStorage } = require('node:async_hooks');
const {createTicketReader} = require('./tickets.cjs');
const {createTicketWriter} = require('./ticket-create.cjs');
const {createUnitsReader} = require('./units.cjs');
const {createProfileReader} = require('./profile.cjs');
const {createBrandingHandler} = require('./branding.cjs');
const {createLogoHandler} = require('./branding-logo.cjs');
const {createMasterCompaniesHandler} = require('./master-companies.cjs');
const {sendEmailDiagnostic,emailConfigured}=require('./ticket-email.cjs');
const {createTicketModeHandler}=require('./ticket-mode.cjs');
const {createResendWebhook}=require('./resend-webhook.cjs');
const {createTicketViewHandler}=require('./ticket-view.cjs');
const {createLifecycleHandler}=require('./lifecycle-email.cjs');
const {createIntegrationHandlers}=require('./integrations.cjs');
const {createReportsHandler}=require('./reports.cjs');
const {createCoverageHandler}=require('./coverage.cjs');
const {createEvidenceHandler}=require('./evidence.cjs');
const {createInventoryHistory}=require('./inventory-history.cjs');
const {createRoutingHandler}=require('./routing.cjs');
const {createCatalogHandler}=require('./catalog.cjs');
const {createTechnicalHandler} = require('./technical.cjs');
const {createPortalExchange,authorizePortal,centralContext,centralPublicKeys}=require('./portal-exchange.cjs');
const {verifyToken}=require('./auth.cjs');
const {createOrganizationHandler,accessProbe}=require('./portal-organizations.cjs');
const {verifyPortalPrincipal}=require('./portal-exchange.cjs');
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 8787);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid PORT');

// Cloudflare sockets belong to the request that opened them. Never reuse a
// node-postgres Pool across Worker requests (including health checks).
const requestDb = new AsyncLocalStorage();
function getPool() {
  const scope=requestDb.getStore();
  if(!scope)return null;
  let pool=scope.pool;
  if (!process.env.DATABASE_URL) return null;
  if (!pool) {
    const { Pool } = require('pg');
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: true },
      max: 1,
      connectionTimeoutMillis: 9000,
      idleTimeoutMillis: 1000,
      statement_timeout: 4000,
      application_name: 'anna-service-desk-api'
    });
    scope.pool=pool;
    pool.on('error', () => {}); // never leak credentials in unhandled errors
  }
  return pool;
}
async function databaseReadiness() {
  const db = getPool();
  if (!db) return {database:'not-configured',inventory_history:'not-configured'};
  try {
    // Single query on the request's own pool, no customer data access.
    const result = await db.query("SELECT 1 AS ok, EXISTS(SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='anna_sd' AND p.proname='inventory_history_v17' AND p.proargtypes='2950 2950 23'::oidvector AND has_function_privilege('anna_sd_api_runtime',p.oid,'EXECUTE')) AS inventory_ok");
    return {database:result.rows[0]?.ok===1?'reachable':'unavailable',inventory_history:result.rows[0]?.inventory_ok===true?'reachable':'unavailable'};
  } catch (_) {
    return {database:'unavailable',inventory_history:'unavailable'};
  }
}
async function databaseStatus(){return (await databaseReadiness()).database;}
const readTickets = createTicketReader(getPool);
const writeTicket = createTicketWriter(getPool);
const readUnits = createUnitsReader(getPool);
const readProfile = createProfileReader(getPool);
const portalExchange=createPortalExchange(getPool);
const branding = createBrandingHandler(getPool);
const brandingLogo = createLogoHandler(getPool);
const masterCompanies = createMasterCompaniesHandler(getPool);
const technical = createTechnicalHandler(getPool);
const catalog=createCatalogHandler(getPool);
const routing=createRoutingHandler(getPool);
const evidence=createEvidenceHandler(getPool);
const inventoryHistory=createInventoryHistory(getPool);
const coverage=createCoverageHandler(getPool);
const reports=createReportsHandler(getPool);
const integrations=createIntegrationHandlers(getPool);
const lifecycle=createLifecycleHandler(getPool);
const ticketView=createTicketViewHandler(getPool);
const ticketMode=createTicketModeHandler(getPool);
const resendWebhook=createResendWebhook(getPool);
const organizations=createOrganizationHandler(getPool);
const authConfigured = () => Boolean((process.env.SD_JWT_SECRET && Buffer.byteLength(process.env.SD_JWT_SECRET) >= 32 && process.env.SD_JWT_ISSUER && process.env.SD_JWT_AUDIENCE));
async function dispatch(req,res) {
  let path;
  try { path = new URL(req.url, 'http://localhost').pathname; }
  catch (_) { res.writeHead(400); res.end(); return; }
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  // Only the approved GitHub Pages origin may call this API from a browser.
  const allowedOrigins=new Set(['https://elisonborges.github.io','https://annaone.com.br','https://anna-one.elisonborg.workers.dev']);
  const origin=req.headers.origin;
  if(allowedOrigins.has(origin)){
    res.setHeader('Access-Control-Allow-Origin',origin);
    res.setHeader('Vary','Origin');
    res.setHeader('Access-Control-Allow-Methods','GET, POST, PUT, PATCH, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization, X-Tenant-Id, X-Portal-Authorization, X-Unit-Id, X-Institution-Id');
    res.setHeader('Access-Control-Max-Age','600');
  }
  if(req.method==='OPTIONS' && (path.startsWith('/v1/inventory/assets/')||path==='/api/v1/auth/portal'||path==='/api/v1/auth/access'||path==='/api/v1/master/portal-organizations'||path==='/api/v1/auth/login'||path==='/api/v1/tickets'||path==='/api/v1/ticket-view'||path==='/api/v1/catalog'||path==='/api/v1/email/test'||path==='/api/v1/email/settings'||path==='/api/v1/email/retry'||/^\/api\/v1\/tickets\/[^/]+\/mode$/.test(path)||/^\/api\/v1\/tickets\/[^/]+\/lifecycle$/.test(path)||path==='/api/v1/connect/settings'||path==='/api/v1/reports'||path==='/api/v1/sla-alerts'||path==='/api/v1/routing'||path==='/api/v1/notifications'||path==='/api/v1/contracts'||/^\/api\/v1\/tickets\/[^/]+\/coverage$/.test(path)||path==='/api/v1/evidence/settings'||/^\/api\/v1\/tickets\/[^/]+\/(evidence|inventory)(?:\/|$)/.test(path)||path==='/api/v1/units'||path==='/api/v1/auth/profile'||path==='/api/v1/admin/branding'||path==='/api/v1/master/companies'||path==='/api/v1/master/invitations'||path==='/api/v1/auth/accept-invitation'||path.startsWith('/api/v1/branding-logo/')||path.startsWith('/api/v1/technical/'))){
    if(!allowedOrigins.has(origin)){
      // Origin is a public website address, not a credential. Never log request bodies or headers.
      console.warn('[service-desk/cors] preflight rejected', {
        origin: typeof origin==='string' ? origin.slice(0,200) : 'missing',
        path
      });
      res.writeHead(403,{'Content-Type':'application/json; charset=utf-8'});
      res.end(JSON.stringify({error:'origin_not_allowed'}));
      return;
    }
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.method === 'GET' && path === '/health') {
    const {database:db,inventory_history:inventoryHistoryReady} = await databaseReadiness();
    let portal='not-configured';if(process.env.SD_PORTAL_DATABASE_URL){try{await centralContext('00000000-0000-4000-8000-000000000000',process.env);const jwks=await centralPublicKeys(process.env);if(!Array.isArray(jwks?.keys)||!jwks.keys.length)throw Error('public keys unavailable');portal='reachable';}catch(e){portal='unavailable';console.warn('[service-desk/context-health]',{code:e?.code||'internal',name:e?.name||'Error'});}}
    res.writeHead((db === 'unavailable'||portal==='unavailable'||inventoryHistoryReady==='unavailable') ? 503 : 200, {'Content-Type':'application/json; charset=utf-8'});
    res.end(JSON.stringify({service:'anna-service-desk-api',status:'ok',version:'0.26.1',email:emailConfigured()?'configured':'not-configured',email_webhook:process.env.SD_RESEND_WEBHOOK_SECRET?'configured':'not-configured',database:db,portal_context:portal,inventory_history:inventoryHistoryReady,auth:authConfigured() && process.env.SD_PORTAL_DATABASE_URL ? 'portal-only' : 'not-configured'}));
    return;
  }
  // Account creation and authentication belong to the central Portal. Keep
  // legacy credentials, invitations and historical data, but do not accept them.
  if(req.method==='POST'&&['/api/v1/auth/login','/api/v1/auth/accept-invitation','/api/v1/master/invitations'].includes(path)){
    res.writeHead(410,{'Content-Type':'application/json; charset=utf-8'});
    res.end(JSON.stringify({error:'portal_registration_required'}));return;
  }
  if(req.method==='POST'&&path==='/api/v1/auth/access'){
   const principal=await verifyPortalPrincipal(req.headers.authorization);
   let allowed=false;try{allowed=await accessProbe(getPool,principal);}catch(_){}
   res.writeHead(principal.status===401?401:principal.status===503?503:200,{'Content-Type':'application/json; charset=utf-8'});
   res.end(JSON.stringify({authorized:allowed}));return;
  }
  if(path==='/webhooks/resend')return resendWebhook(req,res);
  if(req.method==='GET'&&/^\/api\/v1\/branding-logo\/[0-9a-f-]{36}$/i.test(path))return brandingLogo(req,res,path.slice('/api/v1/branding-logo/'.length));
  if(path==='/api/v1/connect/incidents')return integrations.incidents(req,res);
  if(/^\/v1\/inventory\/assets\/[^/]+\/history$/.test(path))return inventoryHistory(req,res,path);
  if(path==='/v1/session'||path==='/v1/tickets'||path.startsWith('/v1/tickets/'))return integrations.business(req,res,path);
  const publicRoute=req.method==='POST'&&path==='/api/v1/auth/portal';
  let principal;
  if(path.startsWith('/api/v1/')&&!publicRoute&&req.method!=='OPTIONS'){
    const reject=(status,error)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error}));};
    const actor=verifyToken(req.headers.authorization);
    if(!actor)return reject(401,'unauthorized');
    principal=await authorizePortal(getPool,req.headers['x-portal-authorization']);
    if(principal.status!==200)return reject(principal.status,principal.status===503?'identity_unavailable':'central_authorization_required');
    if(principal.localId!==actor.id)return reject(403,'identity_mismatch');
  }
  if (path==='/api/v1/master/portal-organizations') return organizations(req,res,principal);
  if ((path==='/api/v1/master/companies'&&['POST','PUT'].includes(req.method))||(path==='/api/v1/technical/members'&&req.method==='POST')){
    res.writeHead(410,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:'portal_management_required'}));return;
  }
  if ((req.method === 'GET'||req.method === 'PATCH') && path === '/api/v1/master/companies') return masterCompanies(req,res);
  if ((req.method === 'GET'||req.method === 'POST') && path.startsWith('/api/v1/branding-logo/')) return brandingLogo(req,res,path.slice('/api/v1/branding-logo/'.length),principal);
  if ((req.method === 'GET'||req.method === 'PUT') && path === '/api/v1/admin/branding') return branding(req,res,principal);
  if (req.method === 'POST' && path === '/api/v1/auth/portal') return portalExchange(req,res);
  if (req.method === 'GET' && path === '/api/v1/auth/profile') return readProfile(req,res);
  if (req.method === 'GET' && path === '/api/v1/units') return readUnits(req,res);
  if (path==='/api/v1/contracts'||/^\/api\/v1\/tickets\/[^/]+\/coverage$/.test(path)) return coverage(req,res,principal,path);
  if (path==='/api/v1/evidence/settings'||/^\/api\/v1\/tickets\/[^/]+\/(evidence|inventory)(?:\/|$)/.test(path)) return evidence(req,res,principal,path);
  if (['/api/v1/routing','/api/v1/notifications'].includes(path)) return routing(req,res,principal,path);
  if(path==='/api/v1/ticket-view')return ticketView(req,res,principal);
  if(/^\/api\/v1\/tickets\/[^/]+\/mode$/.test(path))return ticketMode(req,res,principal,path);
  if(path==='/api/v1/email/settings'||path==='/api/v1/email/retry'||/^\/api\/v1\/tickets\/[^/]+\/lifecycle$/.test(path))return lifecycle(req,res,principal,path);
  if(path==='/api/v1/email/test'){
    if(req.method!=='POST'){res.writeHead(405);res.end();return;}
    if(!principal?.master){res.writeHead(403,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'master_required'}));return;}
    const result=await sendEmailDiagnostic(principal);
    res.writeHead(result.status==='sent'?200:result.status==='not_configured'?503:502,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(result));return;
  }
  if(path==='/api/v1/connect/settings')return integrations.configure(req,res,principal);
  if (['/api/v1/reports','/api/v1/sla-alerts'].includes(path)) return reports(req,res,principal,path);
  if (path==='/api/v1/catalog') return catalog(req,res,principal);
  if (req.method === 'GET' && path === '/api/v1/tickets') return readTickets(req,res);
  if (req.method === 'POST' && path === '/api/v1/tickets') return writeTicket(req,res,principal);
  if (path.startsWith('/api/v1/technical/')) return technical(req,res,path);
  res.writeHead(404, {'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify({error:'not_found'}));
}
const server=http.createServer((req,res)=>{
 const scope={pool:null};
 requestDb.run(scope,async()=>{
  try{await dispatch(req,res);}
  catch(_){if(!res.headersSent)res.writeHead(503,{'Content-Type':'application/json; charset=utf-8'});if(!res.writableEnded)res.end(JSON.stringify({error:'service_unavailable'}));}
  finally{if(scope.pool){try{await scope.pool.end();}catch(_){}}}
 });
});
if (require.main === module) server.listen(port,host,()=>console.log('AnnA Service Desk API foundation listening'));
module.exports = {server,databaseStatus};

