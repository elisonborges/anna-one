import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync,existsSync} from 'node:fs';
const root=new URL('../../../',import.meta.url),read=f=>readFileSync(new URL(f,root),'utf8');
const html=read('app/business/index.html'),css=read('styles.css')+read('app/business/business.css');
const chrome=['/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/opt/google/chrome/chrome','/usr/lib/chromium/chromium'].find(existsSync),required=process.env.ANNA_BROWSER_REQUIRED==='1';
test('Checkout: origem legível, extrato e estados separados em cinco resoluções',{skip:!required&&!chrome,timeout:90000},async()=>{
 const {chromium}=await import('playwright-core'),browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),args:['--no-sandbox']});
 try{
 const markup=html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link\b[^>]*>/gi,'').replace('</head>','<style>'+css+'</style></head>');
 const module=read('app/business/portal-display.js').replace(/export /g,'')+'\n'+read('app/business/commercial-retry.js').replace(/export /g,'')+'\n'+read('app/business/commercial-offers.js').replace(/^import .*$/gm,'').replace(/export /g,'');
 const uuid='11111111-1111-4111-8111-111111111111',confirmation='22222222-2222-4222-8222-222222222222',installment='33333333-3333-4333-8333-333333333333';
 const company={id:uuid,name:'Empresa fictícia'},base={id:uuid,code:'001',title:'Pedido fictício',total:'100.01',checkout_id:uuid,checkout_url:'https://checkout.infinitepay.com.br/mock',expires_at:'2026-12-20T12:00:00Z',confirmation_id:confirmation,paid_cents:'10201',confirmed_cents:'10001',method:'pix'};
 const pay={configured:true,create_enabled:false,items:[{...base,installment_id:installment,obligation_code:'19',contract_code:'7',receivable_title:'Recebível do contrato',receivable_due_on:'2026-12-01'},{...base,code:'002',installment_id:null},{...base,code:'003',reconciliation_id:'r',reconciliation_reversed:true,fee_cents:'301',net_cents:'9700',settled_on:'2026-12-01'},{id:'other',code:'004',title:'Pedido sem checkout',total:'100.01'}]};
 for(const width of [390,768,1024,1363,1600]){
 const page=await browser.newPage({viewport:{width,height:936}});const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>r.abort());await page.setContent(markup);
 await page.evaluate(()=>{if(!crypto.randomUUID)Object.defineProperty(crypto,'randomUUID',{value:()=> '10000000-0000-4000-8000-000000000001'});for(const id of ['presentation','areas','access']){const e=document.getElementById(id);if(e)e.hidden=true;}for(const id of ['painel','workspace','view-commercial-offers'])document.getElementById(id).hidden=false;});
 await page.addScriptTag({content:`(()=>{${module};const company=${JSON.stringify(company)},pay=${JSON.stringify(pay)};const request=async(path,method,payload)=>{if(method==='POST'){window.lastPay=payload;return {item:{id:'fixture'}};}if(path==='/v1/context')return {commercial_offers:true};if(path==='/v1/commercial-offers')return {companies:[company]};if(path.startsWith('/v1/commercial-offers?seller='))return {allowed:true,lists:[],prices:[],offers:[]};if(path.startsWith('/v1/infinitepay-checkouts?seller='))return pay;return {items:[]};};createOffersPanel({host:document.getElementById('commercial-offers-content'),status:document.getElementById('commercial-offers-status'),refresh:document.getElementById('commercial-offers-refresh'),request,authorized:()=>true}).load();})();`});
 const host=page.locator('#commercial-offers-content');await host.waitFor({state:'visible'});const form=host.locator('form').filter({hasText:'Conciliar com recebível do contrato'});
 await form.waitFor();assert.match(await form.innerText(),/CT-7 · FIN-19 · Recebível do contrato · 01\/12\/2026/);assert.match(await host.innerText(),/Baixa estornada/);assert.match(await host.innerText(),/Não há recebível integral elegível/);assert.equal(await host.getByText('Gerar link de pagamento',{exact:true}).count(),0);
 const sizes=await form.evaluate(el=>({width:innerWidth,page:document.documentElement.scrollWidth,labels:[...el.querySelectorAll('.finance-fields label')].map(l=>Math.round(l.getBoundingClientRect().left))}));assert.ok(sizes.page<=width+2,JSON.stringify(sizes));if(width>=1363)assert.ok(new Set(sizes.labels).size>=3,JSON.stringify(sizes));
 for(const [label,value] of [['Taxa do vendedor (R$)','3.01'],['Líquido do extrato (R$)','97.00'],['Data da liquidação','2026-12-01'],['Referência do extrato','Extrato fictício']])await form.getByLabel(label,{exact:true}).fill(value);
 await form.getByLabel('Confirmo o registro',{exact:true}).check();await form.getByRole('button',{name:'Registrar',exact:true}).click();await page.waitForFunction(()=>window.lastPay?.net_cents===9700);
 const p=await page.evaluate(()=>window.lastPay);assert.equal(p.installment_id,installment);assert.equal(p.gross_cents,10001);assert.equal(p.fee_cents,301);
 console.log('Layout checkout',width,JSON.stringify(sizes));assert.deepEqual(errors,[]);await page.close();
 }
 }finally{await browser.close();}
});
