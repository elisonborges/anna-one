import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
const fixture=readFileSync(new URL('../../../app/business/index.html',import.meta.url),'utf8');
const css=readFileSync(new URL('../../../styles.css',import.meta.url),'utf8')+readFileSync(new URL('../../../app/business/business.css',import.meta.url),'utf8');
const chrome=['/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/opt/google/chrome/chrome','/usr/lib/chromium/chromium'].find(existsSync);
const required=process.env.ANNA_BROWSER_REQUIRED==='1';
test('Projetos, locações e campo: painéis reais em cinco resoluções',{skip:!required&&!chrome,timeout:90000},async()=>{
 const {chromium}=await import('playwright-core');const browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),args:['--no-sandbox']});
 try{
  const markup=fixture.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link\b[^>]*>/gi,'').replace('</head>','<style>'+css+'</style></head>');
  for(const width of [390,768,1024,1363,1600]){
   const page=await browser.newPage({viewport:{width,height:936}});await page.route('**/*',r=>r.abort());const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.setContent(markup);
   await page.evaluate(()=>{for(const id of ['presentation','areas','access']){const e=document.getElementById(id);if(e)e.hidden=true;}for(const id of ['painel','workspace'])document.getElementById(id).hidden=false;});

   for(const [key,file,fn] of [['projects','projects','createProjectsPanel'],['rentals','rentals','createRentalsPanel'],['field-operations','field-operations','createFieldPanel']]){
    await page.evaluate(k=>{for(const id of ['projects','rentals','field-operations'])document.getElementById('view-'+id).hidden=id!==k;},key);
    const mod=readFileSync(new URL('../../../app/business/'+file+'.js',import.meta.url),'utf8').replace(/export function/g,'function');
    const data={scope:{admin:true,actor_id:'fixture',companies:[{id:'c',name:'Empresa fictícia',allowed:true}],grants:[]},projects:{allowed:true,items:[]},rentals:{allowed:true,overdue:0,items:[{id:'r',reference:'LOC-TESTE',status:'returned',code:'EQ-01',label:'Equipamento fictício',customer_name:'Cliente fictício',start_on:'2026-12-01',end_on:'2026-12-02',agreed_amount:'125.00',events:[]}]},resources:{allowed:true,items:[{id:'e',code:'EQ-01',kind:'equipment',label:'Equipamento fictício'}]},field:{allowed:true,vehicles:[],sites:[],jobs:[],summary:{projects:0,open_projects:0,orders:0,rentals_open:0,rentals_overdue:0,trips_open:0,maintenance_open:0,jobs_overdue:0,linked_jobs:0}},records:{allowed:true,orders:[]},assets:{allowed:true,assets:[],links:[]}};
    const script='(()=>{'+mod+';const d='+JSON.stringify(data)+';const request=async path=>path==="/v1/operations"?d.scope:path.startsWith("/v1/projects?")?d.projects:path.startsWith("/v1/rentals?")?d.rentals:path.startsWith("/v1/operations/resources")?d.resources:path.startsWith("/v1/field-operations?")?d.field:path.startsWith("/v1/operations/records")?d.records:path.startsWith("/v1/operations/asset-links")?d.assets:{allowed:true,items:[]};const panel='+fn+'({host:document.getElementById("'+key+'-content"),status:document.getElementById("'+key+'-status"),refresh:document.getElementById("'+key+'-refresh"),request,authorized:()=>true});panel.load();})();';
    await page.addScriptTag({content:script});
    await page.locator('#'+key+'-content').waitFor({state:'visible'});
    const sizes=await page.evaluate(k=>{const el=document.getElementById(k+'-content'),form=el.querySelector('form.corporate-box .filters');return {page:document.documentElement.scrollWidth,width:innerWidth,labels:form?[...form.querySelectorAll('label')].map(l=>Math.round(l.getBoundingClientRect().left)):[],status:document.getElementById(k+'-status').textContent};},key);
    assert.match(sizes.status,/Consulta concluída/);assert.ok(sizes.page<=width+2,JSON.stringify(sizes));if(width>=1363)assert.ok(new Set(sizes.labels).size>=3,JSON.stringify(sizes));
    if(key==='rentals')assert.match(await page.locator('#rentals-content').innerText(),/01\/12\/2026 a 02\/12\/2026/);
    console.log('Layout avançado',key,width,JSON.stringify(sizes));
   }
   assert.deepEqual(errors,[]);await page.close();
  }
 }finally{await browser.close();}
});
