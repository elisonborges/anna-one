import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
const root=new URL('../../../',import.meta.url);
const chrome=['/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/opt/google/chrome/chrome','/usr/lib/chromium/chromium'].find(existsSync);
const required=process.env.ANNA_BROWSER_REQUIRED==='1';
const u='https://annaone.com.br', api='https://anna-one-business.elisonborg.workers.dev';
const ids=Object.fromEntries(['customer','accountant1','accountant2','customerPub','accountantPub1','accountantPub2'].map((k,i)=>[k,'10000000-0000-4000-8000-'+String(i+1).padStart(12,'0')]));
let pdfText='%PDF-1.4\n',offsets=[];for(const [i,value] of ['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>','<< /Length 0 >>\nstream\n\nendstream'].entries()){offsets.push(Buffer.byteLength(pdfText));pdfText+=(i+1)+' 0 obj\n'+value+'\nendobj\n';}const at=Buffer.byteLength(pdfText);pdfText+='xref\n0 5\n0000000000 65535 f \n'+offsets.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n'+at+'\n%%EOF\n';
const pdf=Buffer.from(pdfText),hash=createHash('sha256').update(pdf).digest('hex');
const grant=(id,role,name)=>({id,company_id:ids.customer,party_id:ids.accountant1,portal_role:role,company_name:name,party_name:role==='customer'?'Cliente fictício':'Contador fictício',valid_from:'2026-12-01',valid_until:'2026-12-31'});
const customer=grant(ids.customer,'customer','Empresa com nome longo de identificação exclusivamente fictícia'),a1=grant(ids.accountant1,'accountant','Empresa Alfa fictícia'),a2=grant(ids.accountant2,'accountant','Empresa Beta fictícia');
const publication=(id,g,title)=>({id,grant_id:g.id,company_name:g.company_name,party_name:g.party_name,category:'fiscal',title,reference:'DOC-TESTE',version_no:1,filename:'ficticio.pdf',size_bytes:pdf.length,sha256_hex:hash,created_at:'2026-12-01T10:00:00Z',accounting_competence:g.portal_role==='accountant'?'2026-12-01':null,accounting_kind:g.portal_role==='accountant'?'document':null});
const cp=publication(ids.customerPub,customer,'PDF Cliente exclusivo'),ap1=publication(ids.accountantPub1,a1,'PDF Alfa exclusivo'),ap2=publication(ids.accountantPub2,a2,'PDF Beta exclusivo');
function extractZip(buf){
 const out=new Map();let i=0;
 while(buf.readUInt32LE(i)===0x04034b50){const method=buf.readUInt16LE(i+8),size=buf.readUInt32LE(i+18),n=buf.readUInt16LE(i+26),extra=buf.readUInt16LE(i+28);assert.equal(method,0);const start=i+30+n+extra,name=buf.subarray(i+30,i+30+n).toString('utf8');out.set(name,buf.subarray(start,start+size));i=start+size;}
 return out;
}
test('Portal: três perfis simulados, PDF íntegro, ZIP de uma concessão e revogação em cinco resoluções',{skip:!required&&!chrome,timeout:90000},async()=>{
 const {chromium}=await import('playwright-core');const browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),args:['--no-sandbox']});
 try{
  for(const width of [390,768,1024,1363,1600]){
   for(const role of ['customer','accountant','ungranted']){
    const context=await browser.newContext({viewport:{width,height:900},acceptDownloads:true});const page=await context.newPage();let revoked=false,submitted=false,revokeDuringDownload=false;const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',async route=>{
     const req=route.request(),url=new URL(req.url());
     const headers={'Access-Control-Allow-Origin':u,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type','Cache-Control':'no-store'};
     if(url.host==='esm.sh')return route.fulfill({contentType:'text/javascript',headers:{'Access-Control-Allow-Origin':'*'},body:"export const createAuthClient=()=>({getSession:async()=>({data:{user:{id:'fixture'},session:{access_token:'fixture.token.value'}}})});"});
     if(url.origin===api){
      if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
      const me=role==='customer'?{grants:[customer],publications:[cp],accounting_pendencies:[]}:role==='accountant'?{grants:[a1,a2],publications:[ap1,ap2],accounting_pendencies:[{grant_id:a1.id,competence:'2026-12-01',title:'Pendência Alfa',description:'Teste',due_on:'2026-12-28'}]}:{grants:[],publications:[],accounting_pendencies:[]};
      if(revoked){me.grants=[];me.publications=[];me.accounting_pendencies=[];}
      let data,status=200;
      if(url.pathname==='/v1/portal/me')data=me;
      else if(url.pathname==='/v1/portal/services'&&role==='customer'&&!revoked){
       if(req.method()==='POST'){const p=req.postDataJSON();assert.equal(p.grant_id,customer.id);assert.ok(p.request_id);submitted=true;data={item:{case_id:'case-fixture'},reused:false};status=201;}
       else data={items:submitted?[{id:'case-fixture',grant_id:customer.id,title:'Solicitação teste',description:'Solicitação fictícia',updates:[{status:'accepted',message:'Teste',created_at:'2026-12-01T10:00:00Z'}]}]:[]};
      }else if(url.pathname.endsWith('/download')){
       const id=url.pathname.split('/').at(-2);
       if(!me.publications.some(p=>p.id===id)){status=404;data={error:'Publicação indisponível.'};}
       else{data={item:{filename:'ficticio.pdf',content:pdf.toString('base64'),sha256_hex:hash,size_bytes:pdf.length}};if(revokeDuringDownload)revoked=true;}
      }else{status=403;data={error:'Sem concessão'};}
      return route.fulfill({status,headers,contentType:'application/json',body:JSON.stringify(data)});
     }
     if(url.origin===u){
      const path=url.pathname.replace(/^\//,'');if(!/^(app\/business\/[^/]+|styles\.css|assets\/anna-symbol\.svg)$/.test(path))return route.abort();
      try{const body=readFileSync(new URL(path,root));return route.fulfill({body,contentType:path.endsWith('.js')?'text/javascript':path.endsWith('.css')?'text/css':path.endsWith('.svg')?'image/svg+xml':'text/html'});}catch{return route.abort();}
     }
     return route.abort();
    });
    await page.goto(u+'/app/business/portal.html');await page.locator('#portal-status').getByText(role==='ungranted'?'Nenhuma concessão vigente para esta identidade.':/Concessões vigentes:/).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
    assert.equal(await page.getByRole('link',{name:'Login central'}).getAttribute('href'),'../login-neon.html?next=business-portal');
    if(role==='customer'){
     assert.match(await page.locator('#portal-grants').innerText(),/01\/12\/2026 a 31\/12\/2026/);
     assert.equal(await page.locator('#customer-services select option').innerText(),customer.company_name+' / '+customer.party_name);
     assert.equal(await page.locator('#accounting-center').isVisible(),false);
     const dl=page.waitForEvent('download');await page.getByRole('button',{name:'Baixar PDF'}).click();const download=await dl;assert.deepEqual(readFileSync(await download.path()),pdf);
     await page.getByLabel('Título',{exact:true}).fill('Solicitação teste');await page.getByLabel('Descrição da solicitação').fill('Solicitação fictícia');await page.getByRole('button',{name:'Enviar solicitação'}).click();await page.getByText('Solicitação teste',{exact:true}).waitFor();assert.equal(submitted,true);
     if(width===390){revokeDuringDownload=true;await page.getByRole('button',{name:'Baixar PDF'}).click();await page.getByText('Autorização ou versão alterada. Atualize o portal.').waitFor();}
    }else if(role==='accountant'){
     assert.equal(await page.locator('#customer-services').isVisible(),false);const zip=page.getByRole('button',{name:'Exportar pacote ZIP'});assert.equal(await zip.isEnabled(),false);
     await page.locator('#accounting-center .filters select').nth(0).selectOption(a1.id);await page.locator('#accounting-center .filters select').nth(1).selectOption('2026-12');assert.match(await page.locator('#accounting-center').innerText(),/12\/2026/);assert.match(await page.locator('#accounting-center').innerText(),/28\/12\/2026/);assert.equal(await page.getByText('PDF Beta exclusivo',{exact:false}).count(),0);
     const dl=page.waitForEvent('download');await zip.click();const file=await dl,entries=extractZip(readFileSync(await file.path())),manifest=JSON.parse(entries.get('manifesto.json').toString());assert.equal(entries.size,2);assert.equal(manifest.documents.length,1);assert.equal(manifest.documents[0].grant_id,a1.id);assert.equal(manifest.documents[0].competence,'2026-12-01');assert.deepEqual(entries.get(ap1.id+'.pdf'),pdf);
    }else{assert.equal(await page.getByRole('button',{name:'Baixar PDF'}).count(),0);assert.equal(await page.locator('#accounting-center').isVisible(),false);assert.equal(await page.locator('#customer-services').isVisible(),false);}
    revoked=true;await page.getByRole('button',{name:'Consultar acesso'}).click();await page.getByText('Nenhuma concessão vigente para esta identidade.').waitFor();assert.equal(await page.getByRole('button',{name:'Baixar PDF'}).count(),0);assert.deepEqual(errors,[]);
    console.log('Portal isolado',role,width,'OK');await context.close();
   }
  }
 }finally{await browser.close();}
});
