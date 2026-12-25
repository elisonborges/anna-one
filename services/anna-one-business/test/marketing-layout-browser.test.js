import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
const root=new URL('../../../',import.meta.url),read=f=>readFileSync(new URL(f,root),'utf8');
const html=read('app/business/index.html'),css=read('styles.css')+read('app/business/business.css');
const chrome=['/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/opt/google/chrome/chrome','/usr/lib/chromium/chromium'].find(existsSync);
const required=process.env.ANNA_BROWSER_REQUIRED==='1';
test('Marketing e canais: telas e revisão diária em cinco resoluções',{skip:!required&&!chrome,timeout:90000},async()=>{
 const {chromium}=await import('playwright-core'),browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),args:['--no-sandbox']});
 try {
 const markup=html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link\b[^>]*>/gi,'').replace('</head>','<style>'+css+'</style></head>');
 const module=read('app/business/portal-display.js').replace(/export /g,'')+'\n'+read('app/business/commercial-retry.js').replace(/export /g,'')+'\n'+read('app/business/marketing.js').replace(/^import .*$/gm,'').replace(/export /g,'');
 const campaign={id:'c',code:'MKT-001',name:'Campanha fictícia',objective:'Medição manual',start_on:'2026-01-01',end_on:'2026-12-31',budget:'100.01',status:'active',revision:1,spend:'25.02',impressions:'120',leads:'12',conversions:'4'};
 for(const width of [390,768,1024,1363,1600]){
 const page=await browser.newPage({viewport:{width,height:936}});const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>r.abort());await page.setContent(markup);
 await page.evaluate(()=>{if(!crypto.randomUUID)Object.defineProperty(crypto,'randomUUID',{value:()=> '10000000-0000-4000-8000-000000000001'});for(const id of ['presentation','areas','access']){const e=document.getElementById(id);if(e)e.hidden=true;}for(const id of ['painel','workspace'])document.getElementById(id).hidden=false;});
 for(const mode of ['marketing','commercial-channels']){
 await page.evaluate(k=>{for(const id of ['marketing','commercial-channels'])document.getElementById('view-'+id).hidden=id!==k;},mode);
 const data={companies:[{id:'co',name:'Empresa fictícia'}],allowed:true,campaigns:[campaign],channels:[{id:'ch',code:'C1',name:'Canal fictício',kind:'direct',proposals:1,orders:0,order_value:'0.00'}],proposals:[{id:'p',code:'P-1',title:'Proposta fictícia'}],links:[{id:'l',proposal_code:'P-0',title:'Proposta anterior',channel_name:'Canal fictício',reason:'Teste',revoked_at:'2026-12-01T12:00:00Z',revoke_reason:'Correção'}]};
 await page.addScriptTag({content:`(()=>{${module}; const d=${JSON.stringify(data)}; const request=async(path,method,payload)=>{if(method==='POST'){window.lastMarketing=payload;return {item:{revision:8}};}if(path==='/v1/context')return {marketing:true,commercial_channels:true};if(path.includes('history?day='))return {events:[],results:[{reported_on:'2026-01-02',revision:7}]};if(path.endsWith('/history'))return {events:[{revision:1,status:'active',reason:'Teste',created_at:'2026-01-01T12:00:00Z'}],results:[]};return d;}; const panel=createMarketingPanel({host:document.getElementById('${mode}-content'),status:document.getElementById('${mode}-status'),refresh:document.getElementById('${mode}-refresh'),request,authorized:()=>true,mode:'${mode}'});panel.load();})();`});
 const host=page.locator('#'+mode+'-content');await host.waitFor({state:'visible'});
 const sizes=await host.evaluate(el=>({width:innerWidth,page:document.documentElement.scrollWidth,labels:[...el.querySelector('form .finance-fields').querySelectorAll('label')].map(l=>Math.round(l.getBoundingClientRect().left))}));
 assert.ok(sizes.page<=width+2,JSON.stringify(sizes));if(width>=1363)assert.ok(new Set(sizes.labels).size>=3,JSON.stringify(sizes));
 if(mode==='marketing'){assert.match(await host.innerText(),/01\/01\/2026 a 31\/12\/2026/);await host.getByRole('button',{name:'Consultar histórico e resultados'}).click();const form=host.locator('form').filter({hasText:'Registrar ou corrigir resultado diário'});await form.getByLabel('Data',{exact:true}).fill('2026-01-02');await form.getByText('Correção: revisão 8 de 02/01/2026').waitFor(); for(const [label,value] of [['Impressões','120'],['Leads','12'],['Conversões dos leads informados','4'],['Investimento BRL','25.02'],['Fonte / referência','Teste']])await form.getByLabel(label,{exact:true}).fill(value);await form.getByLabel('Confirmo os dados deste registro').check();await form.getByRole('button',{name:'Registrar',exact:true}).click();await page.waitForFunction(()=>window.lastMarketing?.revision===8);assert.equal(await page.evaluate(()=>window.lastMarketing.revision),8);}
 else assert.match(await host.innerText(),/Desvinculado em 01\/12\/2026/);
 console.log('Layout marketing',mode,width,JSON.stringify(sizes));
 }
 assert.deepEqual(errors,[]);await page.close();
 }
 }finally{await browser.close();}
});
