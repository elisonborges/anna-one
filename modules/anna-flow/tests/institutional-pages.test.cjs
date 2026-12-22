'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const pages={
 'reception-settings.html':['unit','service','nameMode','documentMode','triage','viewMode','retentionDays','save','status'],
 'digital-ticket-settings.html':['unit','enabled','print','minutes','save','status','codeSearch','refresh','tickets','renewed','renewCode','renewQR','renewLink','clear'],
 'queue-entry-settings.html':['unit','digitalStatus','enabled','mode','services','days','opens','closes','daily','device','waiting','onsiteMinutes','remoteDays','save','status','codeStatus','generate','revoke','qrPanel','qrUnit','qr','qrMode','qrExpiry','qrLink','print','hide'],
 'journey-report-settings.html':['provider','unit','enabled','hours','minutes','save','status','refresh','rows'],
 'digital-ticket.html':['notice','ticket','code','priority','status','institution','unit','service','destination','updated','expiry','refresh','history','timeline','limited','protocolSection','protocolCode','protocolTime','reportUnavailable','reportRequest','reportEmail','reportStart','reportReset','reportVerify','reportCode','reportConfirm','reportStatus'],
 'queue-entry.html':['status','info','institution','unit','hours','entry','service','priority','coverage','payment','providerField','provider','presence','present','issue','retry','receipt','code','receiptNote','track','another'],
 'journey-report.html':['status','retry','report','protocol','ticket','priority','issued','completed','timeline','print']
};
for(const [file,ids] of Object.entries(pages))test(file+' mantém controles e Design System institucional',()=>{
 const src=read(file);const found=[...src.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);
 assert.equal(new Set(found).size,found.length);
 for(const id of ids)assert.ok(found.includes(id),file+' perdeu #'+id);
 assert.match(src,/class="anna-institutional-header"/);
 assert.match(src,/class="anna-institutional-footer"/);
 assert.match(src,/TECNOLOGIA E EDUCAÇÃO JUNTAS/);
 assert.match(src,/Parte do ecossistema AnnA One/);
 assert.match(src,/data-anna-year/);
 assert.match(src,/rel="icon" type="image\/svg\+xml" href="\/anna-symbol\.svg"/);
 assert.match(src,/href="\/anna-institutional\.css"/);
 assert.match(src,/href="\/flow-pages\.css"/);
 assert.match(src,/src="\/anna-institutional\.js" defer/);
 if(file.endsWith('-settings.html'))assert.match(src,/href="\/admin\.html"/);
});
test('assets institucionais são servidos com MIME CSS e política de segurança preservada',()=>{
 const server=read('server.js');
 for(const name of ['anna-institutional.css','flow-pages.css','anna-institutional.js'])assert.ok(server.includes("'"+name+"'"));
 assert.ok(server.includes("name.endsWith('.css')?'text/css; charset=utf-8'"));
 assert.ok(server.includes("'Referrer-Policy':'no-referrer'"));
 assert.ok(server.includes("'X-Content-Type-Options':'nosniff'"));
 assert.ok(server.includes("frame-ancestors 'none'"));
 const css=read('anna-institutional.css');
 for(const color of ['#0c2646','#198dff','#14335c','#63758a','#e5edf6'])assert.ok(css.includes(color));
 assert.ok(css.includes('Inter,"Segoe UI",Arial,sans-serif'));
 const visual=read('flow-pages.css');
 assert.ok(visual.includes('@media print'));
 assert.ok(visual.includes('main>section:not(#qrPanel)'));
});
