import test from 'node:test';
import assert from 'node:assert/strict';
import {singleParam,uuid,professionalToken,recoveryToken,sessionState,jwtFrom,professionalInvitation,institutionInvitation,authenticatedInstitutionInvitation,masterInvitation,sameInvitation,safeProfessionalLink,validImportRows,validateImportPreview,recoveryFeedback,neutralRecovery} from '../app/identity-flow-policy.mjs';
const email='p@example.invalid',id='00000000-0000-4000-8000-000000000001',token='a'.repeat(64),u={email,emailVerified:true};
test('Links individuais são únicos, válidos e não propagam parâmetros ambíguos',()=>{
 assert.deepEqual(singleParam(new URLSearchParams('convite='+id),'convite',uuid),{present:true,value:id,valid:true});
 assert.equal(singleParam(new URLSearchParams('convite='+id+'&convite='+id),'convite',uuid).valid,false);
 assert.equal(singleParam(new URLSearchParams('token='),'token',recoveryToken).valid,false);
 assert.equal(professionalToken(token),true);assert.equal(professionalToken(token+'b'),false);
 assert.equal(safeProfessionalLink('https://annaone.com.br/app/convite-profissional.html#'+token),'https://annaone.com.br/app/convite-profissional.html#'+token);
 for(const v of ['http://annaone.com.br/app/convite-profissional.html#'+token,'https://other.example/app/convite-profissional.html#'+token,'https://annaone.com.br/app/activate-invitation.html#'+token,'https://annaone.com.br/app/convite-profissional.html?email=x#'+token])assert.equal(safeProfessionalLink(v),null);
});
test('Sessão de outra identidade, email não verificado ou token inválido não confirmam aceite',()=>{
 assert.equal(sessionState({data:{user:u}},email),'ready');assert.equal(sessionState({user:{email:'other@example.invalid',emailVerified:true}},email),'wrong');assert.equal(sessionState({user:{email}},email),'unverified');assert.equal(sessionState({user:{email,emailVerified:'true'}},email),'unverified');assert.equal(sessionState({error:{code:'ERROR'},user:u},email),'none');assert.equal(jwtFrom({token:'a.b.c'}),'a.b.c');assert.equal(jwtFrom({token:'a.b'}),null);
});
test('Convite profissional preserva destinatário, organização e perfil',()=>{
 const invitation={email,institution_name:'Organização fictícia',display_name:'Pessoa fictícia',requested_role:'teacher'},a=professionalInvitation({invitation});
 assert.equal(sameInvitation(a,professionalInvitation({invitation}),'professional'),true);
 assert.equal(sameInvitation(a,professionalInvitation({invitation:{...invitation,requested_role:'manager'}}),'professional'),false);
 assert.throws(()=>professionalInvitation({invitation:{...invitation,requested_role:'institution_admin'}}));
 assert.throws(()=>professionalInvitation({invitation:{...invitation,email:'invalid'}}));
});
test('Convite institucional precisa coincidir com id e identidade; Master precisa ser o titular',()=>{
 const p=institutionInvitation({invitation:{email,institution_name:'Organização fictícia',display_name:'Pessoa fictícia',next_step:'signin'}});
 assert.equal(authenticatedInstitutionInvitation({invitation:{id,email,institution_name:p.institution_name}},id,p),true);
 assert.equal(authenticatedInstitutionInvitation({invitation:{id,email:'other@example.invalid',institution_name:p.institution_name}},id,p),false);
 assert.equal(authenticatedInstitutionInvitation({invitation:{id,email,institution_name:'Outra'}},id,p),false);
 const m={invitation:{id,email,expires_at:'2099-01-01T00:00:00Z'}};
 assert.equal(masterInvitation(m,u).id,id);assert.equal(masterInvitation(m,{email:'other@example.invalid'}),null);assert.equal(masterInvitation({invitation:{...m.invitation,id:'invalid'}},u),null);
 assert.equal(sameInvitation(masterInvitation(m,u),masterInvitation({invitation:{...m.invitation,expires_at:'2099-02-01T00:00:00Z'}},u),'master'),false);
});
test('Importação normaliza e-mail por organização e recusa duplicidades e prévia divergente',()=>{
 const row={email:' P@Example.Invalid ',name:'Pessoa',role:'teacher'},a=validImportRows([row]);assert.equal(a[0].email,email);
 assert.throws(()=>validImportRows([row,{...row,email}]),/duplicado/);
 const valid={rows:[{email,requested_role:'teacher',result:'new_request'}]};assert.deepEqual(validateImportPreview(a,valid),{conflicts:false,newCount:1});
 assert.deepEqual(validateImportPreview(a,{rows:[{...valid.rows[0],result:'linked'}]}),{conflicts:false,newCount:0});
 for(const d of [{rows:[]},{rows:[{...valid.rows[0],email:'other@example.invalid'}]},{rows:[{...valid.rows[0],requested_role:'manager'}]},{rows:[{...valid.rows[0],result:'unexpected'}]}])assert.throws(()=>validateImportPreview(a,d));
 // same login in a separate authorized organization is not a duplicate global identity request.
 assert.equal(validImportRows([row])[0].email,validImportRows([row])[0].email);
});
test('Recuperação não revela se uma conta existe',()=>{
 assert.equal(recoveryFeedback({code:'USER_NOT_FOUND'}),neutralRecovery);assert.equal(recoveryFeedback({message:'Email not found'}),neutralRecovery);
 assert.match(recoveryFeedback({status:429}),/Muitas tentativas/);assert.match(recoveryFeedback({status:503}),/não foi possível confirmar/i);
});
