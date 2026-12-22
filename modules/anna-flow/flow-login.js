// Compatibility address only; human authentication and registration occur on the Portal.
const allowed=['master','instituicao','producao'];
const mode=new URLSearchParams(location.search).get('modo');
const target=new URL('https://annaone.com.br/app/flow-acesso.html');
if(allowed.includes(mode))target.searchParams.set('modo',mode);
document.getElementById('portalLink').href=target.href;
location.replace(target.href);
