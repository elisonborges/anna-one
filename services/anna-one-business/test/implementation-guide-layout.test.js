import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync,existsSync} from 'node:fs';
const root=new URL('../../../',import.meta.url),read=f=>readFileSync(new URL(f,root),'utf8');
const chrome=['/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/opt/google/chrome/chrome','/usr/lib/chromium/chromium'].find(existsSync),required=process.env.ANNA_BROWSER_REQUIRED==='1';
const id='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000002';
const base={schema_version:1,read_only:true,automatic_actions:false,authorized_scope:true,scope_valid:true,as_of:'2026-12-26',companies:[{id,name:'Empresa fictícia A'},{id:other,name:'Empresa fictícia B'}],selected_id:null,evidence:null,shared:{catalog_items:1,customers:1}};
const evidence=Object.fromEntries(['establishments','matrices','institutional_links','price_lists','priced_items','proposals','orders','current_contracts','contract_receivables','current_rights','reconciliations','fiscal_profiles','accounting_grants'].map(k=>[k,0]));
test('Assistente: cinco resoluções, troca de empresa, estados reais, atalhos sem escrita',{skip:!required&&!chrome,timeout:120000},async()=>{
 const {chromium}=await import('playwright-core'),browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),args:['--no-sandbox']});
 try{
  const html=read('app/business/index.html').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link\b[^>]*>/gi,'').replace('</head>','<style>'+read('styles.css')+read('app/business/business.css')+'</style></head>');
  const code=read('app/business/portal-display.js').replace(/export /g,'')+'\n'+read('app/business/implementation-guide.js').replace(/^import .*$/gm,'').replace(/export /g,'');
  for(const width of [390,768,1024,1363,1600]){
   const page=await browser.newPage({viewport:{width,height:936}});await page.route('**/*',r=>r.abort());let errors=[];page.on('pageerror',e=>errors.push(e.message));await page.setContent(html);
   await page.evaluate(()=>{for(const id of ['presentation','areas','access']){const el=document.getElementById(id);if(el)el.hidden=true;}for(const id of ['painel','workspace','view-implementation-guide'])document.getElementById(id).hidden=false;});
   await page.addScriptTag({content:`(()=>{${code};const base=${JSON.stringify(base)},evidence=${JSON.stringify(evidence)};window.guidePaths=[];const request=async(path)=>{window.guidePaths.push(path);if(path==='/v1/context')return {implementation_guide:true};const chosen=new URL(path,'https://business.example').searchParams.get('company');return {...base,selected_id:chosen,evidence:chosen?{...evidence,proposals:chosen===base.companies[0].id?1:0}:null};};window.guidePanel=createImplementationGuide({host:document.getElementById('ig-content'),refresh:document.getElementById('ig-refresh'),status:document.getElementById('ig-status'),request,authorized:()=>true,navigate:v=>window.guideTarget=v});window.guidePanel.load();})();`});
   const host=page.locator('#ig-content');await host.getByText('Próximo passo: Empresa própria',{exact:true}).waitFor();assert.equal(await host.locator('.guide-row').count(),10);
   await host.getByRole('combobox',{name:'Empresa própria'}).selectOption(id);await host.getByText('1 proposta(s) · 0 pedido(s) registrado(s)',{exact:true}).waitFor();
   assert.equal(await host.getByText('Posição em 26/12/2026 · 2 empresa(s) ativa(s)',{exact:true}).count(),1);
   await host.getByRole('combobox',{name:'Empresa própria'}).selectOption(other);await host.getByText('0 proposta(s) · 0 pedido(s) registrado(s)',{exact:true}).waitFor();
   await host.getByRole('button',{name:'Abrir área: Preços vigentes'}).click();assert.equal(await page.evaluate(()=>window.guideTarget),'prices');
   assert.equal(await host.getByText('Conferência necessária',{exact:true}).count(),5);
   const size=await host.evaluate(()=>({viewport:innerWidth,width:document.documentElement.scrollWidth}));assert.ok(size.width<=width+2,JSON.stringify(size));assert.equal(errors.length,0,errors.join('\n'));
   await page.evaluate(()=>window.guidePanel.reset());assert.equal(await host.isVisible(),false);
   console.log('Implementation guide layout',width,JSON.stringify(size));await page.close();
  }
 }finally{await browser.close();}
});
