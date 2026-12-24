import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
const fixture=readFileSync(new URL('../../../app/business/index.html',import.meta.url),'utf8');
const css=readFileSync(new URL('../../../styles.css',import.meta.url),'utf8')+readFileSync(new URL('../../../app/business/business.css',import.meta.url),'utf8');
const chrome=['/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/opt/google/chrome/chrome','/usr/lib/chromium/chromium'].find(existsSync);
const required=process.env.ANNA_BROWSER_REQUIRED==='1';
test('RH, DP e folha em cinco resoluções com dados sintéticos e painéis reais',{skip:!required&&!chrome,timeout:90000},async()=>{
 const {chromium}=await import('playwright-core');const browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),args:['--no-sandbox']});
 try{
  const markup=fixture.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link\b[^>]*>/gi,'').replace('</head>','<style>'+css+'</style></head>');
  for(const width of [390,768,1024,1363,1600]){
   const page=await browser.newPage({viewport:{width,height:936}});await page.route('**/*',r=>r.abort());const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.setContent(markup);
   await page.evaluate(()=>{for(const id of ['presentation','areas','access']){const e=document.getElementById(id);if(e)e.hidden=true;}for(const id of ['painel','workspace'])document.getElementById(id).hidden=false;});
   for(const [key,fn] of [['hr','createHrPanel'],['dp','createDpPanel'],['payroll','createPayrollPanel']]){
    await page.evaluate(k=>{for(const id of ['hr','dp','payroll'])document.getElementById('view-'+id).hidden=id!==k;},key);
    const mod=readFileSync(new URL('../../../app/business/'+key+'.js',import.meta.url),'utf8').replace(/export function/g,'function');
    const data={scope:{admin:true,actor_id:'fixture',companies:[{id:'c',name:'Empresa fictícia',allowed:true}],grants:[]},hr:{allowed:true,positions:[{id:'p',code:'P-01',title:'Cargo fictício',department:'Setor de teste'}],relationships:[{id:'r',reference:'V-01',party_name:'Pessoa fictícia',kind:'clt',start_on:'2026-11-01',position_id:'p',movements:[],active:true}]},dp:{allowed:true,relationships:[{id:'r',reference:'V-01',party_name:'Pessoa fictícia',active:true}],profiles:[{id:'a',relationship_id:'r',revision:1,effective_on:'2026-11-01',work_model:'onsite',weekly_minutes:2400,schedule_label:'Escala fictícia',reference:'Teste'}],assignments:[],absences:[]},payroll:{allowed:true,periods:[{id:'m',competence:'2026-11-01'}],batches:[],payees:[{id:'b',name:'Beneficiário fictício'}],accountants:[]}};
    const script='(()=>{'+mod+';const d='+JSON.stringify(data)+';const request=async path=>path==="/v1/hr"||path==="/v1/payroll"?d.scope:path.startsWith("/v1/hr/records")?d.hr:path.startsWith("/v1/dp")?d.dp:d.payroll;const panel='+fn+'({host:document.getElementById("'+key+'-content"),status:document.getElementById("'+key+'-status"),refresh:document.getElementById("'+key+'-refresh"),request,authorized:()=>true});panel.load();})();';
    await page.addScriptTag({content:script});
    await page.locator('#'+key+'-content').waitFor({state:'visible'});
    const sizes=await page.evaluate(k=>{const el=document.getElementById(k+'-content'),form=el.querySelector('form.corporate-box .filters');return {page:document.documentElement.scrollWidth,width:innerWidth,labels:[...form.querySelectorAll('label')].map(l=>Math.round(l.getBoundingClientRect().left)),formWidth:form.offsetWidth,status:document.getElementById(k+'-status').textContent};},key);
    assert.match(sizes.status,/Consulta concluída/);assert.ok(sizes.page<=width+2,JSON.stringify(sizes));if(width>=1024)assert.ok(new Set(sizes.labels).size>=3,JSON.stringify(sizes));
    console.log('Layout pessoal',key,width,JSON.stringify(sizes));
   }
   assert.deepEqual(errors,[]);await page.close();
  }
 }finally{await browser.close();}
});
