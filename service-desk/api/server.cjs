// AnnA Service Desk — API foundation (Node.js 20+).
// Server-side database access; ticket listing is gated by JWT and RLS.
'use strict';
const http = require('node:http');
const { URL } = require('node:url');
const {createTicketReader} = require('./tickets.cjs');
const {createTicketWriter} = require('./ticket-create.cjs');
const {createUnitsReader} = require('./units.cjs');
const {createProfileReader} = require('./profile.cjs');
const {createLoginHandler} = require('./login.cjs');
const {createBrandingHandler} = require('./branding.cjs');
const {createLogoHandler} = require('./branding-logo.cjs');
const {createMasterCompaniesHandler} = require('./master-companies.cjs');
const {createInvitesHandler} = require('./master-invites.cjs');
const {createTechnicalHandler} = require('./technical.cjs');
const {createPortalExchange,verifyPortalPrincipal}=require('./portal-exchange.cjs');
const {verifyToken}=require('./auth.cjs');
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 8787);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid PORT');

let pool;
function getPool() {
  if (!process.env.DATABASE_URL) return null;
  if (!pool) {
    const { Pool } = require('pg');
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: true },
      max: 3,
      connectionTimeoutMillis: 4000,
      idleTimeoutMillis: 10000,
      statement_timeout: 4000,
      application_name: 'anna-service-desk-api'
    });
    pool.on('error', () => {}); // never leak credentials in unhandled errors
  }
  return pool;
}
async function databaseStatus() {
  const db = getPool();
  if (!db) return 'not-configured';
  try {
    // No access to customer data or schema required for connectivity probe.
    const result = await db.query('SELECT 1 AS ok');
    return result.rows[0]?.ok === 1 ? 'reachable' : 'unavailable';
  } catch (_) {
    return 'unavailable';
  }
}
const readTickets = createTicketReader(getPool);
const writeTicket = createTicketWriter(getPool);
const readUnits = createUnitsReader(getPool);
const readProfile = createProfileReader(getPool);
const login = createLoginHandler(getPool);
const portalExchange=createPortalExchange(getPool);
const branding = createBrandingHandler(getPool);
const brandingLogo = createLogoHandler(getPool);
const masterCompanies = createMasterCompaniesHandler(getPool);
const invites = createInvitesHandler(getPool);
const technical = createTechnicalHandler(getPool);
const authConfigured = () => Boolean((process.env.SD_JWT_SECRET && Buffer.byteLength(process.env.SD_JWT_SECRET) >= 32 && process.env.SD_JWT_ISSUER && process.env.SD_JWT_AUDIENCE));
const server = http.createServer(async (req,res) => {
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
    res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization, X-Tenant-Id, X-Portal-Authorization');
    res.setHeader('Access-Control-Max-Age','600');
  }
  if(req.method==='OPTIONS' && (path==='/api/v1/auth/portal'||path==='/api/v1/auth/login'||path==='/api/v1/tickets'||path==='/api/v1/units'||path==='/api/v1/auth/profile'||path==='/api/v1/admin/branding'||path==='/api/v1/master/companies'||path==='/api/v1/master/invitations'||path==='/api/v1/auth/accept-invitation'||path.startsWith('/api/v1/branding-logo/')||path.startsWith('/api/v1/technical/'))){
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
    const db = await databaseStatus();
    res.writeHead(db === 'unavailable' ? 503 : 200, {'Content-Type':'application/json; charset=utf-8'});
    res.end(JSON.stringify({service:'anna-service-desk-api',status:'foundation',database:db,auth:authConfigured() ? 'configured-not-verified' : 'not-configured'}));
    return;
  }
  // Revalidate Master on every protected request, including tokens issued before this change.
  // Public login, invitation acceptance and health do not require a local session.
  const publicRoute=req.method==='POST'&&['/api/v1/auth/login','/api/v1/auth/portal','/api/v1/auth/accept-invitation'].includes(path);
  if(path.startsWith('/api/v1/')&&!publicRoute&&req.method!=='OPTIONS'){
    const reject=(status,error)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify({error}));};
    const actor=verifyToken(req.headers.authorization);
    if(!actor)return reject(401,'unauthorized');
    let client,broken=false,master,local;
    try{
      const db=getPool();if(!db)return reject(503,'service_unavailable');
      client=await db.connect();
      const role=(await client.query('SELECT rolname,rolsuper,rolbypassrls,rolcreaterole FROM pg_roles WHERE rolname=current_user')).rows[0];
      if(!role||role.rolname!=='anna_sd_app_login'||role.rolsuper||role.rolbypassrls||role.rolcreaterole)throw Error('unsafe role');
      await client.query('BEGIN READ ONLY');
      await client.query('SET LOCAL ROLE anna_sd_identity_runtime');
      master=(await client.query('SELECT active FROM anna_sd.platform_admins WHERE user_id=$1',[actor.id])).rows[0];
      if(!master)local=(await client.query("SELECT 1 FROM anna_sd.local_credentials c WHERE c.user_id=$1 AND c.enabled AND EXISTS(SELECT 1 FROM anna_sd.memberships m WHERE m.user_id=c.user_id AND m.status='active' AND anna_sd.actor_tenant_allowed_v1(m.tenant_id,m.user_id))",[actor.id])).rows[0];
      await client.query('COMMIT');
    }catch(_){if(client)try{await client.query('ROLLBACK');}catch(_){broken=true;}return reject(503,'service_unavailable');}
    finally{if(client)client.release(broken);}
    if(master){
      if(!master.active)return reject(403,'master_revoked');
      try{
        const central=await verifyPortalPrincipal(req.headers['x-portal-authorization']);
        if(central.status!==200)return reject(central.status,central.status===503?'identity_unavailable':'central_authorization_required');
        if(central.localId!==actor.id)return reject(403,'identity_mismatch');
      }catch(_){return reject(503,'identity_unavailable');}
    }else if(!local)return reject(401,'session_revoked');
  }
  if (req.method === 'POST' && path === '/api/v1/master/invitations') return invites(req,res,false);
  if (req.method === 'POST' && path === '/api/v1/auth/accept-invitation') return invites(req,res,true);
  if ((req.method === 'GET'||req.method === 'POST'||req.method === 'PUT'||req.method === 'PATCH') && path === '/api/v1/master/companies') return masterCompanies(req,res);
  if ((req.method === 'GET'||req.method === 'POST') && path.startsWith('/api/v1/branding-logo/')) return brandingLogo(req,res,path.slice('/api/v1/branding-logo/'.length));
  if ((req.method === 'GET'||req.method === 'PUT') && path === '/api/v1/admin/branding') return branding(req,res);
  if (req.method === 'POST' && path === '/api/v1/auth/portal') return portalExchange(req,res);
  if (req.method === 'POST' && path === '/api/v1/auth/login') return login(req,res);
  if (req.method === 'GET' && path === '/api/v1/auth/profile') return readProfile(req,res);
  if (req.method === 'GET' && path === '/api/v1/units') return readUnits(req,res);
  if (req.method === 'GET' && path === '/api/v1/tickets') return readTickets(req,res);
  if (req.method === 'POST' && path === '/api/v1/tickets') return writeTicket(req,res);
  if (path.startsWith('/api/v1/technical/')) return technical(req,res,path);
  res.writeHead(404, {'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify({error:'not_found'}));
});
if (require.main === module) server.listen(port,host,()=>console.log('AnnA Service Desk API foundation listening'));
module.exports = {server,databaseStatus};
