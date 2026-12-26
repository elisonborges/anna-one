import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
const fixture=readFileSync(new URL('../../../app/business/index.html',import.meta.url),'utf8');
const css=readFileSync(new URL('../../../styles.css',import.meta.url),'utf8')+readFileSync(new URL('../../../app/business/business.css',import.meta.url),'utf8');
const app=readFileSync(new URL('../../../app/business/business.js',import.meta.url),'utf8');
const chrome=['/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/opt/google/chrome/chrome','/usr/lib/chromium/chromium'].find(existsSync);
const required=process.env.ANNA_BROWSER_REQUIRED==='1';
test('responsive fiscal forms and grouped navigation in real Chromium at 390/768/1024/1363/1600 px',{skip:!required&&!chrome,timeout:60000},async()=>{
 const {chromium}=await import('playwright-core');
 const browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),args:['--no-sandbox']});
 try{
 const markup=fixture.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link\b[^>]*>/gi,'').replace('</head>','<style>'+css+'</style></head>');
 const nav=app.slice(app.indexOf('function syncBusinessNavigation'),app.indexOf('function showView'));
 const begin=app.indexOf("const menuToggle=$('business-menu-toggle')");
 const onclick=app.indexOf("for(const b of document.querySelectorAll('[data-view]'))b.addEventListener",begin);
 const setup=app.slice(begin,onclick);
 const event=app.slice(onclick,app.indexOf('\n',onclick));
 for(const width of [390,768,1024,1363,1600]){
  const page=await browser.newPage({viewport:{width,height:width>800?936:844}});
  await page.route('**/*',route=>route.abort());const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setContent(markup);
  await page.evaluate(()=>{for(const key of ['presentation','areas','access']){const e=document.getElementById(key);if(e)e.hidden=true;}for(const key of ['painel','workspace'])document.getElementById(key).hidden=false;});
  // The actual navigation helper and click handler run; the data-loading branch is replaced with a read-only fixture.
  await page.addScriptTag({content:"const $=id=>document.getElementById(id);"+nav+setup+"function showView(view){syncBusinessNavigation(view);for(const b of document.querySelectorAll('[data-view]')){const active=b.dataset.view===view;b.setAttribute('aria-pressed',String(active));$('view-'+b.dataset.view).hidden=!active;}const id={'fiscal-registry':'fiscal-content',ged:'ged-content'}[view];if(id)$(id).hidden=false;}"+event+";showView('fiscal-registry');"});
  const sizes=await page.evaluate(()=>{const fields=document.querySelector('#fiscal-form .finance-fields'),side=document.querySelector('.business-sidebar');return {viewport:innerWidth,document:document.documentElement.scrollWidth,side:side.offsetHeight,field:fields.offsetWidth,uf:fields.querySelector('[name=uf]').offsetWidth,regime:fields.querySelector('[name=regime]').offsetWidth,buttons:document.querySelectorAll('#workspace button[data-view]').length,groups:document.querySelectorAll('.business-nav-group').length,firstRow:[...fields.querySelectorAll('label')].slice(0,3).map(x=>Math.round(x.getBoundingClientRect().top)),formHeight:fields.offsetHeight};});
  assert.equal(sizes.buttons,69);assert.equal(sizes.groups,13);if(sizes.document>width+2)console.log('Overflow candidates',await page.evaluate(()=>[...document.querySelectorAll('body *')].filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.right>innerWidth+2&&getComputedStyle(e).visibility!=='hidden'&&!e.closest('[hidden]');}).slice(0,20).map(e=>({tag:e.tagName,id:e.id,cls:String(e.className).slice(0,90),right:Math.round(e.getBoundingClientRect().right)}))));assert.ok(sizes.document<=width+2,JSON.stringify(sizes));
  assert.ok(sizes.side<=(width>800?page.viewportSize().height-70:100),JSON.stringify(sizes));
  if(width>=1024)assert.ok(sizes.uf<sizes.regime*0.7,JSON.stringify(sizes));if(width>=1363)assert.equal(new Set(sizes.firstRow).size,1,JSON.stringify(sizes));
  if(width<=800){await page.locator('#business-menu-toggle').click();assert.equal(await page.locator('#business-nav').isVisible(),true);}
  await page.locator('button[data-view="ged"]').click();assert.equal(await page.locator('#view-ged').isVisible(),true);
  await page.waitForFunction(()=>scrollY===0);
  assert.match(await page.locator('.business-nav-group[open] summary').innerText(),/GED e fiscal/i);
  if(width<=800){assert.equal(await page.locator('#business-menu-toggle').getAttribute('aria-expanded'),'false');assert.equal(await page.locator('#business-nav').isVisible(),false);}
  assert.deepEqual(errors,[]);console.log('Layout Business',width,'px',JSON.stringify(sizes));await page.close();
 }
 }finally{await browser.close();}
});
