const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export async function masterRegistryRoute({request,env,sql,tenant,user,execute,fail,send,masterInstitutions}){
 if(request.method!=='GET')return send({error:'Método não permitido.'},405);
 // Membership gate before requesting any institutional metadata from the central authority.
 const member=await execute(sql,tenant,user,'SELECT 1');
 if(!['owner','registry_editor','registry_viewer'].includes(member.role))fail(403,'Vínculo Business não autorizado.');
 const scope=[...await masterInstitutions(request,env)];
 if(scope.length>1000||!scope.every(uuid))fail(503,'Escopo do Master indisponível.');
 const r=await execute(sql,tenant,user,'SELECT business.master_registry_projection($1::uuid[]) AS projection',[scope]);
 const p=r.rows[0]?.projection;
 if(p?.scope_complete!==true||!Array.isArray(p.institutions)||!Array.isArray(p.groups)||p.institutions.length!==scope.length)fail(503,'Projeção institucional não confirmada.');
 const ids=new Set(scope.map(x=>x.toLowerCase()));
 if(p.institutions.some(x=>!uuid(x.id)||!ids.has(x.id.toLowerCase()))||new Set(p.institutions.map(x=>x.id.toLowerCase())).size!==ids.size)fail(503,'Escopo institucional divergente.');
 return send({items:p.institutions,groups:p.groups,role:r.role,scope_complete:true,groups_scope:'linked_institutions',writes_permissions:false});
}
