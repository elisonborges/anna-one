import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {createShowcaseDraft,parseShowcaseDraft,SEGMENTS} from '../shared/guia-showcase-contract.mjs';
const now=Date.parse('2027-01-01T20:00:00.000Z');
const org='11111111-1111-4111-8111-111111111111',unit='22222222-2222-4222-8222-222222222222';
const sources=['beauty','commerce','food','auto'];
const snap=source=>({source,scope:source==='commerce'?'demo-instance-1234':org,unit,name:'Loja fictícia',description:'Atendimento de teste',phone:'(86) 99999-0000',instagram:'@loja.ficticia',revision:1,privateToken:'SECRET',stock:55,customer:'DO NOT EXPORT',payment:'NO'});
const build=(source,choices={confirmed:true})=>createShowcaseDraft(snap(source),choices,{now,cryptoApi:webcrypto});
test('quatro fontes geram envelope mínimo, sem publicação ou informações privadas',async()=>{
 for(const source of sources){
  const draft=await build(source);assert.equal(draft.source,source);assert.equal(draft.profile.segment,SEGMENTS[source]);assert.equal(draft.publicationAuthorized,false);assert.equal(draft.draftOnly,true);assert.equal(draft.profile.phone,'');assert.equal(draft.profile.instagram,'');assert.equal(draft.profile.description,'');
  const text=JSON.stringify(draft);assert.doesNotMatch(text,/SECRET|DO NOT EXPORT|stock|payment|11111111|22222222|demo-instance/);
  assert.deepEqual(parseShowcaseDraft(text,now),draft);
 }
});
test('dados comerciais adicionais exigem seleção explícita; referência estável por fonte e unidade',async()=>{
 const a=await build('beauty',{confirmed:true,includeDescription:true,includePhone:true,includeInstagram:true});
 assert.deepEqual(a.profile,{name:'Loja fictícia',segment:'Beleza e cuidados',description:'Atendimento de teste',phone:'86999990000',instagram:'loja.ficticia'});
 const b=await build('beauty');assert.equal(a.reference,b.reference);
 const c=await createShowcaseDraft({...snap('beauty'),unit:'33333333-3333-4333-8333-333333333333'},{confirmed:true},{now,cryptoApi:webcrypto});assert.notEqual(a.reference,c.reference);
 assert.notEqual(a.reference,(await build('food')).reference);
 await assert.rejects(()=>createShowcaseDraft(snap('beauty'),{confirmed:false},{now,cryptoApi:webcrypto}),/Confirme/);
});
test('recusa envelope adulterado, link privado, campos extras, publicação e repetição fora da janela',async()=>{
 const d=JSON.parse(JSON.stringify(await build('auto')));
 for(const invalid of [{...d,publicationAuthorized:true},{...d,source:['auto']},{...d,reference:[d.reference]},{...d,profile:{...d.profile,url:'https://annaone.com.br/app/auto/agendamento/#chave=private'}},{...d,profile:{...d.profile,segment:'Outro'}},{...d,profile:{...d.profile,name:'<script>'}}]) assert.throws(()=>parseShowcaseDraft(invalid,now));
 assert.throws(()=>parseShowcaseDraft(d,now+86400001),/expirada/);
 assert.throws(()=>parseShowcaseDraft(d,now-120001),/futura/);
 assert.throws(()=>parseShowcaseDraft(' '.repeat(8193),now),/8 KB/);
});
test('contatos inválidos não são exportados nem mesmo mediante seleção',async()=>{
 await assert.rejects(()=>createShowcaseDraft({...snap('food'),instagram:'https://instagram.com/loja?token=private'},{confirmed:true,includeInstagram:true},{now,cryptoApi:webcrypto}),/Instagram/);
 await assert.rejects(()=>createShowcaseDraft({...snap('food'),phone:'https://private'},{confirmed:true,includePhone:true},{now,cryptoApi:webcrypto}),/Telefone/);
 await assert.rejects(()=>createShowcaseDraft({...snap('auto'),unit:'token-privado'},{confirmed:true},{now,cryptoApi:webcrypto}),/Estabelecimento/);
});
