// Carregar Neon Auth apenas quando for autenticar. A busca por e-mail deve
// funcionar independentemente da disponibilidade do CDN externo.
let authPromise;
async function getAuth(){
 if(!authPromise)authPromise=import('https://esm.sh/@neondatabase/auth@0.5.0-beta?bundle')
  .then(({createAuthClient})=>createAuthClient('https://ep-spring-snow-b6mci3yx.neonauth.c-2.sa-east-1.aws.neon.tech/neondb/auth'))
  .catch(err=>{authPromise=null;throw Error('Não foi possível carregar a autenticação do Portal.');});
 return authPromise;
}
const $=id=>document.getElementById(id),msg=s=>$('msg').textContent=s;
let token='',verifiedEmail='',institutions=[];
function mode(kind){
 const forms={instituicao:['institution','institutionForm'],producao:['central','centralForm'],master:['master','masterForm']};
 for(const [k,[button,form]] of Object.entries(forms)){$(form).hidden=k!==kind;$(button).classList.toggle('active',k===kind);$(button).setAttribute('aria-pressed',String(k===kind))}
 msg('');
}
$('institution').onclick=()=>mode('instituicao');$('central').onclick=()=>mode('producao');$('master').onclick=()=>mode('master');
const initialMode=new URLSearchParams(location.search).get('modo');mode(['producao','master'].includes(initialMode)?initialMode:'instituicao');
async function getJwt(session){let value=session?.data?.session?.access_token;if(typeof value==='string'&&value.split('.').length===3)return value;
const r=await fetch('https://ep-spring-snow-b6mci3yx.neonauth.c-2.sa-east-1.aws.neon.tech/neondb/auth/token',{credentials:'include',cache:'no-store'});
if(!r.ok)throw Error('Não foi possível obter a autorização do Portal.');
const d=await r.json(),jwt=typeof d==='string'?d:d?.token||d?.data?.token||d?.access_token;
if(typeof jwt!=='string'||jwt.split('.').length!==3)throw Error('O Portal não retornou uma autorização válida.');
return jwt}
async function access(action,id){const r=await fetch('/api/portal-institution-auth',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({action,portalInstitutionId:id})});const d=await r.json();if(!r.ok)throw Error(d.error||'Acesso institucional indisponível');return d}
async function identify(){
 const email=$('email').value.trim().toLowerCase();
 if(token&&verifiedEmail===email)return;
 if(!$('email').validity.valid||!email)throw Error('Informe um e-mail válido.');
 const password=$('password').value;
 const auth=await getAuth();
 let signed=await auth.getSession(),user=signed?.data?.user||signed?.data?.session?.user;
 if(!user||String(user.email||'').toLowerCase()!==email){
  if(!password)throw Error('Informe a senha para confirmar a instituição autorizada.');
  const result=await auth.signIn.email({email,password});
  if(result?.error)throw Error('E-mail ou senha do Portal inválidos.');
  // Better Auth devolve o usuário autenticado no sucesso do signIn.email.
  // Evitar getSession() adicional; se não vier, usar caminho compatível.
  if(result?.data?.user&&String(result.data.user.email||'').toLowerCase()===email){
    user=result.data.user;
    signed={data:{user,session:result.data.session||null}};
  }else{
    signed=await auth.getSession();
    user=signed?.data?.user||signed?.data?.session?.user;
  }
 }
 if(!user||String(user.email||'').toLowerCase()!==email)throw Error('A sessão do Portal não corresponde ao e-mail informado.');
 const jwt=await getJwt(signed);
 const previousToken=token;
 token=jwt;
 try{
  // A pesquisa feita ao sair do campo de e-mail já trouxe as opções.
  // O servidor revalida o JWT, perfil e vínculo durante access('login').
  // Evitar uma segunda ida ao Worker só para repetir a mesma lista.
  const select=$('client');
  const known=lookupEmail===email&&select.value;
  if(known){
    institutions=Array.from(select.options).filter(o=>o.value).map(o=>({id:o.value,name:o.textContent}));
  }else{
    const data=await access('lookup');
    institutions=data.institutions||[];
  }
  if($('email').value.trim().toLowerCase()!==email)return;
  if(!institutions.length){select.disabled=true;select.replaceChildren(new Option('Nenhuma instituição autorizada',''));throw Error('Esta conta não possui administração institucional do AnnA Flow habilitada no Portal.')}
  const selected=select.value;
  select.replaceChildren(...(institutions.length>1?[new Option('Selecione uma instituição','')]:[]),...institutions.map(i=>new Option(i.name,String(i.id))));
  if(institutions.some(i=>String(i.id)===selected))select.value=selected;
  select.disabled=institutions.length===1;
  verifiedEmail=email;
  msg(institutions.length>1?'Selecione a instituição para continuar.':'Instituição encontrada no Portal AnnA One.');
 }catch(e){token=previousToken;throw e}
}
let lookupPromise=null,lookupSequence=0,lookupEmail='';
async function lookupOnField(){
 const mail=$('email').value.trim().toLowerCase();
 if(!$('email').validity.valid||!mail)return false;
 if(mail===lookupEmail&&$('client').value)return true;
 const seq=++lookupSequence,select=$('client');
 select.disabled=true;select.replaceChildren(new Option('Consultando instituições...',''));
 lookupPromise=(async()=>{
  try{
   const r=await fetch('/api/institutions-by-email',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:mail,mode:'institution'})});
   const data=await r.json();
   if(seq!==lookupSequence)return false;
   if(!r.ok)throw Error(data.error||'Consulta indisponível');
   const options=Array.isArray(data.institutions)?data.institutions:[];
   if(!options.length){select.replaceChildren(new Option('Nenhuma instituição vinculada',''));msg('Nenhuma instituição vinculada ao e-mail no Flow.');return false}
   select.replaceChildren(...(options.length>1?[new Option('Selecione a instituição','')]:[]),...options.map(i=>new Option(i.name,String(i.id))));
   select.disabled=options.length===1;lookupEmail=mail;
   msg(options.length===1?'Instituição identificada. Informe sua senha para entrar.':'Selecione a instituição e informe sua senha.');
   return true;
  }catch(e){if(seq===lookupSequence){lookupEmail='';select.replaceChildren(new Option('Consulta indisponível',''));msg(e.message)}return false}
  finally{if(seq===lookupSequence)lookupPromise=null}
 })();
 return lookupPromise;
}
$('email').oninput=()=>{lookupSequence++;lookupEmail='';token='';verifiedEmail='';institutions=[];$('client').disabled=true;$('client').replaceChildren(new Option('Informe o e-mail',''))};
$('email').addEventListener('blur',lookupOnField);
$('password').addEventListener('focus',()=>{
  // Antecipar o carregamento da biblioteca enquanto o usuário digita a senha.
  // A consulta de instituições permanece independente de autenticação.
  getAuth().catch(()=>{});
  lookupOnField();
});
$('institutionForm').onsubmit=async e=>{
 e.preventDefault();
 const enter=$('institutionForm').querySelector('button[type="submit"]');
 if(enter?.disabled)return;
 if(enter){enter.disabled=true;enter.textContent='Entrando...';}
 try{
  if(lookupPromise)await lookupPromise;
  if(!token||verifiedEmail!==$('email').value.trim().toLowerCase())await identify();
  const id=$('client').value;
  if(!institutions.some(i=>i.id===id))throw Error('Selecione uma instituição autorizada.');
  const d=await access('login',id);
  $('password').value='';
  sessionStorage.removeItem('flowProductionSession');sessionStorage.setItem('flowInstitutionAdmin',JSON.stringify({token:d.token,clientId:d.clientId}));
  location.replace('/admin.html#overview');
 }catch(e){msg(e.message)}finally{if(enter){enter.disabled=false;enter.textContent='Entrar';}}
};
let productionLast='',productionPending=null;
async function resolveProduction(){const email=$('centralEmail').value.trim().toLowerCase(),sel=$('productionClient');if(!$('centralEmail').validity.valid||!email)return false;if(email===productionLast&&sel.value)return true;if(productionPending)return productionPending;
productionPending=(async()=>{try{const r=await fetch('/api/institutions-by-email',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,mode:'production'})});const d=await r.json();if(!r.ok)throw Error(d.error||'Consulta indisponível');if(email!==$('centralEmail').value.trim().toLowerCase())return false;productionLast=email;const list=d.institutions||[];sel.replaceChildren(...(list.length>1?[new Option('Selecione uma instituição','')]:[]),...list.map(i=>new Option(i.name+' · ID '+i.id,String(i.id))));sel.disabled=list.length===1;if(!list.length){sel.replaceChildren(new Option('Nenhuma instituição vinculada',''));msg('Funcionário não cadastrado na Produção.');return false}msg(list.length>1?'Selecione a instituição.':'Instituição identificada.');return true}catch(e){msg(e.message);return false}finally{productionPending=null}})();return productionPending}
$('centralEmail').addEventListener('input',()=>{productionLast='';$('productionClient').disabled=true;$('productionClient').replaceChildren(new Option('Informe o e-mail primeiro',''))});
$('centralEmail').addEventListener('blur',resolveProduction);$('centralPassword').addEventListener('focus',resolveProduction);
$('centralForm').onsubmit=async e=>{e.preventDefault();try{if(!await resolveProduction()||!$('productionClient').value)throw Error('Selecione a instituição.');const r=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId:Number($('productionClient').value),email:$('centralEmail').value,password:$('centralPassword').value})});const d=await r.json();$('centralPassword').value='';if(!r.ok)throw Error(d.error||'Acesso negado');if(d.role!=='atendente')throw Error('Perfil Atendimento necessário.');sessionStorage.setItem('flowProductionSession',JSON.stringify({token:d.token,clientId:d.clientId}));location.replace('/operator.html')}catch(e){msg(e.message)}};

