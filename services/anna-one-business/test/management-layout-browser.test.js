import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
const fixture=readFileSync(new URL('../../../app/business/index.html',import.meta.url),'utf8');
const css=readFileSync(new URL('../../../styles.css',import.meta.url),'utf8')+readFileSync(new URL('../../../app/business/business.css',import.meta.url),'utf8');
const app=readFileSync(new URL('../../../app/business/business.js',import.meta.url),'utf8');
const chrome=['/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/opt/google/chrome/chrome','/usr/lib/chromium/chromium'].find(existsSync);
const required=process.env.ANNA_BROWSER_REQUIRED==='1';
test('diário gerencial rendered through actual UI function at five resolutions',{skip:!required&&!chrome,timeout:60000},async()=>{
 const {chromium}=await import('playwright-core');
 const browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),args:['--no-sandbox']});
 try{
  const markup=fixture.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link\b[^>]*>/gi,'').replace('</head>','<style>'+css+'</style></head>');
  const ledger=app.slice(app.indexOf('let ledgerRevision=0'),app.indexOf('function resetManagementPeriods()'));
  for(const width of [390,768,1024,1363,1600]){
   const page=await browser.newPage({viewport:{width,height:936}});
   await page.route('**/*',route=>route.abort());const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.setContent(markup);
   await page.evaluate(()=>{
    for(const key of ['presentation','areas','access']){const e=document.getElementById(key);if(e)e.hidden=true;}
    for(const key of ['painel','workspace','view-management-periods','mp-content'])document.getElementById(key).hidden=false;
    const o=document.createElement('option');o.value='fixture';o.text='Empresa fictícia';document.querySelector('#mp-company').append(o);
   });
   const pre=`const $=id=>document.getElementById(id),authorized=true,mpRevision=1,mpData={year:2026};
   const node=(tag,value,cls)=>{const e=document.createElement(tag);if(value!==undefined)e.textContent=String(value);if(cls)e.className=cls;return e;};
   function recRow(host,values){const t=node('tr');for(const v of values)t.append(node('td',v));host.append(t);return t;}
   function treasuryEmpty(h,n,m){const tr=node('tr'),td=node('td',m);td.colSpan=n;tr.append(td);h.append(tr);}
   const commercialDateBr=s=>s.split('-').reverse().join('/'),commercialToday=()=> '2026-12-24';
   const registryRequest=async()=>({official_accounting:false,accounts:[{id:'a',code:'1',name:'Caixa da empresa fictícia',kind:'asset',debit:'100.01',credit:'0.00',net:'100.01'},{id:'b',code:'2',name:'Receita fictícia',kind:'revenue',debit:'0.00',credit:'100.01',net:'-100.01'}],entries:[{id:'x',posted_on:'2026-11-01',description:'Lançamento fictício',source_reference:'DOC-01',lines:[{account_id:'a',side:'debit',amount:'100.01'},{account_id:'b',side:'credit',amount:'100.01'}],reversed:false}]});`;
   await page.addScriptTag({content:pre+ledger+';renderLedger();'});
   await page.getByText('Registrar lançamento',{exact:true}).first().waitFor();
   const size=await page.evaluate(()=>{const x=document.querySelector('.ledger-line'),r=[...x.querySelectorAll('label')].map(e=>Math.round(e.getBoundingClientRect().left));return {width:innerWidth,document:document.documentElement.scrollWidth,columns:new Set(r).size,form:document.querySelector('.ledger-form').offsetWidth,ledger:document.querySelector('#ledger-panel').offsetWidth};});
   assert.ok(size.document<=width+2,JSON.stringify(size));if(width>=1024)assert.equal(size.columns,3,JSON.stringify(size));
   assert.equal(await page.locator('#ledger-panel tbody tr').count(),2);
   assert.ok((await page.locator('#ledger-panel').innerText()).includes('01/11/2026'));
   assert.deepEqual(errors,[]);console.log('Layout Controladoria',width,JSON.stringify(size));await page.close();
  }
 }finally{await browser.close();}
});
