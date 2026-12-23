import {network} from './network.js';
import {reports} from './reports.js';
import {custody} from './custody.js';
import {importAssets} from './import-assets.js';
import {assets} from './assets.js';
import {locations,movements} from './movements.js';
import {lookupLabel} from './labels.js';
import {lifecycle} from './lifecycle.js';
import {quality} from './quality.js';
import {deviceSync,ingestDevice} from './device-sync.js';
import {technical} from './technical.js';
import {physicalChecks} from './physical.js';
import {authorize,context} from './auth.js';
const ORIGIN='https://annaone.com.br';
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const cors={'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Headers':'authorization, content-type, x-organization-id','Access-Control-Allow-Methods':'GET, POST, PUT, OPTIONS','Vary':'Origin'};
export default {
 async fetch(request,env={}){
  const url=new URL(request.url),path=url.pathname,origin=request.headers.get('Origin');
  const json=(data,status=200,extra={})=>new Response(JSON.stringify(data),{status,headers:{...headers,...(origin===ORIGIN?cors:{}),...extra}});
  if(origin&&origin!==ORIGIN)return json({error:'origin_not_allowed'},403);
  if(request.method==='OPTIONS')return origin===ORIGIN?new Response(null,{status:204,headers:cors}):json({error:'origin_not_allowed'},403);
  if(path==='/api/v1/health'){
   if(request.method!=='GET')return json({error:'method_not_allowed'},405,{Allow:'GET'});
   let database='not_configured',movementHealth='not_configured',labelHealth='not_configured',physicalHealth='not_configured',technicalHealth='not_configured',retirementHealth='not_configured',networkHealth='not_configured',importHealth='not_configured',reportHealth='not_configured',custodyHealth='not_configured',custodyAuthorityHealth='not_configured',lifecycleHealth='not_configured',qualityHealth='not_configured',deviceHealth='not_configured',deviceAuthorityHealth='not_configured',institutionalAuthority='not_configured';
   if(env.DATABASE_URL)try{const {neon}=await import('@neondatabase/serverless');const rows=await neon(env.DATABASE_URL)`SELECT 1 AS ok,coalesce(has_function_privilege(current_user,to_regprocedure('inventory.move_asset_v1(uuid,uuid,uuid,bigint,text)'),'EXECUTE'),false) AS movement_ok,coalesce(has_function_privilege(current_user,to_regprocedure('inventory.lookup_label_v1(text,uuid[])'),'EXECUTE'),false) AS label_ok,coalesce(has_function_privilege(current_user,to_regprocedure('inventory.physical_report_v1(uuid,uuid)'),'EXECUTE'),false) AS physical_ok,coalesce(has_function_privilege(current_user,to_regprocedure('inventory.record_technical_report_v1(uuid,uuid,text,timestamptz,jsonb)'),'EXECUTE'),false) AS technical_ok,coalesce(has_function_privilege(current_user,to_regprocedure('inventory.device_report_v1(text,text,timestamptz,jsonb)'),'EXECUTE'),false) AS device_ok,coalesce(has_function_privilege(current_user,to_regprocedure('inventory.quality_dashboard_v1(uuid,text,text,integer,integer)'),'EXECUTE'),false) AS quality_ok,coalesce(has_function_privilege(current_user,to_regprocedure('inventory.lifecycle_dashboard_v1(uuid,text,text,integer,integer)'),'EXECUTE'),false) AS lifecycle_ok,coalesce(has_function_privilege(current_user,to_regprocedure('inventory.custody_list_v1(uuid,uuid,text,integer)'),'EXECUTE'),false) AS custody_ok,coalesce(has_function_privilege(current_user,to_regprocedure('inventory.management_report_v1(uuid,text,text,text,text,text,text,integer)'),'EXECUTE'),false) AS report_ok,coalesce(has_function_privilege(current_user,to_regprocedure('inventory.import_assist_v1(uuid,text,jsonb,integer[],uuid,text)'),'EXECUTE'),false) AS import_ok,coalesce(has_function_privilege(current_user,to_regprocedure('inventory.network_dashboard_v1(uuid,text,text,integer)'),'EXECUTE'),false) AS network_ok,EXISTS(SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid=to_regclass('inventory.assets') AND tgname='inventory_asset_authorization_status_guard' AND tgenabled IN ('O','A')) AS retirement_ok`;database=rows[0]?.ok===1?'reachable':'unavailable';movementHealth=rows[0]?.movement_ok===true?'reachable':'unavailable';labelHealth=rows[0]?.label_ok===true?'reachable':'unavailable';physicalHealth=rows[0]?.physical_ok===true?'reachable':'unavailable';technicalHealth=rows[0]?.technical_ok===true?'reachable':'unavailable';deviceHealth=rows[0]?.device_ok===true?'reachable':'unavailable';qualityHealth=rows[0]?.quality_ok===true?'reachable':'unavailable';retirementHealth=rows[0]?.retirement_ok===true?'reachable':'unavailable';networkHealth=rows[0]?.network_ok===true?'reachable':'unavailable';importHealth=rows[0]?.import_ok===true?'reachable':'unavailable';reportHealth=rows[0]?.report_ok===true?'reachable':'unavailable';custodyHealth=rows[0]?.custody_ok===true?'reachable':'unavailable';lifecycleHealth=rows[0]?.lifecycle_ok===true?'reachable':'unavailable';}catch{database=movementHealth=labelHealth=physicalHealth=technicalHealth=deviceHealth=qualityHealth=lifecycleHealth=custodyHealth=reportHealth=importHealth=networkHealth=retirementHealth='unavailable';}
   if(env.INVENTORY_AUTHORITY_DATABASE_URL)try{const {neon}=await import('@neondatabase/serverless');const rows=await neon(env.INVENTORY_AUTHORITY_DATABASE_URL)`SELECT count(*)::int AS n,anna_inventory_authority.device_org_allowed_v1('00000000-0000-4000-8000-000000000000'::uuid,'portable-windows') AS device_allowed,coalesce(has_function_privilege(current_user,to_regprocedure('anna_inventory_authority.custody_candidates_v1(uuid,uuid,text)'),'EXECUTE'),false) AS custody_authority_ok FROM anna_inventory_authority.context_v1('00000000-0000-4000-8000-000000000000'::uuid,NULL::uuid)`;institutionalAuthority=rows[0]?.n===0?'reachable':'unavailable';custodyAuthorityHealth=rows[0]?.custody_authority_ok===true?'reachable':'unavailable';deviceAuthorityHealth=rows[0]?.device_allowed===false?'reachable':'unavailable';}catch{institutionalAuthority=deviceAuthorityHealth=custodyAuthorityHealth='unavailable';}
   return json({service:'anna-inventory',version:'0.1.17',status:'ok',stage:'operational-audit',database,movements:movementHealth,labels:labelHealth,physical_checks:physicalHealth,technical_collection:technicalHealth,device_sync:deviceHealth,quality:qualityHealth,lifecycle:lifecycleHealth,custody:custodyHealth,reports:reportHealth,assisted_import:importHealth,network_inventory:networkHealth,retirement_guard:retirementHealth,custody_authority:custodyAuthorityHealth,device_authority:deviceAuthorityHealth,institutional_authority:institutionalAuthority,authentication:env.AUTHORITY?'portal-only':'not_configured'});
  }
  if(path==='/api/v1/context'||path==='/api/v1/session'){
   if(request.method!=='GET')return json({error:'method_not_allowed'},405,{Allow:'GET'});
   const result=path.endsWith('/context')?await context(request,env):await authorize(request,env,'inventory.read');
   return result.status===200?json(result.context):json({error:result.error},result.status);
  }
  if(/^\/api\/v1\/locations(?:\/[^/]+)?$/.test(path))return locations(request,env,json);
  if(/^\/api\/v1\/assets\/[^/]+\/movements$/.test(path))return movements(request,env,json);
  if(/^\/api\/v1\/labels\/[^/]+$/.test(path))return lookupLabel(request,env,json);
  if(/^\/api\/v1\/checks(?:\/[^/]+(?:\/(?:report|observations|close))?)?$/.test(path))return physicalChecks(request,env,json);
  if(/^\/api\/v1\/custody(?:\/[^/]+(?:\/[^/]+)?)?$/.test(path)||/^\/api\/v1\/assets\/[^/]+\/custody$/.test(path))return custody(request,env,json);
  if(/^\/api\/v1\/reports(?:\/(?:settings|export))?$/.test(path))return reports(request,env,json);
  if(/^\/api\/v1\/network(?:\/settings)?$/.test(path)||/^\/api\/v1\/assets\/[^/]+\/network$/.test(path))return network(request,env,json);
  if(path==='/api/v1/lifecycle'||path==='/api/v1/lifecycle/settings'||/^\/api\/v1\/assets\/[^/]+\/(?:lifecycle(?:\/history)?|plans(?:\/[^/]+(?:\/complete)?)?)$/.test(path))return lifecycle(request,env,json);
  if(path==='/api/v1/quality'||path==='/api/v1/quality/settings')return quality(request,env,json);
  if(path==='/api/v1/device-reports')return ingestDevice(request,env,json);
  if(path==='/api/v1/sync/settings'||/^\/api\/v1\/assets\/[^/]+\/pairs(?:\/[^/]+\/revoke)?$/.test(path))return deviceSync(request,env,json);
  if(path==='/api/v1/technical/settings'||/^\/api\/v1\/assets\/[^/]+\/technical$/.test(path))return technical(request,env,json);
  if(/^\/api\/v1\/import(?:\/(?:preview|commit|settings))?$/.test(path))return importAssets(request,env,json);
  if(/^\/api\/v1\/assets(?:\/[^/]+)?$/.test(path))return assets(request,env,json);
  if(path.startsWith('/api/'))return json({error:'not_found'},404);
  if(path==='/'&&request.method==='GET')return Response.redirect('https://annaone.com.br/inventory/',302);
  return json({error:'not_found'},404);
 }
};
