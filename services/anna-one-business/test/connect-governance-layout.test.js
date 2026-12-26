import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync,existsSync} from 'node:fs';
const root=new URL('../../../',import.meta.url),read=f=>readFileSync(new URL(f,root),'utf8'),html=read('app/business/index.html'),css=read('styles.css')+read('app/business/business.css'),src=read('app/business/business.js');
const chrome=['/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/opt/google/chrome/chrome','/usr/lib/chromium/chromium'].find(existsSync),required=process.env.ANNA_BROWSER_REQUIRED==='1';
test('Connect: eventos Master protegidos e registro manual compacto em cinco telas',{skip:!required&&!chrome,timeout:90000},async()=>{
 const {chromium}=await import('playwright-core'),browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),args:['--no-sandbox']});
 try {
 const markup=html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link\b[^>]*>/gi,'').replace('</head>','<style>'+css+'</style></head>');
 const module=read('app/business/portal-display.js').replace(/export /g,'')+'\n'+read('app/business/partner-commercial.js').replace(/^import .*$/gm,'').replace(/export /g,'')+'\n'+src.slice(src.indexOf("const connectForm=$('connect-form')"),src.indexOf("const spForm=$('sp-form')"));
 const base={id:'e1',source:'master',event_type:'commercial-entitlement.decision.v1',event_key:'commercial-entitlement.decision.v1:fixture',entity_id:'x',reference:'Origem fictícia',status:'queued',attempt:1,local_processed_at:'2026-12-01T12:00:00Z',local_mode:'automatic',created_at:'2026-12-01T12:00:00Z',managed_source:true};
 for(const width of [390,768,1024,1363,1600]){
 const page=await browser.newPage({viewport:{width,height:936}});await page.route('**/*',r=>r.abort());const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.setContent(markup);
 await page.evaluate(()=>{for(const id of ['presentation','areas','access']){const e=document.getElementById(id);if(e)e.hidden=true;}document.getElementById('painel').hidden=false;document.getElementById('workspace').hidden=false;document.getElementById('connect-content').closest('section').hidden=false;});
 const code=`(()=>{const $=id=>document.getElementById(id),authorized=true;const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=String(text);if(cls)e.className=cls;return e};const txt=(id,v)=>$(id).textContent=v,proposalMetric=(host,label,value)=>host.append(node('div',label+' '+value));const base=${JSON.stringify(base)};const registryRequest=async(path)=>path==='/v1/context'?{connect_events:true}:path==='/v1/partner-commercial'?{items:[],previews:[],financial_posting:false,settlement_authorized:false,pilot_exclusive:true}:path==='/v1/connect/events'?{items:[base,{...base,id:'e2',source:'other',event_type:'fixture.recorded',event_key:'fixture-2',managed_source:false}],limit:500,automatic_delivery:false,automatic_local_processing:true}:{items:[{action:'enqueue',attempt:1,created_at:'2026-12-01T12:00:00Z',note:'Teste'}],local_receipts:[{attempt:1,processed_at:'2026-12-01T12:00:00Z',mode:'automatic'}]};${module};refreshConnect();})();`;
 await page.addScriptTag({content:code});const host=page.locator('#connect-content');await host.waitFor({state:'visible'});
 const sizes=await host.evaluate(el=>({width:innerWidth,page:document.documentElement.scrollWidth,labels:[...el.querySelectorAll('#connect-form .finance-fields label')].map(l=>Math.round(l.getBoundingClientRect().left))}));
 assert.ok(sizes.page<=width+2,JSON.stringify(sizes));if(width>=1363)assert.ok(new Set(sizes.labels).size>=3,JSON.stringify(sizes));
 await host.locator('article').filter({hasText:'commercial-entitlement.decision.v1'}).getByRole('button',{name:'Consultar histórico'}).click();await host.getByText(/Evento de origem comercial protegido/).waitFor();assert.equal(await host.locator('#connect-detail form').count(),0);assert.match(await host.locator('#connect-detail').innerText(),/01\/12\/2026/);
 await host.locator('article').filter({hasText:'fixture.recorded'}).getByRole('button',{name:'Consultar histórico'}).click();await host.locator('#connect-detail form').waitFor();assert.equal(await host.locator('#connect-detail form').count(),1);
 console.log('Layout Connect',width,JSON.stringify(sizes));assert.deepEqual(errors,[]);await page.close();
 }
 }finally{await browser.close();}
});
