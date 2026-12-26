import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync,existsSync} from 'node:fs';
const root=new URL('../../../',import.meta.url),read=f=>readFileSync(new URL(f,root),'utf8');
const chrome=['/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/opt/google/chrome/chrome','/usr/lib/chromium/chromium'].find(existsSync),required=process.env.ANNA_BROWSER_REQUIRED==='1';
const keys='orders_without_contract active_contracts_without_obligation matched_receipts_without_obligation stale_contract_revision publications_with_revoked_grant connect_failed active_memberships audit_events'.split(' ');
const cycle='asset_links asset_review order_finance_links project_finance_links claim_missing claim_orphan voided_cost_links rental_links rental_review external_links connect_queued links_without_event revocations_without_event tax_rules tax_reviewed tax_overlap_pairs tax_simulations ledger_accounts ledger_entries ledger_unbalanced'.split(' ');
const integration='nexus_active service_desk_active api_checked_active manual_active legacy_active revoked local_receipts queued_with_receipt queued_without_receipt failed manual_reconciled'.split(' ');
const zero=a=>Object.fromEntries(a.map(k=>[k,0]));
const readiness={schema_version:1,security:{tables:161,forced_rls:160,isolated_master_tables:1,unprotected_tables:0,runtime_destructive:0,master_private:true},
continuity:{schema_version:1,role_restricted:true,role_memberships:0,owned_relations:0,owned_functions:0,owned_schemas:0,public_tables:0,authenticated_tables:0,exposed_definers:0,production_restore_verified:false,recovery_automatic:false},
commercial:{orders:1,active_contracts:1,license_rights:1,active_allocations:0,master_review_pending:0,master_decision_events:0},
payments:{checkouts:1,reserved_without_url:0,expired_without_confirmation:0,confirmed_not_reconciled:0,reconciled_active:1,reversed:0},
fiscal:{preparations:1,pending_review:0,reviewed:1,rejected:0,withdrawn:0},partners:{guia_references:1,media_references:3,hypothetical_commissions:1},
receipts:['commercial','contract','financial','supply','fiscal','management','personnel','workops','advanced','portal','marketing','tax_preparation','partner_commercial'].map(family=>({family,total:family==='commercial'?5:0,incomplete:0})),
official_fiscal_emission:false,automatic_external_delivery:false,institutional_acceptance_confirmed:false};
const payload={...zero(keys),as_of:'2026-12-25',cycle_97_105:zero(cycle),integration_cycle_109_112:zero(integration),integration_capabilities:{service_desk_configured:true,external_delivery:false,external_homologation:'not_confirmed'},recent_portal_audit:[{entity_type:'portal_grant',action:'revoke',created_at:'2026-12-25T18:00:00Z'}],operational_readiness:readiness};
test('Consolidation dashboard: five resolutions, no false institutional acceptance and compact complementary detail',{skip:!required&&!chrome,timeout:90000},async()=>{
 const {chromium}=await import('playwright-core'),browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),args:['--no-sandbox']});
 try{
  const html=read('app/business/index.html').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link\b[^>]*>/gi,'').replace('</head>','<style>'+read('styles.css')+read('app/business/business.css')+'</style></head>');
  const src=read('app/business/business.js'),module=read('app/business/portal-display.js').replace(/export /g,'')+'\n'+read('app/business/operational-readiness.js').replace(/export /g,'')+'\n'+src.slice(src.indexOf('function v10Table('),src.indexOf('function renderManagerial('))+src.slice(src.indexOf('function renderIntegrity('),src.indexOf('function renderBusinessFlows('));
  for(const width of [390,768,1024,1363,1600]){
   const page=await browser.newPage({viewport:{width,height:936}});await page.route('**/*',r=>r.abort());let errors=[];page.on('pageerror',e=>errors.push(e.message));await page.setContent(html);
   await page.evaluate(()=>{for(const id of ['presentation','areas','access']){const e=document.getElementById(id);if(e)e.hidden=true;}document.getElementById('painel').hidden=false;document.getElementById('workspace').hidden=false;document.getElementById('view-business-integrity').hidden=false;document.getElementById('bi-content').hidden=false;});
   await page.addScriptTag({content:`(()=>{const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=String(text);if(cls)e.className=cls;return e;};const proposalMetric=(host,label,value)=>{const e=node('article');e.append(node('span',label),node('strong',value));host.append(e);};const exMoney=x=>String(x); ${module}\n renderIntegrity(document.getElementById('bi-content'),${JSON.stringify(payload)});})();`});
   const host=page.locator('#bi-content');await host.getByText('Consolidação operacional',{exact:true}).waitFor();
   assert.ok((await host.innerText()).includes('Não confirmada por este painel'));
   assert.equal(await host.locator('details[open]').count(),0);
   let layout=await host.evaluate(()=>({viewport:innerWidth,width:document.documentElement.scrollWidth}));assert.ok(layout.width<=width+2,JSON.stringify(layout));
   await host.locator('summary').filter({hasText:'Segurança e continuidade'}).click();await host.getByText('Roteiro de recuperação',{exact:true}).waitFor();assert.ok((await host.innerText()).includes('Não equivale a restauração de backup real do Neon.'));layout=await host.evaluate(()=>({viewport:innerWidth,width:document.documentElement.scrollWidth}));assert.ok(layout.width<=width+2,JSON.stringify(layout));await host.locator('summary').filter({hasText:'Segurança e continuidade'}).click();
   await host.locator('summary').filter({hasText:'Roteiro de homologação operacional'}).click();
   await host.getByText('Conferência do início ao fim',{exact:true}).waitFor();assert.ok((await host.innerText()).includes('respostas de pagamento simuladas'));assert.ok((await host.innerText()).includes('aceite institucional real'));layout=await host.evaluate(()=>({viewport:innerWidth,width:document.documentElement.scrollWidth}));assert.ok(layout.width<=width+2,JSON.stringify(layout));await host.locator('summary').filter({hasText:'Roteiro de homologação operacional'}).click();
   await host.locator('summary').filter({hasText:'Conferências complementares'}).click();
   await host.getByText(/Pontos de conferência · 25\/12\/2026/).waitFor();layout=await host.evaluate(()=>({viewport:innerWidth,width:document.documentElement.scrollWidth}));assert.ok(layout.width<=width+2,JSON.stringify(layout));
   assert.equal(errors.length,0,errors.join('\n'));console.log('Consolidation layout',width,JSON.stringify(layout));await page.close();
  }
 }finally{await browser.close();}
});
