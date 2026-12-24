import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
const fixture=readFileSync(new URL('../../../app/business/index.html',import.meta.url),'utf8');
const css=readFileSync(new URL('../../../styles.css',import.meta.url),'utf8')+readFileSync(new URL('../../../app/business/business.css',import.meta.url),'utf8');
const chrome=['/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/opt/google/chrome/chrome','/usr/lib/chromium/chromium'].find(existsSync);
const required=process.env.ANNA_BROWSER_REQUIRED==='1';
test('Ponto, Access e gestão operacional: painéis reais em cinco resoluções',{skip:!required&&!chrome,timeout:90000},async()=>{
 const {chromium}=await import('playwright-core');const browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),args:['--no-sandbox']});
 try{
  const markup=fixture.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link\b[^>]*>/gi,'').replace('</head>','<style>'+css+'</style></head>');
  for(const width of [390,768,1024,1363,1600]){
   const page=await browser.newPage({viewport:{width,height:936}});await page.route('**/*',r=>r.abort());const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.setContent(markup);
   await page.evaluate(()=>{for(const id of ['presentation','areas','access']){const e=document.getElementById(id);if(e)e.hidden=true;}for(const id of ['painel','workspace'])document.getElementById(id).hidden=false;});
   for(const [key,file,fn] of [['timeclock','work-access','createWorkPanel'],['access','work-access','createWorkPanel'],['operations','operations','createOperationsPanel'],['ops-resources','ops-resources','createOpsResourcesPanel']]){
    await page.evaluate(k=>{for(const id of ['timeclock','access','operations','ops-resources'])document.getElementById('view-'+id).hidden=id!==k;},key);
    const mod=readFileSync(new URL('../../../app/business/'+file+'.js',import.meta.url),'utf8').replace(/export function/g,'function');
    const data={scope:{admin:true,actor_id:'fixture',companies:[{id:'c',name:'Empresa fictícia',allowed:true}],grants:[]},time:{allowed:true,items:[{id:'t',name:'Pessoa fictícia',started_at:'2026-12-01T10:00:00-03:00',ended_at:'2026-12-01T12:00:00-03:00',seconds:'7200',reference:'TESTE',voided_at:null}]},access:{allowed:true,zones:[{id:'z',code:'S1',label:'Área fictícia'}],authorizations:[],checks:[{created_at:'2026-12-01T10:00:00-03:00',name:'Pessoa fictícia',zone_id:'z',decision:'authorized'}]},ops:{allowed:true,catalog:[{id:'s',code:'S1',title:'Serviço fictício',description:'Teste',estimated_minutes:60,retired_at:null}],orders:[]},res:{allowed:true,items:[]},ind:{allowed:true,orders:0,completed:0,on_time:0,overdue_open:0,completed_tasks:0,tasks:0,estimated_minutes:0,actual_minutes:0,planned_cost:'0',actual_cost:'0'},summary:{allowed:true,integration_allowed:false,orders:0,open_orders:0,completed_orders:0,cancelled_orders:0,overdue_orders:0,contract_links:0,finance_links:0}};
    const script='(()=>{'+mod+';const d='+JSON.stringify(data)+';const request=async path=>path==="/v1/timeclock"||path==="/v1/access"||path==="/v1/operations"?d.scope:path.startsWith("/v1/timeclock/records")?d.time:path.startsWith("/v1/access/records")?d.access:path.startsWith("/v1/operations/records")?d.ops:path.startsWith("/v1/operations/resources")?d.res:path.startsWith("/v1/operations/indicators")?d.ind:path.startsWith("/v1/operations/consolidation")?d.summary:{allowed:true,items:[]};const panel='+fn+'({module:"'+key+'",host:document.getElementById("'+key+'-content"),status:document.getElementById("'+key+'-status"),refresh:document.getElementById("'+key+'-refresh"),request,authorized:()=>true});panel.load();})();';
    await page.addScriptTag({content:script});
    await page.locator('#'+key+'-content').waitFor({state:'visible'});
    const sizes=await page.evaluate(k=>{const el=document.getElementById(k+'-content'),form=el.querySelector('form.corporate-box .filters');return {page:document.documentElement.scrollWidth,width:innerWidth,labels:[...form.querySelectorAll('label')].map(l=>Math.round(l.getBoundingClientRect().left)),status:document.getElementById(k+'-status').textContent};},key);
    assert.match(sizes.status,/Consulta concluída/);assert.ok(sizes.page<=width+2,JSON.stringify(sizes));if(width>=1024)assert.ok(new Set(sizes.labels).size>=3,JSON.stringify(sizes));
    if(key==='access')assert.match(await page.locator('#access-content').innerText(),/Autorizado naquele instante/);
    console.log('Layout operações',key,width,JSON.stringify(sizes));
   }
   assert.deepEqual(errors,[]);await page.close();
  }
 }finally{await browser.close();}
});
