import test from 'node:test';
import assert from 'node:assert/strict';
import {MODULES,validModule,formData,reportText,mailto,validateFiles,draftEml} from '../assets/anna-feedback-config.mjs';
const good={module:'guia',type:'bug',title:'Erro de teste',description:'Este é apenas um relato fictício.',contact:'fixture@example.invalid',privacy:true};
test('module allowlist, no arbitrary URL or token and no header injection',()=>{
 assert.equal(validModule('https://malicious.example/?token=private'),'portal');assert.ok(Object.keys(MODULES).length>40);
 const d=formData({...good,title:'Teste\r\nBcc: malicious@example.invalid'});assert.ok(!/[\r\n]/.test(d.title));
 for(const item of [{...good,privacy:false},{...good,contact:'invalid'},{...good,description:'hi'},{...good,type:'unknown'}])assert.throws(()=>formData(item));
 assert.match(reportText(good),/AnnA Guia/);assert.match(mailto(good),/^mailto:feedback@annaone\.com\.br\?/);
});
test('local attachment types and limits, renamed executable rejected',async()=>{
 const png=new File([Uint8Array.from([137,80,78,71,13,10,26,10,1,2])],'evidência.png',{type:'image/png'});
 const pdf=new File(['%PDF-1.7\nsynthetic'],'relato.pdf',{type:'application/pdf'});
 const checked=await validateFiles([png,pdf]);assert.equal(checked.length,2);assert.equal(checked[0].name,'evidencia.png');
 await assert.rejects(validateFiles([new File(['MZ'],'virus.png',{type:'image/png'})]));
 await assert.rejects(validateFiles([new File(['%PDF-synthetic'],'mismatch.jpg',{type:'image/jpeg'})]));
 await assert.rejects(validateFiles([png,png,png,png]));await assert.rejects(validateFiles([new File([new Uint8Array(3*1024*1024+1)],'huge.pdf')]));
});
test('EML includes fixed recipient, folded UTF8 subject, exact body and attachments, no auto-send',async()=>{
 const d={...good,title:'Sugestão de melhoria de acessibilidade e confirmação de anexos'};
 const files=await validateFiles([new File(['%PDF-1.7\nfixture'],'teste.pdf')]);const eml=draftEml(d,files);
 assert.match(eml,/^X-Unsent: 1\r\nTo: feedback@annaone\.com\.br\r\n/);assert.match(eml,/Content-Disposition: attachment; filename="teste.pdf"/);assert.ok(eml.includes(btoa('%PDF-1.7\nfixture')));
 assert.ok(eml.includes(Buffer.from(reportText(d)).toString('base64').slice(0,76)));assert.ok(!eml.includes('Bcc:'));
 assert.ok(eml.split('\r\n').filter(l=>l.startsWith(' =?UTF-8')).every(l=>l.length<=76));
});
