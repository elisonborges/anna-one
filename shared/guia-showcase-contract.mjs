/* AnnA One / AnnA Guia: envelope estritamente de rascunho, não é autorização ou vínculo real. */
export const SCHEMA='anna.guia.showcase-draft.v1';
export const MODULES=Object.freeze({beauty:'AnnA Beauty Pro',commerce:'AnnA Commerce',food:'AnnA Food',auto:'AnnA Auto'});
export const SEGMENTS=Object.freeze({beauty:'Beleza e cuidados',commerce:'Comércio',food:'Alimentação',auto:'Oficinas e autopeças'});
export const MAX_BYTES=8192, MAX_AGE=24*60*60*1000;
const exact=(obj,keys)=>obj!==null&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).sort().join(',')===keys.split(',').sort().join(',');
const fail=msg=>{throw Error(msg)};
const normalized=(v,max,required=false)=>{
 if(typeof v!=='string'||v.length>max||/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069<>]/.test(v))fail('Texto da ficha inválido.');
 const s=v.trim();if(required&&s.length<2)fail('Informe um nome válido.');return s;
};
const phone=v=>{
 const s=normalized(v,24).replace(/[ ()+\-]/g,'');
 if(s&&!/^(?:55)?[1-9][0-9][0-9]{8,9}$/.test(s))fail('Telefone comercial inválido.');return s;
};
const instagram=v=>{
 let s=normalized(v,150);if(!s)return '';
 if(/^https:\/\//i.test(s)){
  let u;try{u=new URL(s)}catch{fail('Instagram inválido.')}
  if(!['instagram.com','www.instagram.com'].includes(u.hostname)||u.username||u.password||u.port||u.search||u.hash)fail('Instagram inválido.');
  s=u.pathname.replace(/^\//,'').replace(/\/$/,'');
 }else s=s.replace(/^@/,'');
 if(!/^[a-zA-Z0-9._]{1,30}$/.test(s))fail('Instagram inválido.');return s;
};
const refPattern=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const isoDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
export function parseShowcaseDraft(input,now=Date.now()){
 if(typeof input==='string'){if(new TextEncoder().encode(input).length>MAX_BYTES)fail('Ficha maior que 8 KB.');try{input=JSON.parse(input)}catch{fail('Arquivo JSON inválido.')}}
 if(!exact(input,'schema,source,reference,generatedAt,draftOnly,publicationAuthorized,profile')||input.schema!==SCHEMA||typeof input.source!=='string'||!Object.hasOwn(MODULES,input.source)||typeof input.reference!=='string'||!refPattern.test(input.reference)||input.draftOnly!==true||input.publicationAuthorized!==false||!isoDate(input.generatedAt))fail('Ficha não reconhecida ou contém campos não permitidos.');
 const age=now-Date.parse(input.generatedAt);
 if(age>MAX_AGE||age< -120000)fail('Ficha expirada ou com data futura. Gere nova prévia.');
 if(!exact(input.profile,'name,segment,description,phone,instagram')||input.profile.segment!==SEGMENTS[input.source])fail('Campos públicos não permitidos.');
 const p=input.profile;
 const profile={name:normalized(p.name,120,true),segment:SEGMENTS[input.source],description:normalized(p.description,300),phone:phone(p.phone),instagram:instagram(p.instagram)};
 return Object.freeze({schema:SCHEMA,source:input.source,reference:input.reference,generatedAt:input.generatedAt,draftOnly:true,publicationAuthorized:false,profile:Object.freeze(profile)});
}
// Os identificadores são insumos privados para deduplicação da prévia; não saem no arquivo.
export async function createShowcaseDraft(snapshot,choices,{now=Date.now(),cryptoApi=globalThis.crypto}={}){
 if(!snapshot||typeof snapshot.source!=='string'||!Object.hasOwn(MODULES,snapshot.source)||!choices||choices.confirmed!==true)fail('Confirme os dados de divulgação antes de gerar a ficha.');
 if(snapshot.source==='commerce'){
  if(typeof snapshot.scope!=='string'||! /^[A-Za-z0-9_-]{8,100}$/.test(snapshot.scope))fail('Identificação da demonstração indisponível.');
 }else if(typeof snapshot.scope!=='string'||typeof snapshot.unit!=='string'||!uuid.test(snapshot.scope)||!uuid.test(snapshot.unit))fail('Estabelecimento não confirmado.');
 if(!cryptoApi?.subtle)fail('A proteção da referência precisa de um navegador seguro.');
 const sourceRef=[snapshot.source,snapshot.source==='commerce'?snapshot.scope:snapshot.scope.toLowerCase(),snapshot.source==='commerce'?'preview':snapshot.unit.toLowerCase()].join('|');
 const bytes=new Uint8Array(await cryptoApi.subtle.digest('SHA-256',new TextEncoder().encode(sourceRef)));
 const reference=Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
 return parseShowcaseDraft({schema:SCHEMA,source:snapshot.source,reference,generatedAt:new Date(now).toISOString(),draftOnly:true,publicationAuthorized:false,profile:{name:normalized(snapshot.name,120,true),segment:SEGMENTS[snapshot.source],description:choices.includeDescription===true?normalized(snapshot.description||'',300):'',phone:choices.includePhone===true?phone(snapshot.phone||''):'',instagram:choices.includeInstagram===true?instagram(snapshot.instagram||''):''}},now);
}