$('masterForm').onsubmit=async e=>{
 e.preventDefault();
 const btn=$('masterForm').querySelector('button[type="submit"]');if(btn.disabled)return;btn.disabled=true;btn.textContent='Verificando Master…';
 try{
  const auth=await getAuth(),mail=$('masterEmail').value.trim().toLowerCase(),password=$('masterPassword').value;
  let signed=await auth.getSession(),user=signed?.data?.user||signed?.data?.session?.user;
  if(!user||mail&&String(user.email||'').toLowerCase()!==mail){
   if(!mail||!password||!$('masterEmail').validity.valid)throw Error('Entre com sua conta Master do Portal ou informe e-mail e senha do Portal.');
   const result=await auth.signIn.email({email:mail,password});if(result?.error)throw Error('E-mail ou senha do Portal inválidos.');
   if(result?.data?.user&&String(result.data.user.email||'').toLowerCase()===mail){user=result.data.user;signed={data:{user,session:result.data.session||null}}}else{signed=await auth.getSession();user=signed?.data?.user||signed?.data?.session?.user;}
   if(!user||String(user.email||'').toLowerCase()!==mail)throw Error('Sessão do Portal não confirmada.');
  }
  const jwt=await getJwt(signed);
  const response=await fetch('/api/central/neon-exchange',{method:'POST',headers:{Authorization:'Bearer '+jwt,'Content-Type':'application/json'},cache:'no-store',body:'{}'});
  const data=await response.json();if(!response.ok||data.authorized!==true)throw Error(data.error||'Master não autorizado.');
  sessionStorage.removeItem('flowInstitutionAdmin');sessionStorage.removeItem('flowProductionSession');location.replace('/admin.html#overview');
 }catch(err){msg(err.message||'Não foi possível validar o Master.')}finally{$('masterPassword').value='';btn.disabled=false;btn.textContent='Acessar como Master';}
};
